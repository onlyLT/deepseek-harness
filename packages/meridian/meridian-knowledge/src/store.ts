/** Atomic shared-library records and confined reads of configured or owned originals. */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { MAX_OCR_BLOCKS } from './ocr-engine.ts'
import type { Config } from './index.ts'
import type { IndexedKnowledge } from './library-index.ts'
import type {
  CollectionId, KnowledgeCollectionDefinition, KnowledgeCollectionSettings, KnowledgeCurationRecord, KnowledgeDocument, KnowledgeId,
  KnowledgeIngestion, KnowledgeBatchId,
} from './types.ts'

const idSchema = z.string().regex(/^(?:src-[a-f0-9]{64}|doc-[a-f0-9-]{36})$/u)
const pixel = z.number().int().min(0).max(100_000)
const ocrSummary = z.object({
  engine: z.enum(['windows', 'paddle', 'rapid']), pages: z.number().int().min(1).max(500),
  reviewPages: z.number().int().min(0).max(500), unscored: z.boolean(), vision: z.boolean(),
})
const ocrPages = z.array(z.object({
  page: z.number().int().positive(), width: pixel, height: pixel, tableRows: z.number().int().nonnegative(),
  issue: z.enum(['empty','failed','limit','uncertain']).optional(),
  blocks: z.array(z.object({
    start: z.number().int().nonnegative(), end: z.number().int().positive(),
    x: pixel, y: pixel, width: pixel.min(1), height: pixel.min(1),
    tableRow: z.number().int().positive().optional(), tableColumn: z.number().int().positive().optional(),
    confidence: z.number().min(0).max(1).optional(), suspect: z.literal(true).optional(),
  })).max(MAX_OCR_BLOCKS),
})).max(500)
const documentSchema = z.object({
  id: idSchema, collectionId: z.string().min(1), title: z.string(), name: z.string(), relativePath: z.string(),
  kind: z.enum(['source', 'wiki']), status: z.enum(['ready', 'unparsed', 'unsupported', 'failed']),
  extension: z.string(), category: z.string(), tags: z.array(z.string()), bytes: z.number().int().nonnegative(),
  updatedAt: z.string(), readOnly: z.boolean(), excerpt: z.string(), error: z.string().optional(), importedStatus: z.string().optional(),
  uploadedAt: z.iso.datetime().optional(), ocr: ocrSummary.optional(),
})
const recordSchema = z.object({
  ocrPages: ocrPages.optional(),
  version: z.literal(1), recordType: z.enum(['owned', 'overlay']), document: documentSchema,
  content: z.string(), sourceIds: z.array(idSchema), fileRelative: z.string().optional(), sourceVersion: z.string().optional(),
})
const collectionsSchema = z.object({
  version: z.literal(1),
  collections: z.array(z.object({
    id: z.string().regex(/^collection-[a-f0-9-]{36}$/u), name: z.string().trim().min(1).max(100).regex(/^[^\u0000-\u001f\u007f]+$/u),
  })),
})
const removalsSchema = z.object({
  version: z.literal(1), documents: z.array(documentSchema),
  collections: z.array(z.object({ id: z.string().min(1), name: z.string() })),
})
const profileSchema = z.enum(['general', 'policy', 'project', 'standard', 'duties'])
/** Durable managed instructions validated independently of ordinary uploaded content. */
export const managedRuleSchema = z.object({
  id: z.string().min(1), revision: z.uuid(), previous: z.uuid().nullable(), purpose: z.string().max(4000),
  profile: profileSchema,
  tags: z.array(z.string().min(1).max(200)).max(100), content: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u), updatedAt: z.iso.datetime(),
})

