/** Reconcile a library snapshot and retain the source revisions its Wiki pages depend on. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import type { IndexedKnowledge } from './library-index.ts'
import { knowledgeQuality } from './quality.ts'
import { confinedKnowledgeFile } from './store.ts'
import type { CollectionId, KnowledgeId } from './types.ts'

const documentIdSchema = z.string().regex(/^(?:src-[a-f0-9]{64}|doc-[a-f0-9-]{36})$/u)
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u)
const collectionSchema = z.object({
  collectionId: z.string().min(1), checkedAt: z.iso.datetime(), rulesVersion: digestSchema,
  changed: z.number().int().nonnegative(), removed: z.number().int().nonnegative(), rulesChanged: z.boolean(),
  items: z.array(z.object({ id: documentIdSchema, version: digestSchema, kind: z.enum(['source', 'wiki']),
    dependencies: digestSchema.optional() })),
  stale: z.array(documentIdSchema),
})
const registrySchema = z.object({ version: z.literal(1), collections: z.array(collectionSchema) })

type InspectedItem = Omit<z.infer<typeof collectionSchema>['items'][number], 'id'>

type Checkpoint = Pick<z.infer<typeof collectionSchema>, 'checkedAt' | 'rulesVersion' | 'changed' | 'removed' | 'rulesChanged'> & {
  readonly sources: number
  readonly items: ReadonlyMap<KnowledgeId, InspectedItem>
  readonly stale: ReadonlySet<KnowledgeId>
}

/** Counts for the last completed inspection and the current scan state. */
export interface KnowledgeLibrarianStatus {
  readonly collectionId: CollectionId
  readonly phase: 'idle' | 'running' | 'ready' | 'failed'
  readonly checkedAt: string | null
  readonly sources: number
  readonly wikiPages: number
  readonly changed: number
  readonly removed: number
  readonly staleWiki: number
  readonly rulesChanged: boolean
}

/** A committed inspection and its proposals, expressed in live or previously tracked document identities. */
export interface KnowledgeLibrarianScan {
  readonly status: KnowledgeLibrarianStatus
  readonly changed: readonly KnowledgeId[]
  readonly removed: readonly KnowledgeId[]
  readonly staleWiki: readonly KnowledgeId[]
}

type ScanRequest = {
  readonly collectionId: CollectionId
  readonly rulesVersion: string
  readonly records: readonly IndexedKnowledge[]
  readonly legacyEvidence?: (id: KnowledgeId) => { sourceIds: readonly KnowledgeId[]; issues: readonly unknown[] } | undefined
}

function fingerprint(record: IndexedKnowledge, hasLegacyIssues = false): string {
  const { bytes, status, updatedAt } = record.document
  return createHash('sha256').update(JSON.stringify([bytes, status, updatedAt, hasLegacyIssues, [...new Set(record.sourceIds)].sort()]))
    .update(record.content).digest('hex')
}

// Each local page remembers the versions it used, independently of the other libraries' scan order.
// Walk only reachable external subgraphs. A cycle can return to a local page or its own origin.
function inspectRecords(request: ScanRequest, checkpoints: ReadonlyMap<CollectionId, Checkpoint>) {
  const { collectionId, records, legacyEvidence } = request
  const previous = checkpoints.get(collectionId)
  const known = new Map(records.map(record => [record.document.id, record]))
  const inspected = new Map<KnowledgeId, { record: IndexedKnowledge; version: string; unresolved: boolean }>()
  function inspect(input: IndexedKnowledge) {
    const { id, kind, readOnly } = input.document
    const cached = inspected.get(id)
    if (cached) return cached
    const legacy = kind === 'wiki' && readOnly ? legacyEvidence?.(id) : undefined
    const record = legacy === undefined ? input
      : { ...input, sourceIds: [...new Set([...input.sourceIds, ...legacy.sourceIds])] }
    const unresolved = (legacy?.issues.length ?? 0) > 0
    const result = { record, version: fingerprint(record, unresolved), unresolved }
    inspected.set(id, result)
    return result
  }

  const issues = new Set<KnowledgeId>()
  function dependencies(page: IndexedKnowledge): string | undefined {
    const { id } = page.document
    const pending = page.sourceIds.filter(source => known.get(source)?.document.collectionId !== collectionId)
    if (pending.length === 0) return undefined
    const visited = new Set([id])
    const versions: string[] = []
    const previousItem = previous?.items.get(id)
    for (const source of pending) {
      if (visited.has(source)) continue
      visited.add(source)
      const input = known.get(source)
      if (!input) { issues.add(id); continue }
      const { record, version, unresolved } = inspect(input)
      versions.push(`${source}:${version}`)
      const external = checkpoints.get(input.document.collectionId)
      if (unresolved || external?.stale.has(source) || knowledgeQuality(record.document) !== 'readable') issues.add(id)
      if (previousItem && previousItem.dependencies === undefined) {
        // Older checkpoints lack per-page digests. Use any independently observed version as the first baseline.
        const prior = external?.items.get(source)
        if (prior && prior.version !== version) issues.add(id)
      }
      if (record.document.kind === 'wiki') for (const child of record.sourceIds) pending.push(child)
    }
    const digest = createHash('sha256').update(JSON.stringify(versions.sort())).digest('hex')
    if (previousItem?.dependencies !== undefined && previousItem.dependencies !== digest) issues.add(id)
    return digest
  }

  const scoped: IndexedKnowledge[] = []
  const items = new Map<KnowledgeId, InspectedItem>()
  for (const input of records) {
    const { id, kind } = input.document
    if (input.document.collectionId !== collectionId) continue
    const { record, version, unresolved } = inspect(input)
    if (unresolved) issues.add(id)
    const digest = kind === 'wiki' ? dependencies(record) : undefined
    items.set(id, { kind, version, ...(digest === undefined ? {} : { dependencies: digest }) })
    scoped.push(record)
  }
  return { known, scoped, items, issues }
}

