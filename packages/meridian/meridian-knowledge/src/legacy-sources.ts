/** Confined evidence lookup for source references written by imported Wiki projects. */
import { posix } from 'node:path'
import type { IndexedKnowledge, KnowledgeReferenceIssue } from './library-index.ts'
import { knowledgeReferences } from './markdown.ts'
import type { CollectionId, KnowledgeDocument, KnowledgeId } from './types.ts'

/** Whether a legacy key names a verified original, supplies a review lead, or fails resolution. */
export type KnowledgeLegacySourceStatus = 'matched' | 'candidate' | 'ambiguous' | 'missing' | 'invalid' | 'outside'

/** Evidence from one old YAML key and bounded in-library matches. */
export interface KnowledgeLegacySourceReference {
  readonly field: '原文' | '来源'
  readonly label: string
  readonly status: KnowledgeLegacySourceStatus
  readonly candidates: readonly Pick<KnowledgeDocument, 'id' | 'title' | 'relativePath'>[]
}

/** One imported Wiki page and the verification state of its source references. */
export interface KnowledgeLegacySourceRow {
  readonly id: KnowledgeId
  readonly title: string
  readonly relativePath: string
  readonly state: 'linked' | 'needs_review' | 'missing_metadata' | 'invalid_metadata'
  readonly nativeSourceIds: readonly KnowledgeId[]
  readonly suggestedSourceIds: readonly KnowledgeId[]
  readonly references: readonly KnowledgeLegacySourceReference[]
  readonly omittedReferences: number
}

/** Collection scope and pagination for the read-only source preview. */
export interface KnowledgeLegacySourcePreviewRequest {
  readonly collectionId: CollectionId
  readonly offset?: number
  readonly limit?: number
}

/** Bounded window over an imported collection, with whole-collection diagnostic counts. */
export interface KnowledgeLegacySourcePreview {
  readonly collectionId: CollectionId
  readonly offset: number
  readonly total: number
  readonly nextOffset?: number
  readonly summary: Readonly<Record<KnowledgeLegacySourceRow['state'], number>>
  readonly items: readonly KnowledgeLegacySourceRow[]
}

type Field = KnowledgeLegacySourceReference['field']

interface LegacyReference {
  readonly field: Field
  readonly target: string
  readonly invalid: boolean
  readonly link: boolean
}

/** Source metadata for imported Wiki only, with the count of references beyond the per-page bound. */
export interface LegacySources {
  readonly references: readonly LegacyReference[]
  readonly invalid: boolean
  readonly omittedReferences: number
}

// Preview rows are a transport contract. A page beyond either projection limit still needs review.
const maxReferencesPerPage = 16
const maxVisibleCandidates = 4
const maxLabelCharacters = 240

/**
 * Adapt known keys without interpreting instructions or copying other YAML properties into the preview.
 * @param record - parsed Wiki YAML properties, or an empty object when unavailable.
 * @param invalid - whether the imported YAML document failed to parse.
 * @returns bounded source references with invalid metadata and overflow tracked separately.
 */