const settingsSchema = z.object({ version: z.literal(1), collections: z.array(z.object({
  id: z.string().min(1), purpose: z.string(), profile: profileSchema,
  rules: z.array(z.object({ name: z.enum(['CLAUDE.md', 'AGENTS.md']), sha256: z.string().regex(/^[a-f0-9]{64}$/u) })),
  tags: z.array(z.string()),
  managedRule: managedRuleSchema.optional(),
})) })
const revisionSchema = z.uuid()
const ingestionsSchema = z.object({ version: z.literal(1), items: z.array(z.object({
  id: idSchema, phase: z.enum(['queued', 'running', 'completed', 'failed', 'interrupted', 'blocked']),
  sessionId: z.string().min(1).optional(), error: z.string().optional(), updatedAt: z.iso.datetime(),
  batchId: z.string().regex(/^batch-[a-f0-9-]{36}$/u).optional(),
})) })
const curationIndexSchema = z.object({ version: z.literal(1), entries: z.array(z.object({ id: idSchema, revision: revisionSchema })) })
const curationSchema = z.object({
  version: z.literal(1), id: idSchema, revision: revisionSchema, previous: revisionSchema.nullable(), profile: profileSchema,
  state: z.enum(['draft', 'pending_review', 'reviewed', 'organized']), documentVersion: z.string(), rulesVersion: z.string().optional(),
  fields: z.array(z.object({ key: z.string(), value: z.string() })),
  evidence: z.array(z.object({ id: idSchema, line: z.number().int().positive(), endLine: z.number().int().positive(), quote: z.string() })),
  calculations: z.array(z.object({ label: z.string(), operation: z.enum(['sum', 'multiply']), operands: z.array(z.string()), expected: z.string(), unit: z.string() })),
  sourceVersions: z.array(z.object({ id: idSchema, version: z.string() })), note: z.string(), updatedAt: z.string(),
})

/** Durable recycle-bin metadata, indexed by identities excluded from live reads. */
export interface KnowledgeRemovals {
  readonly documents: ReadonlyMap<KnowledgeId, KnowledgeDocument>
  readonly collections: ReadonlyMap<CollectionId, KnowledgeCollectionDefinition>
}

/** One versioned, atomically replaced record; text and classification commit together. */
export interface StoredKnowledge {
  readonly version: 1
  readonly ocrPages?: IndexedKnowledge['ocrPages']
  readonly recordType: 'owned' | 'overlay'
  readonly document: KnowledgeDocument
  readonly content: string
  readonly sourceIds: readonly KnowledgeId[]
  readonly fileRelative?: string | undefined
  readonly sourceVersion?: string | undefined
}

/**
 * Test lexical containment without trusting string prefixes or platform separators.
 * @param root - absolute owning directory.
 * @param path - absolute candidate path.
 * @returns whether the candidate is the root or a descendant.
 */
export function isWithinKnowledgeRoot(root: string, path: string): boolean {
  const rest = relative(root, path)
  return rest === '' || (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest))
}

/**
 * Resolve a regular file while rejecting symlinks and junctions below its owner.
 * @param root - trusted owning directory.
 * @param path - file selected from an indexed identity.
 * @returns canonical filename and current byte count.
 */
export async function confinedKnowledgeFile(root: string, path: string): Promise<{ path: string; bytes: number }> {
  const canonicalRoot = await realpath(root)
  const absolute = resolve(path)
  if (!isWithinKnowledgeRoot(canonicalRoot, absolute)) throw new Error('Knowledge file is outside its configured directory.')
  let current = canonicalRoot
  const segments = relative(canonicalRoot, absolute).split(sep).filter(Boolean)
  if (segments.length === 0) throw new Error('Knowledge document must be a regular file.')
  for (const segment of segments) {
    current = join(current, segment)
    const info = await lstat(current)
    if (info.isSymbolicLink()) throw new Error('Knowledge document paths cannot contain symbolic links or junctions.')
  }
  const canonical = await realpath(absolute)
  if (!isWithinKnowledgeRoot(canonicalRoot, canonical)) throw new Error('Knowledge file resolves outside its configured directory.')
  const info = await lstat(canonical)
  if (!info.isFile()) throw new Error('Knowledge document must be a regular file.')
  return { path: canonical, bytes: info.size }
}