function stalePages(records: readonly IndexedKnowledge[], known: ReadonlyMap<KnowledgeId, IndexedKnowledge>,
  previous: Checkpoint | undefined, changed: ReadonlySet<KnowledgeId>, rulesChanged: boolean,
  issues: ReadonlySet<KnowledgeId>): ReadonlySet<KnowledgeId> {
  const dependents = new Map<KnowledgeId, KnowledgeId[]>()
  const stale = new Set<KnowledgeId>()
  for (const { document, sourceIds } of records) {
    if (document.kind !== 'wiki') continue
    if (issues.has(document.id) || rulesChanged && !document.readOnly
      || previous?.stale.has(document.id) === true && (!document.readOnly || !changed.has(document.id))) {
      stale.add(document.id)
    }
    for (const source of sourceIds) {
      const dependency = known.get(source)
      if (!dependency || knowledgeQuality(dependency.document) !== 'readable') stale.add(document.id)
      const backlinks = dependents.get(source)
      if (backlinks === undefined) dependents.set(source, [document.id])
      else backlinks.push(document.id)
    }
  }
  const pending = [...changed, ...stale]
  for (const source of pending) {
    for (const dependent of dependents.get(source) ?? []) {
      if (stale.has(dependent)) continue
      stale.add(dependent)
      pending.push(dependent)
    }
  }
  return stale
}

/** Owns inspection checkpoints; the library's mutation queue serializes calls and owns cancellation. */
export class KnowledgeLibrarian {
  private checkpoints = new Map<CollectionId, Checkpoint>()
  private readonly failures = new Set<CollectionId>()
  private active: CollectionId | undefined

  /**
   * @param root - canonical private knowledge storage.
   * @param maximum - configured bound on tracked library and document counts.
   */
  constructor(private readonly root: string, private readonly maximum: number) {}