export function readLegacySources(record: Readonly<Record<string, unknown>>, invalid: boolean): LegacySources {
  const references: LegacyReference[] = []
  let omittedReferences = 0
  function add(reference: LegacyReference): void {
    if (references.length < maxReferencesPerPage) references.push(reference)
    else omittedReferences += 1
  }
  for (const field of ['原文', '来源'] as const) {
    const value = record[field]
    if (value === undefined || value === null) continue
    const values: readonly unknown[] = Array.isArray(value) ? value : [value]
    for (const item of values) {
      if (typeof item !== 'string') { add({ field, target: '', invalid: true, link: false }); continue }
      const target = item.trim()
      if (target === '') continue
      if (/\[\[|\]\(/u.test(target)) {
        const links = knowledgeReferences(target, false)
        if (links.length === 0) add({ field, target, invalid: true, link: true })
        for (const link of links) add({ field, target: link.target, invalid: link.invalid === true, link: true })
      } else add({ field, target, invalid: false, link: false })
    }
  }
  return { references, invalid, omittedReferences }
}

interface CollectionLookup {
  readonly originals: Map<KnowledgeId, KnowledgeDocument>
  readonly paths: Map<string, KnowledgeDocument[]>
  readonly names: Map<string, KnowledgeDocument[]>
  readonly pages: IndexedKnowledge[]
}

function add(map: Map<string, KnowledgeDocument[]>, key: string, document: KnowledgeDocument): void {
  if (key === '') return
  const previous = map.get(key)
  if (previous === undefined) map.set(key, [document])
  else previous.push(document)
}

function exactKey(value: string): string { return value.normalize('NFC') }
function nameKey(value: string): string { return value.normalize('NFKC').trim().toLowerCase() }

function asPath(value: string): string { return value.replaceAll('\\', '/') }

function pathProblem(raw: string): 'invalid' | 'outside' | undefined {
  if (raw === '' || /[\u0000-\u001f\u007f]/u.test(raw)) return 'invalid'
  if (/^\/|^[a-z][\w+.-]*:/iu.test(raw) || raw.split('/').includes('..')) return 'outside'
  if (raw.includes(':')) return 'invalid'
  return undefined
}

interface Resolution {
  readonly status: KnowledgeLegacySourceStatus
  readonly label: string
  readonly matches: readonly KnowledgeDocument[]
  readonly optionalLabel?: boolean
}

function resolution(status: KnowledgeLegacySourceStatus, label = '', matches: readonly KnowledgeDocument[] = []): Resolution {
  return { status, label: label.slice(0, maxLabelCharacters), matches }
}

function resolveReference(reference: LegacyReference, page: IndexedKnowledge, lookup: CollectionLookup): Resolution {
  if (reference.invalid) return resolution('invalid')
  const raw = asPath(reference.target.trim())
  const issue = pathProblem(raw)
  if (issue !== undefined) return resolution(issue)
  // Markdown destinations can contain an encoded path and an independent location anchor.
  const writtenPath = reference.link ? raw.split(/[?#]/u, 1)[0] ?? '' : raw
  let decodedPath: string
  try { decodedPath = asPath(decodeURIComponent(writtenPath)) }
  catch (error) {
    if (!(error instanceof URIError)) throw error
    if (reference.link) return resolution('invalid')
    decodedPath = writtenPath
  }
  const decodedIssue = pathProblem(decodedPath)
  if (decodedIssue !== undefined) return resolution(decodedIssue)
  const explicitId = lookup.originals.get(decodedPath as KnowledgeId)
  if (explicitId !== undefined) return resolution('matched', decodedPath, [explicitId])
  const namedPath = decodedPath.includes('/') || posix.extname(decodedPath) !== ''
  if (namedPath) {
    const matches = new Map<KnowledgeId, KnowledgeDocument>()
    for (const path of new Set([writtenPath, decodedPath])) {
      const relativePaths = [posix.normalize(path)]
      if (reference.link || !path.includes('/')) relativePaths.push(posix.join(posix.dirname(page.document.relativePath), path))
      for (const relativePath of relativePaths) {
        for (const document of lookup.paths.get(exactKey(relativePath)) ?? []) matches.set(document.id, document)
      }
    }
    if (matches.size > 0) return resolution(matches.size === 1 ? 'matched' : 'ambiguous', decodedPath, [...matches.values()])
  }
  const candidates = lookup.names.get(nameKey(posix.basename(decodedPath))) ?? []
  const value = resolution(candidates.length === 0 ? 'missing' : candidates.length === 1 ? 'candidate' : 'ambiguous', decodedPath, candidates)
  return reference.field === '来源' && !reference.link && !namedPath ? { ...value, optionalLabel: true } : value
}

function candidateSummary({ id, title, relativePath }: KnowledgeDocument): KnowledgeLegacySourceReference['candidates'][number] {
  return { id, title, relativePath }
}

/** Same-collection original identities and migration evidence derived from the admitted file snapshot. */
export class LegacySourceIndex {
  private readonly collections = new Map<CollectionId, CollectionLookup>()
  private readonly liveDocuments = new Set<KnowledgeId>()
  private readonly summaries = new Map<CollectionId, KnowledgeLegacySourcePreview['summary']>()

  /** @param records - current visible records, including sources and imported Wiki. */
  constructor(records: Iterable<IndexedKnowledge>) {
    for (const record of records) {
      const { document } = record
      this.liveDocuments.add(document.id)
      let lookup = this.collections.get(document.collectionId)
      if (lookup === undefined) {
        lookup = { originals: new Map(), paths: new Map(), names: new Map(), pages: [] }
        this.collections.set(document.collectionId, lookup)
      }
      if (document.kind === 'source') {
        lookup.originals.set(document.id, document)
        if (document.readOnly) add(lookup.paths, exactKey(document.relativePath), document)
        const names = new Set([document.name, document.title, posix.basename(document.name, posix.extname(document.name))].map(nameKey))
        for (const name of names) add(lookup.names, name, document)
      }
      if (record.legacySources !== undefined) lookup.pages.push(record)
    }
  }

  /**
   * Resolve legacy evidence and retain failed reference diagnostics for reading and health checks.
   * @param record - current record containing parsed legacy metadata.
   * @returns derived source IDs and review diagnostics for references with no verified original.
   */
  evidence(record: IndexedKnowledge): { sourceIds: readonly KnowledgeId[]; issues: readonly KnowledgeReferenceIssue[] } {
    const lookup = this.collections.get(record.document.collectionId)
    if (lookup === undefined) return { sourceIds: [], issues: [] }
    const ids = new Set<KnowledgeId>()
    const issues: KnowledgeReferenceIssue[] = []
    for (const reference of record.legacySources?.references ?? []) {
      const result = resolveReference(reference, record, lookup)
      if (result.status === 'matched') {
        for (const item of result.matches) ids.add(item.id)
      } else if (!result.optionalLabel) {
        issues.push({ target: result.label || reference.field, reason: result.status === 'candidate' ? 'missing' : result.status, line: 1 })
      }
    }
    return { sourceIds: [...ids], issues }
  }

  /**
   * Preview read-only evidence changes within one collection, bounded by the complete response size.
   * @param collectionId - collection whose admitted Wiki pages are reviewed.
   * @param offset - zero-based page offset.
   * @param limit - maximum rows returned.
   * @param maxBytes - maximum serialized result bytes, including summary and pagination.
   * @returns review states and possible source IDs. The operation writes no records.
   */
  preview(collectionId: CollectionId, offset: number, limit: number, maxBytes?: number): KnowledgeLegacySourcePreview {
    const lookup = this.collections.get(collectionId)
    const total = lookup?.pages.length ?? 0
    let summary = this.summaries.get(collectionId)
    if (summary === undefined) {
      const counts: Record<KnowledgeLegacySourceRow['state'], number> = { linked: 0, needs_review: 0, missing_metadata: 0, invalid_metadata: 0 }
      if (lookup !== undefined) for (const record of lookup.pages) counts[this.inspect(record, lookup).state] += 1
      this.summaries.set(collectionId, counts)
      summary = counts
    }
    const items: KnowledgeLegacySourceRow[] = []
    const page = (): KnowledgeLegacySourcePreview => {
      const nextOffset = offset + items.length
      return { collectionId, offset, total, ...(nextOffset < total ? { nextOffset } : {}), summary, items }
    }
    if (lookup !== undefined) for (const record of lookup.pages.slice(offset, offset + limit)) {
      items.push(this.row(record, lookup))
      if (maxBytes !== undefined && Buffer.byteLength(JSON.stringify(page())) > maxBytes) { items.pop(); break }
    }
    const result = page()
    if ((result.nextOffset === offset && items.length === 0)
      || (maxBytes !== undefined && Buffer.byteLength(JSON.stringify(result)) > maxBytes)) {
      throw new Error('Legacy source preview exceeds the knowledge response byte limit.')
    }
    return result
  }

  private inspect(record: IndexedKnowledge, lookup: CollectionLookup): {
    state: KnowledgeLegacySourceRow['state']
    resolutions: readonly Resolution[]
  } {
    const metadata = record.legacySources
    const resolutions = metadata?.references.map(reference => resolveReference(reference, record, lookup)) ?? []
    const native = record.sourceIds.filter(id => id !== record.document.id && this.liveDocuments.has(id)).length
    const matched = resolutions.some(value => value.status === 'matched')
    const invalid = metadata?.invalid === true || resolutions.some(value => value.status === 'invalid')
    const review = (metadata?.omittedReferences ?? 0) > 0 || native !== record.sourceIds.length
      || resolutions.some(value => value.status !== 'matched' && (!value.optionalLabel || (native === 0 && !matched)))
    return { resolutions, state: invalid ? 'invalid_metadata' : review ? 'needs_review' : native > 0 || matched ? 'linked' : 'missing_metadata' }
  }

  private row(record: IndexedKnowledge, lookup: CollectionLookup): KnowledgeLegacySourceRow {
    const { state, resolutions } = this.inspect(record, lookup)
    const suggestions = new Set<KnowledgeId>()
    const references: KnowledgeLegacySourceReference[] = []
    for (const [index, reference] of (record.legacySources?.references ?? []).entries()) {
      const result = resolutions[index]
      if (result === undefined) continue
      if (result.status === 'matched') for (const item of result.matches) suggestions.add(item.id)
      references.push({ field: reference.field, label: result.label, status: result.status,
        candidates: result.matches.slice(0, maxVisibleCandidates).map(candidateSummary) })
    }
    return { ...candidateSummary(record.document), state, nativeSourceIds: record.sourceIds, suggestedSourceIds: [...suggestions],
      references, omittedReferences: record.legacySources?.omittedReferences ?? 0 }
  }
}