/** Atomic metadata and extracted text with immutable owned source versions. */
export class KnowledgeStore {
  private root = ''

  /**
   * @param dataDir - absolute shared-library directory.
   * @param config - resource limits used at durable reads.
   */
  constructor(private readonly dataDir: string, private readonly config: Config) {}

  /**
   * Create the private owned directories and reject overlap with read-only sources.
   * @returns canonical owned directory.
   */
  async open(): Promise<string> {
    for (const source of this.config.roots) {
      const root = await realpath(source.path)
      if (isWithinKnowledgeRoot(root, resolve(this.dataDir)) || isWithinKnowledgeRoot(resolve(this.dataDir), root)) {
        throw new Error('Knowledge dataDir and read-only source roots must not overlap.')
      }
    }
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    if ((await lstat(this.dataDir)).isSymbolicLink()) throw new Error('Knowledge dataDir must be a real directory.')
    this.root = await realpath(this.dataDir)
    for (const source of this.config.roots) {
      const root = await realpath(source.path)
      if (isWithinKnowledgeRoot(root, this.root) || isWithinKnowledgeRoot(this.root, root)) {
        throw new Error('Knowledge dataDir and read-only source roots must not overlap.')
      }
    }
    for (const name of ['records', 'files', 'runs', 'curation']) {
      const target = join(this.root, name)
      await mkdir(target, { recursive: true, mode: 0o700 })
      if ((await lstat(target)).isSymbolicLink()) throw new Error(`Knowledge ${name} directory cannot be a symbolic link.`)
    }
    return this.root
  }