  /** Load the most recent committed scan of each library. */
  async initialize(): Promise<void> {
    let text: string
    try {
      const file = await confinedKnowledgeFile(this.root, join(this.root, 'librarian.json'))
      if (file.bytes > this.maximum * 1024) throw new Error('Librarian checkpoint exceeds its size limit.')
      text = await readFile(file.path, 'utf8')
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
    const value = registrySchema.parse(JSON.parse(text) as unknown)
    const next = new Map<CollectionId, Checkpoint>()
    for (const { collectionId, items, stale, ...checkpoint } of value.collections) {
      const id = collectionId as CollectionId
      const versions = new Map(items.map(({ id: key, ...item }) => [key as KnowledgeId, item]))
      const stalePages = new Set(stale as KnowledgeId[])
      if (next.has(id) || versions.size !== items.length || stalePages.size !== stale.length
        || stale.some(page => versions.get(page as KnowledgeId)?.kind !== 'wiki')) {
        throw new Error('Invalid librarian checkpoint identities.')
      }
      next.set(id, { ...checkpoint, sources: items.filter(item => item.kind === 'source').length, items: versions, stale: stalePages })
    }
    this.checkCapacity(next)
    this.checkpoints = next
  }

  /**
   * Report the active scan phase and the previous committed counts until a new checkpoint is available.
   * @param collectionId - a live library identity.
   * @returns inspection progress with the last committed counts.
   */
  status(collectionId: CollectionId): KnowledgeLibrarianStatus {
    const record = this.checkpoints.get(collectionId)
    const phase = this.active === collectionId ? 'running' : this.failures.has(collectionId) ? 'failed'
      : record === undefined ? 'idle' : 'ready'
    const sources = record?.sources ?? 0
    return { collectionId, phase, checkedAt: record?.checkedAt ?? null, sources, wikiPages: (record?.items.size ?? 0) - sources,
      changed: record?.changed ?? 0, removed: record?.removed ?? 0, staleWiki: record?.stale.size ?? 0,
      rulesChanged: record?.rulesChanged ?? false }
  }

  /**
   * Commit one read-only inspection. The first run establishes a baseline and flags unresolved references.
   * @param request - scope, approved rule version, live records and optional verified legacy source resolution.
   * @param signal - cancellation honored before committing the checkpoint.
   * @param beforeCommit - optional idempotent admission of changes. Rejections keep the previous checkpoint for retry.
   * @returns committed counts, changed and removed items, and Wiki pages that need review.
   */
  async scan(request: ScanRequest, signal: AbortSignal,
    beforeCommit?: (changed: readonly KnowledgeId[]) => Promise<void>): Promise<KnowledgeLibrarianScan> {
    const { collectionId, rulesVersion } = request
    signal.throwIfAborted()
    if (this.active !== undefined) throw new Error('A librarian scan is already running.')
    this.active = collectionId
    this.failures.delete(collectionId)
    try {
      const previous = this.checkpoints.get(collectionId)
      const { known, scoped, items, issues } = inspectRecords(request, this.checkpoints)
      const changed = new Set(previous === undefined ? [] : [...items]
        .filter(([id, item]) => previous.items.get(id)?.version !== item.version).map(([id]) => id))
      const removed = [...previous?.items.keys() ?? []].filter(id => !items.has(id))
      const rulesChanged = previous !== undefined && previous.rulesVersion !== rulesVersion
      const stale = stalePages(scoped, known, previous, changed, rulesChanged, issues)
      const checkpoint = { checkedAt: new Date().toISOString(), rulesVersion, changed: changed.size, removed: removed.length,
        rulesChanged, sources: scoped.filter(record => record.document.kind === 'source').length, items, stale }
      const next = new Map(this.checkpoints).set(collectionId, checkpoint)
      signal.throwIfAborted()
      if (beforeCommit !== undefined && changed.size > 0) await beforeCommit([...changed])
      signal.throwIfAborted()
      await this.commit(next)
      this.active = undefined
      return { status: this.status(collectionId), changed: [...changed], removed, staleWiki: [...stale] }
    } catch (error) {
      this.failures.add(collectionId)
      throw error
    } finally {
      this.active = undefined
    }
  }

  /**
   * Read retained review markers from the last committed inspection.
   * @param collectionId - a live library identity.
   * @returns Wiki identities that still need evidence review.
   */
  staleWikiIds(collectionId: CollectionId): readonly KnowledgeId[] {
    return [...this.checkpoints.get(collectionId)?.stale ?? []]
  }

  /**
   * Check one Wiki's review marker without enumerating the library's candidates.
   * @param collectionId - the Wiki's live library.
   * @param id - a Wiki identity taken from that library.
   * @returns whether the committed inspection marks the Wiki for review.
   */
  isWikiStale(collectionId: CollectionId, id: KnowledgeId): boolean {
    return this.checkpoints.get(collectionId)?.stale.has(id) ?? false
  }

  /**
   * Clear review after the caller verifies live sources and publishes an updated Wiki revision.
   * Keep the scanned fingerprint so future inspections can identify changed dependencies.
   * @param collectionId - the Wiki's live library.
   * @param previous - Wiki record captured before publication started.
   * @returns whether a marker for that exact Wiki revision was cleared.
   */
  async acknowledgeWiki(collectionId: CollectionId, previous: IndexedKnowledge): Promise<boolean> {
    const checkpoint = this.checkpoints.get(collectionId)
    const id = previous.document.id
    if (previous.document.collectionId !== collectionId || previous.document.readOnly || checkpoint === undefined
      || !checkpoint.stale.has(id) || checkpoint.items.get(id)?.version !== fingerprint(previous)) return false
    const stale = new Set(checkpoint.stale)
    stale.delete(id)
    await this.commit(new Map(this.checkpoints).set(collectionId, { ...checkpoint, stale }))
    return true
  }

  /**
   * Discard a removed library's derived checkpoint after its removal commits.
   * @param collectionId - removed library identity.
   */
  async forget(collectionId: CollectionId): Promise<void> {
    this.failures.delete(collectionId)
    if (!this.checkpoints.has(collectionId)) return
    const next = new Map(this.checkpoints)
    next.delete(collectionId)
    await this.commit(next)
  }

  private checkCapacity(checkpoints: ReadonlyMap<CollectionId, Checkpoint>): void {
    const count = [...checkpoints.values()].reduce((total, checkpoint) => total + checkpoint.items.size, 0)
    if (checkpoints.size > this.maximum || count > this.maximum) throw new Error('Librarian checkpoints exceed maxDocuments.')
  }

  private async commit(checkpoints: Map<CollectionId, Checkpoint>): Promise<void> {
    this.checkCapacity(checkpoints)
    const collections = [...checkpoints].map(([collectionId, { items, stale, sources: _sources, ...checkpoint }]) => ({
      collectionId, ...checkpoint, items: [...items].map(([id, item]) => ({ id, ...item })), stale: [...stale],
    }))
    const content = `${JSON.stringify({ version: 1, collections })}\n`
    if (Buffer.byteLength(content) > this.maximum * 1024) throw new Error('Librarian checkpoint exceeds its size limit.')
    await writeFileAtomic(join(this.root, 'librarian.json'), content, { mode: 0o600 })
    this.checkpoints = checkpoints
  }
}