  /**
   * Load validated records; malformed authoritative data rejects startup.
   * @param signal - service lifetime cancellation.
   * @param removed - document and collection identities excluded from the shared library.
   * @returns all durable uploads, Wiki pages, and source overlays.
   */
  async records(signal: AbortSignal, removed: KnowledgeRemovals): Promise<readonly StoredKnowledge[]> {
    const output: StoredKnowledge[] = []
    for (const entry of await readdir(join(this.root, 'records'), { withFileTypes: true })) {
      signal.throwIfAborted()
      if (entry.name.startsWith('.')) continue
      if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith('.json')) throw new Error(`Invalid knowledge record: ${entry.name}`)
      if (removed.documents.has(entry.name.slice(0, -5) as KnowledgeId)) continue
      const location = await confinedKnowledgeFile(this.root, join(this.root, 'records', entry.name))
      if (location.bytes > this.config.maxTextCharacters * 6 + 131_072 + MAX_OCR_BLOCKS * 192) throw new Error(`Knowledge record exceeds its text limit: ${entry.name}`)
      const parsed = recordSchema.parse(JSON.parse(await readFile(location.path, { encoding: 'utf8', signal })) as unknown)
      if (removed.collections.has(parsed.document.collectionId as CollectionId)) continue
      if (`${parsed.document.id}.json` !== entry.name) throw new Error(`Knowledge record identity does not match its filename: ${entry.name}`)
      if (parsed.content.length > this.config.maxTextCharacters) throw new Error(`Knowledge text exceeds maxTextCharacters: ${entry.name}`)
      const { error, importedStatus, uploadedAt, ocr, ...document } = parsed.document
      let end = 0
      let blocks = 0
      const invalid = parsed.ocrPages?.some((p, i, pages) => (pages[i - 1]?.page ?? 0) >= p.page
        || (p.issue === 'uncertain' && !p.blocks.some(b => b.suspect))
        || p.blocks.some((b) => {
          if (++blocks > MAX_OCR_BLOCKS || b.start < end || b.end <= b.start || b.end > parsed.content.length
            || b.x + b.width > p.width || b.y + b.height > p.height
            || (b.tableRow === undefined) !== (b.tableColumn === undefined) || (b.tableRow ?? 0) > p.tableRows) return true
          end = b.end
          return false
        }))
      if (invalid || ocr?.pages !== parsed.ocrPages?.length || ocr?.reviewPages !== parsed.ocrPages?.filter(p => p.issue).length
        || (ocr && document.kind !== 'source')) throw new Error('Invalid stored OCR evidence: ' + entry.name)
      output.push({ ...parsed, document: { ...document, ...(ocr ? { ocr } : {}),
        id: document.id as KnowledgeId, collectionId: document.collectionId as CollectionId,
        ...(error === undefined ? {} : { error }), ...(importedStatus === undefined ? {} : { importedStatus }),
        ...(uploadedAt === undefined ? {} : { uploadedAt }) },
      sourceIds: parsed.sourceIds as KnowledgeId[] })
      if (output.length > this.config.maxDocuments) throw new Error('Knowledge records exceed maxDocuments.')
    }
    return output
  }

  /**
   * Load user-created collections, including empty ones; absent metadata denotes an existing library with none.
   * @returns validated collection identities and display names.
   */
  async collections(): Promise<readonly KnowledgeCollectionDefinition[]> {
    const value = await this.readRegistry('collections')
    if (value === undefined) return []
    const parsed = collectionsSchema.parse(value)
    return parsed.collections.map(collection => ({ ...collection, id: collection.id as CollectionId }))
  }

  /**
   * Atomically replace the shared collection registry before publishing new collections to readers.
   * @param collections - complete server-owned collection metadata.
   */
  async saveCollections(collections: readonly KnowledgeCollectionDefinition[]): Promise<void> {
    await writeFileAtomic(join(this.root, 'collections.json'), `${JSON.stringify({ version: 1, collections })}\n`, { mode: 0o600, dirMode: 0o700 })
  }

  /**
   * Load durable exclusions; absent metadata leaves all existing documents and collections visible.
   * @returns removed document and collection identities.
   */
  async removals(): Promise<KnowledgeRemovals> {
    const value = await this.readRegistry('removals')
    if (value === undefined) return { documents: new Map(), collections: new Map() }
    const parsed = removalsSchema.parse(value)
    const documents = parsed.documents.map(({ error, importedStatus, uploadedAt, ocr, ...document }): KnowledgeDocument => ({ ...document,
      ...(ocr ? { ocr } : {}),
      id: document.id as KnowledgeId, collectionId: document.collectionId as CollectionId,
      ...(error === undefined ? {} : { error }), ...(importedStatus === undefined ? {} : { importedStatus }),
      ...(uploadedAt === undefined ? {} : { uploadedAt }) }))
    return { documents: new Map(documents.map(document => [document.id, document])),
      collections: new Map(parsed.collections.map(collection => [collection.id as CollectionId,
        { ...collection, id: collection.id as CollectionId }])) }
  }

  /**
   * Commit library removals without deleting original bytes or historical Wiki revisions.
   * @param removed - complete document and collection exclusions.
   */
  async saveRemovals(removed: KnowledgeRemovals): Promise<void> {
    await writeFileAtomic(join(this.root, 'removals.json'), `${JSON.stringify({ version: 1,
      documents: [...removed.documents.values()], collections: [...removed.collections.values()] })}\n`, { mode: 0o600, dirMode: 0o700 })
  }

  /**
   * Read explicitly confirmed collection settings; missing metadata has no trusted instruction approvals.
   * @returns saved purposes, templates and approved instruction hashes.
   */
  async settings(): Promise<readonly KnowledgeCollectionSettings[]> {
    const value = await this.readRegistry('collection-settings')
    if (value === undefined) return []
    return settingsSchema.parse(value).collections.map(({ managedRule, ...collection }) => ({ ...collection,
      id: collection.id as CollectionId,
      ...(managedRule === undefined ? {} : { managedRule: { ...managedRule, id: managedRule.id as CollectionId } }) }))
  }

  /**
   * Atomically save administrator-confirmed collection settings.
   * @param collections - complete settings records, including retained recycle-bin collections.
   */
  async saveSettings(collections: readonly KnowledgeCollectionSettings[]): Promise<void> {
    await writeFileAtomic(join(this.root, 'collection-settings.json'), `${JSON.stringify({ version: 1, collections })}\n`, { mode: 0o600 })
  }

  /**
   * Load current organization revisions; malformed or missing authoritative revisions reject startup.
   * @returns the current immutable revision for each annotated document.
   */
  async curations(): Promise<ReadonlyMap<KnowledgeId, KnowledgeCurationRecord>> {
    const value = await this.readRegistry('curation')
    if (value === undefined) return new Map()
    const records = new Map<KnowledgeId, KnowledgeCurationRecord>()
    for (const entry of curationIndexSchema.parse(value).entries) {
      const record = await this.curationRevision(entry.id as KnowledgeId, entry.revision)
      if (records.has(record.id)) throw new Error('Duplicate document in knowledge curation registry.')
      records.set(record.id, record)
    }
    return records
  }

  /**
   * Read one retained audit revision by validated document and revision identities.
   * @param id - document identity, checked against the current live index by the service.
   * @param revision - server-minted UUID revision.
   * @returns validated immutable organization record.
   */
  async curationRevision(id: KnowledgeId, revision: string): Promise<KnowledgeCurationRecord> {
    idSchema.parse(id)
    revisionSchema.parse(revision)
    const source = await confinedKnowledgeFile(this.root, join(this.root, 'curation', `${id}-${revision}.json`))
    if (source.bytes > this.config.maxTextCharacters * 6 + 131_072) throw new Error('Knowledge curation revision exceeds the record limit.')
    const value = curationSchema.parse(JSON.parse(await readFile(source.path, 'utf8')) as unknown)
    if (value.id !== id || value.revision !== revision) throw new Error('Knowledge curation revision identity does not match its filename.')
    const { rulesVersion, ...record } = value
    return { ...record, ...(rulesVersion === undefined ? {} : { rulesVersion }), id: value.id as KnowledgeId,
      evidence: value.evidence.map(item => ({ ...item, id: item.id as KnowledgeId })),
      sourceVersions: value.sourceVersions.map(item => ({ ...item, id: item.id as KnowledgeId })) }
  }

  /**
   * Write an immutable revision, then atomically publish its pointer with all current revisions.
   * @param record - complete draft or review record.
   * @param current - previously committed current revisions.
   */
  async saveCuration(record: KnowledgeCurationRecord, current: ReadonlyMap<KnowledgeId, KnowledgeCurationRecord>): Promise<void> {
    curationSchema.parse(record)
    const text = `${JSON.stringify(record)}\n`
    if (text.length > this.config.maxTextCharacters) throw new Error('Knowledge curation revision exceeds maxTextCharacters.')
    const target = await realpath(join(this.root, 'curation'))
    if (target !== join(this.root, 'curation')) throw new Error('Knowledge curation directory changed.')
    await writeFile(join(target, `${record.id}-${record.revision}.json`), text, { flag: 'wx', mode: 0o600 })
    const next = new Map(current)
    next.set(record.id, record)
    await writeFileAtomic(join(this.root, 'curation.json'), `${JSON.stringify({ version: 1,
      entries: [...next.values()].map(item => ({ id: item.id, revision: item.revision })) })}\n`, { mode: 0o600 })
  }

  /**
   * Remove current revision pointers before permanently deleting their revision files.
   * @param ids - removed document identities admitted by a durable deletion plan.
   */
  async forgetCurations(ids: readonly KnowledgeId[]): Promise<void> {
    const value = await this.readRegistry('curation')
    if (value === undefined) return
    const parsed = curationIndexSchema.parse(value)
    await writeFileAtomic(join(this.root, 'curation.json'), `${JSON.stringify({ ...parsed,
      entries: parsed.entries.filter(entry => !ids.includes(entry.id as KnowledgeId)) })}\n`, { mode: 0o600 })
  }

  /**
   * Load durable per-document Agent progress independently of source records.
   * @returns validated jobs; interrupted work is settled by the queue owner.
   */
  async ingestions(): Promise<readonly KnowledgeIngestion[]> {
    const value = await this.readRegistry('ingestions')
    if (value === undefined) return []
    return ingestionsSchema.parse(value).items.map(({ sessionId, error, batchId, ...item }) => ({ ...item, id: item.id as KnowledgeId,
      ...(batchId === undefined ? {} : { batchId: batchId as KnowledgeBatchId }),
      ...(sessionId === undefined ? {} : { sessionId: sessionId as SessionId }), ...(error === undefined ? {} : { error }) }))
  }

  /**
   * Atomically publish organization progress without changing original files.
   * @param items - complete current job set.
   */
  async saveIngestions(items: readonly KnowledgeIngestion[]): Promise<void> {
    await writeFileAtomic(join(this.root, 'ingestions.json'), `${JSON.stringify({ version: 1, items })}\n`, { mode: 0o600 })
  }

  private async readRegistry(name: 'collections' | 'removals' | 'collection-settings' | 'curation' | 'ingestions'): Promise<unknown> {
    const filename = join(this.root, `${name}.json`)
    try { await lstat(filename) }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    }
    const file = await confinedKnowledgeFile(this.root, filename)
    return JSON.parse(await readFile(file.path, 'utf8')) as unknown
  }

  /**
   * Publish a validated durable record in one atomic replacement.
   * @param record - complete metadata and extracted text.
   */
  async save(record: StoredKnowledge): Promise<void> {
    const filename = join(this.root, 'records', `${record.document.id}.json`)
    idSchema.parse(record.document.id)
    const records = await realpath(dirname(filename))
    if (records !== join(this.root, 'records')) throw new Error('Knowledge record directory changed.')
    await writeFileAtomic(filename, `${JSON.stringify(record)}\n`, { mode: 0o600, dirMode: 0o700 })
  }

  /**
   * Store an immutable raw upload or Wiki revision before publishing its record.
   * @param id - server-minted document identity.
   * @param name - validated leaf filename.
   * @param bytes - original upload or UTF-8 Wiki bytes.
   * @returns relative and canonical paths of the newly written file.
   */
  async saveFile(id: KnowledgeId, name: string, bytes: Uint8Array): Promise<{ path: string; fileRelative: string }> {
    idSchema.parse(id)
    if (name === '' || name !== basename(name) || /[\\/:\u0000-\u001f]/u.test(name) || name === '.' || name === '..') {
      throw new Error('Knowledge upload name must be a leaf filename.')
    }
    const directory = join(this.root, 'files', id, randomUUID())
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const canonical = await realpath(directory)
    if (!isWithinKnowledgeRoot(join(this.root, 'files'), canonical)) throw new Error('Knowledge upload directory changed.')
    const path = join(canonical, name)
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
    return { path, fileRelative: relative(this.root, path).split(sep).join('/') }
  }

  /**
   * Reconstruct one owned document from its stored relative source path.
   * @param record - validated durable owned record.
   * @returns indexed metadata and text after verifying the original still exists.
   */
  async owned(record: StoredKnowledge): Promise<IndexedKnowledge> {
    if (record.recordType !== 'owned' || record.fileRelative === undefined || record.document.readOnly) throw new Error('Invalid owned knowledge record.')
    const file = await confinedKnowledgeFile(this.root, resolve(this.root, record.fileRelative))
    return { document: record.document, path: file.path, content: record.content, sourceIds: record.sourceIds,
      ...(record.ocrPages ? { ocrPages: record.ocrPages } : {}) }
  }
}
