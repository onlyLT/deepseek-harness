/** Read-only source discovery and in-memory full-text and Wiki-reference indexes. */
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, posix, relative, sep } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { RE2JS } from 're2js'
import { knowledgeQuality } from './quality.ts'
import { LegacySourceIndex, readLegacySources, type LegacySources } from './legacy-sources.ts'
import { knowledgeExcerpt, knowledgeLocation, knowledgeReferences, knowledgeSections, type KnowledgeLinkEdit } from './markdown.ts'
import { SearchTerms, searchText } from './search-terms.ts'
import { KnowledgeSearchPostings, type KnowledgeSearchFields } from './search-postings.ts'
import type {
  CollectionId, KnowledgeDocument, KnowledgeGraph, KnowledgeGraphEdge, KnowledgeGraphQuery,
  KnowledgeCoverage, KnowledgeCursor, KnowledgeGrep, KnowledgeGrepResult, KnowledgeId, KnowledgeOutline,
  KnowledgeLegacySourcePreview, KnowledgeRead, KnowledgeSearch, KnowledgeSearchHit, KnowledgeSearchResult, KnowledgeSort, KnowledgeStatus,
} from './types.ts'

/** Indexed bytes belong to an original file; content is its admitted text or parsed text. */
export interface IndexedKnowledge {
  readonly document: KnowledgeDocument
  readonly path: string
  readonly content: string
  readonly sourceIds: readonly KnowledgeId[]
  readonly ocrPages?: KnowledgeRead['ocrPages']
  readonly legacySources?: LegacySources
}

/** One unresolved link, with an optional edit covering its exact Markdown source span. */
export type KnowledgeReferenceIssue = NonNullable<KnowledgeRead['referenceIssues']>[number] & {
  readonly edit?: KnowledgeLinkEdit
}

/** Trusted deployment root, never accepted as an arbitrary browser path. */
export interface KnowledgeRoot {
  readonly id: CollectionId
  readonly name: string
  readonly path: string
}

/** Bounds enforced before reading source text or admitting another document. */
export interface KnowledgeScanLimits {
  readonly maxFileBytes: number
  readonly maxTextCharacters: number
  readonly maxDocuments: number
}

const textExtensions = new Set(['.md', '.txt', '.csv', '.tsv', '.json', '.yaml', '.yml', '.html', '.htm'])
const ignoredNames = new Set(['node_modules', '__pycache__', 'Thumbs.db', 'desktop.ini', '工具', 'scripts', 'cache'])
const ancillaryMarkdown = new Set(['claude.md', 'agents.md', 'readme.md'])
const originalDirectories = new Set(['原文库', '原文', 'raw', 'sources', 'source', 'originals'])

function ignored(name: string): boolean {
  return name.startsWith('.') || name.startsWith('~$') || name.endsWith('~') || ignoredNames.has(name) || ancillaryMarkdown.has(name.toLowerCase())
}

function normalized(value: string): string { return value.normalize('NFC').toLowerCase() }

function within(root: string, path: string): boolean {
  const rest = relative(root, path)
  return rest === '' || (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest))
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/[,，\s]+/u).filter(Boolean)
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function frontmatter(content: string): { record: Record<string, unknown>; error?: string } {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content)
  if (match?.[1] === undefined) return { record: {} }
  try {
    const parsed: unknown = parseYaml(match[1])
    return { record: typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {} }
  } catch (error) {
    return { record: {}, error: `Invalid YAML metadata: ${error instanceof Error ? error.message : String(error)}` }
  }
}

function metadata(content: string, legacyWiki: boolean): {
  title?: string
  category?: string
  tags: string[]
  sourceIds: KnowledgeId[]
  error?: string
  importedStatus?: string
  legacySources?: LegacySources
} {
  const { record, error } = frontmatter(content)
  const heading = /^#\s+(.+?)\s*#*\s*$/mu.exec(content)?.[1]
  const title = typeof record.title === 'string' && record.title.trim() !== '' ? record.title.trim() : heading
  const categoryValues = strings(record.category ?? record['领域'] ?? record['分类'] ?? record['科室'])
  const category = categoryValues.length > 0 ? categoryValues.join(' / ') : undefined
  return {
    ...(title === undefined ? {} : { title }),
    ...(category === undefined ? {} : { category }),
    tags: [...new Set([...strings(record.tags), ...strings(record['主题'])])],
    sourceIds: strings(record.sourceIds ?? record.source_ids) as KnowledgeId[],
    ...(legacyWiki ? { legacySources: readLegacySources(record, error !== undefined) } : {}),
    ...(typeof record['状态'] === 'string' ? { importedStatus: record['状态'] } : {}),
    ...(error === undefined ? {} : { error }),
  }
}

async function readText(path: string, root: string, limits: KnowledgeScanLimits, signal: AbortSignal): Promise<string> {
  const target = await realpath(path)
  if (!within(root, target)) throw new Error('The source resolves outside its configured collection.')
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > limits.maxFileBytes) throw new Error('The source exceeds the configured text-read byte limit.')
    const buffer = Buffer.alloc(Math.min(info.size + 1, limits.maxFileBytes + 1))
    let length = 0
    while (length < buffer.length) {
      signal.throwIfAborted()
      const part = await handle.read(buffer, length, buffer.length - length, null)
      if (part.bytesRead === 0) break
      length += part.bytesRead
    }
    if (length > info.size || length > limits.maxFileBytes) throw new Error('The source changed during indexing; refresh the collection.')
    const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length))
    if (content.length > limits.maxTextCharacters) throw new Error('The source exceeds the configured text-character limit.')
    if (content.includes('\u0000')) throw new Error('The source contains binary data, not UTF-8 text.')
    return content
  } finally { await handle.close() }
}

/**
 * Index configured directories without changing originals or reading binary bodies.
 * Symlinks and hidden directories are excluded; invalid roots and document-count overflow reject the scan.
 * Individual unreadable text files remain visible with a failed status.
 * @param roots - trusted deployment collection directories.
 * @param limits - resolved source and corpus limits.
 * @param signal - cancellation observed between directory and file reads.
 * @returns metadata and bounded plaintext for every admitted regular file.
 */
export async function scanKnowledgeRoots(
  roots: readonly KnowledgeRoot[], limits: KnowledgeScanLimits, signal: AbortSignal,
): Promise<IndexedKnowledge[]> {
  const records: IndexedKnowledge[] = []
  for (const root of roots) {
    signal.throwIfAborted()
    if (!isAbsolute(root.path)) throw new Error(`Knowledge collection '${root.id}' requires an absolute directory.`)
    const rootInfo = await lstat(root.path)
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error(`Knowledge collection '${root.id}' must be a real directory.`)
    const canonical = await realpath(root.path)
    const pending = [canonical]
    while (pending.length > 0) {
      signal.throwIfAborted()
      const directory = pending.pop() as string
      const current = await lstat(directory)
      if (current.isSymbolicLink() || !current.isDirectory() || !within(canonical, await realpath(directory))) continue
      const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))
      for (const entry of entries) {
        signal.throwIfAborted()
        if (ignored(entry.name) || entry.isSymbolicLink()) continue
        const path = join(directory, entry.name)
        if (entry.isDirectory()) { pending.push(path); continue }
        if (!entry.isFile()) continue
        const info = await lstat(path)
        if (info.isSymbolicLink() || !info.isFile()) continue
        if (records.length >= limits.maxDocuments) throw new Error(`Knowledge collections exceed maxDocuments (${limits.maxDocuments}).`)
        const relativePath = relative(canonical, path).split(sep).join('/')
        const extension = extname(entry.name).toLowerCase()
        const original = relativePath.split('/').slice(0, -1).some(segment => originalDirectories.has(normalized(segment)))
        const document: KnowledgeDocument = {
          id: `src-${createHash('sha256').update(JSON.stringify([root.id, relativePath])).digest('hex')}` as KnowledgeId,
          collectionId: root.id, name: entry.name, title: basename(entry.name, extname(entry.name)), relativePath,
          kind: extension === '.md' && !original ? 'wiki' : 'source', status: 'unparsed', extension: extension.slice(1),
          category: relativePath.includes('/') ? relativePath.split('/')[0] as string : '', tags: [],
          bytes: info.size, updatedAt: info.mtime.toISOString(), readOnly: true, excerpt: '',
        }
        if (!textExtensions.has(extension)) { records.push({ document, path, content: '', sourceIds: [] }); continue }
        const legacyWiki = document.kind === 'wiki' && normalized(relativePath) !== 'index.md'
        try {
          const content = await readText(path, canonical, limits, signal)
          const meta = metadata(content, legacyWiki)
          records.push({ document: { ...document, status: 'ready', title: meta.title ?? document.title,
            category: meta.category ?? document.category, tags: meta.tags, excerpt: knowledgeExcerpt(content),
            ...(meta.importedStatus === undefined ? {} : { importedStatus: meta.importedStatus }),
            ...(meta.error === undefined ? {} : { error: meta.error }) }, path, content, sourceIds: meta.sourceIds,
          ...(meta.legacySources === undefined ? {} : { legacySources: meta.legacySources }) })
        } catch (error) {
          signal.throwIfAborted()
          records.push({ document: { ...document, status: 'failed', error: error instanceof Error ? error.message : String(error) },
            path, content: '', sourceIds: [], ...(legacyWiki ? { legacySources: readLegacySources({}, true) } : {}) })
        }
      }
    }
  }
  return records
}

function pageLimit(value: number | undefined, maximum: number): number {
  if (value === undefined) return maximum
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error(`limit must be an integer from 1 to ${maximum}.`)
  return value
}

function decodedTarget(raw: string): string | undefined {
  const value = raw.trim().split('#', 1)[0]?.split('?', 1)[0] ?? ''
  if (value === '' || /^[a-z][\w+.-]*:/iu.test(value) || value.startsWith('//')) return undefined
  try { return decodeURIComponent(value).replaceAll('\\', '/') }
  catch (error) { if (error instanceof URIError) return undefined; throw error }
}

function localReference(raw: string): boolean {
  const value = raw.trim()
  if (value === '' || value.startsWith('#') || value.startsWith('?')) return false
  if (/^[a-z]:[\\/]/iu.test(value) || /^file:/iu.test(value)) return true
  return !/^[a-z][\w+.-]*:/iu.test(value) && !value.startsWith('//')
}

type GraphAdjacency = ReadonlyMap<KnowledgeId, ReadonlyMap<KnowledgeId, KnowledgeGraphEdge>>

interface ReferenceIndex {
  readonly outgoing: GraphAdjacency
  readonly incoming: GraphAdjacency
  readonly unresolved: ReadonlyMap<KnowledgeId, readonly string[]>
  readonly issues: ReadonlyMap<KnowledgeId, readonly KnowledgeReferenceIssue[]>
}

interface GraphSelection {
  readonly distances: ReadonlyMap<KnowledgeId, number>
  readonly total: number
}

function* graphNeighbors(references: ReferenceIndex, id: KnowledgeId, relation: KnowledgeGraphQuery['relation'],
  direction?: KnowledgeGraphQuery['direction']): IterableIterator<KnowledgeId> {
  if (direction !== 'incoming') {
    for (const [neighbor, edge] of references.outgoing.get(id) ?? []) {
      if (relation === undefined || edge.kind === relation) yield neighbor
    }
  }
  if (direction !== 'outgoing') {
    for (const [neighbor, edge] of references.incoming.get(id) ?? []) {
      if (relation === undefined || edge.kind === relation) yield neighbor
    }
  }
}

function projectGraphEdges(outgoing: GraphAdjacency, distances: ReadonlyMap<KnowledgeId, number>,
  relation: KnowledgeGraphQuery['relation'], direction: KnowledgeGraphQuery['direction']): KnowledgeGraphEdge[] {
  const edges: KnowledgeGraphEdge[] = []
  for (const [source, distance] of distances) {
    const adjacent = outgoing.get(source)
    if (adjacent === undefined) continue
    // A high-degree document need not enumerate edges to nodes outside the projection.
    const targets = adjacent.size <= distances.size ? adjacent.keys() : distances.keys()
    for (const target of targets) {
      const edge = adjacent.get(target)
      const targetDistance = distances.get(target)
      if (edge === undefined || targetDistance === undefined || (relation !== undefined && edge.kind !== relation)) continue
      if (direction === 'incoming' && distance <= targetDistance) continue
      if (direction === 'outgoing' && distance >= targetDistance) continue
      edges.push(edge)
    }
  }
  return edges
}

const searchTitles = new Intl.Collator('zh-CN', { numeric: true })
const uncasedLiteral = /^[\p{Script=Han}\p{Decimal_Number}\p{Punctuation}\p{Zs}]+$/u
const searchCacheEntries = 64

interface RankedDocuments {
  readonly records: IndexedKnowledge[]
  readonly qualityCounts: NonNullable<KnowledgeSearchResult['qualityCounts']>
}

interface PreparedSearch extends RankedDocuments {
  readonly signature: string
  readonly terms: SearchTerms
  readonly locations: Map<KnowledgeId, ReturnType<SearchTerms['evidenceFor']>>
}

/** Mutable index published only after its caller commits a source or metadata update. */
export class KnowledgeIndex {
  private readonly generation = randomUUID()
  private revision = 0
  private readonly collectionNames = new Map<string, CollectionId>()
  private readonly documents = new Map<KnowledgeId, IndexedKnowledge>()
  private readonly searchable = new Map<KnowledgeId, KnowledgeSearchFields>()
  private readonly postings: KnowledgeSearchPostings
  private readonly parsedReferences = new WeakMap<IndexedKnowledge, ReturnType<typeof knowledgeReferences>>()
  private readonly lineCounts = new WeakMap<IndexedKnowledge, number>()
  private readonly coverageCache = new Map<string, KnowledgeCoverage>()
  private readonly searchCache = new Map<string, PreparedSearch>()
  private cachedRecords = 0
  private references: ReferenceIndex | undefined
  private legacyReferences: LegacySourceIndex | undefined

  /**
   * @param maxSearchResults - maximum records returned by one search page.
   * @param maxGraphNodes - maximum visible graph nodes.
   * @param maxSearchIndexPostings - maximum retained substring key/document pairs, or zero to scan all candidates.
   * @param stale - Wiki review markers shared by all reads until invalidateSearch().
   */
  constructor(private readonly maxSearchResults: number, private readonly maxGraphNodes: number,
    maxSearchIndexPostings = 4_194_304, private readonly stale?: (id: KnowledgeId) => boolean) {
    this.postings = new KnowledgeSearchPostings(maxSearchIndexPostings)
  }

  /** Replace the complete index after a successful scan.
   * @param records - committed source and owned-library records.
   */
  replace(records: readonly IndexedKnowledge[]): void {
    for (const record of records) this.reuseParsedReferences(record)
    this.documents.clear()
    this.searchable.clear()
    this.postings.clear()
    this.invalidateSearch()
    for (const record of records) this.addSearchable(record)
    this.references = undefined
    this.legacyReferences = undefined
  }

  /** Publish one durable update and invalidate derived references.
   * @param record - committed document metadata and admitted text.
   */
  upsert(record: IndexedKnowledge): void {
    this.reuseParsedReferences(record)
    this.invalidateSearch()
    this.addSearchable(record)
    this.references = undefined
    this.legacyReferences = undefined
  }

  private reuseParsedReferences(record: IndexedKnowledge): void {
    const previous = this.documents.get(record.document.id)
    if (!previous || (previous.legacySources === undefined) !== (record.legacySources === undefined)) return
    const parsed = this.parsedReferences.get(previous)
    if (parsed && previous.content === record.content) this.parsedReferences.set(record, parsed)
  }

  private addSearchable(record: IndexedKnowledge): void {
    const { document } = record
    const previous = this.searchable.get(document.id)
    if (previous !== undefined) this.postings.remove(document.id, previous)
    this.documents.set(document.id, record)
    const fields = { title: searchText(document.title), name: searchText(document.name),
      metadata: searchText([document.name, document.relativePath, document.category, ...document.tags].join('\n')),
      content: searchText(record.content) }
    this.searchable.set(document.id, fields)
    this.postings.add(document.id, fields)
  }

  /** Drop ranked pages and invalidate their continuations after a document or review-state change. */
  invalidateSearch(): void {
    this.revision += 1
    this.coverageCache.clear()
    this.searchCache.clear()
    this.cachedRecords = 0
  }

  /** Read one indexed record without filesystem access.
   * @param id - stable document identity.
   * @returns record, or undefined when the identity is absent.
   */
  get(id: KnowledgeId): IndexedKnowledge | undefined { return this.documents.get(id) }

  /** Snapshot the indexed records for counts and persistence overlays.
   * @returns records in insertion order.
   */
  records(): readonly IndexedKnowledge[] { return [...this.documents.values()] }

  /**
   * Review imported Wiki source references against one published collection.
   * @param collectionId - collection to inspect.
   * @param offset - validated zero-based row offset.
   * @param limit - validated maximum number of returned rows.
   * @param maxBytes - optional complete serialized response limit.
   * @returns current bounded preview without changing originals or Wiki pages.
   */
  legacySourcePreview(collectionId: CollectionId, offset: number, limit: number, maxBytes?: number): KnowledgeLegacySourcePreview {
    return this.legacyReferenceIndex().preview(collectionId, offset, limit, maxBytes)
  }

  /**
   * Look up verified legacy evidence for a mounted Wiki without reading the filesystem.
   * @param id - document in the current index.
   * @returns resolved original identities and review diagnostics, or undefined for other documents.
   */
  legacySourceEvidence(id: KnowledgeId): ReturnType<LegacySourceIndex['evidence']> | undefined {
    const record = this.documents.get(id)
    return record?.legacySources === undefined ? undefined : this.legacyReferenceIndex().evidence(record)
  }

  private legacyReferenceIndex(): LegacySourceIndex {
    return this.legacyReferences ??= new LegacySourceIndex(this.documents.values())
  }

  /**
   * Resolve local links against all visible collections before selecting a health-check scope.
   * @returns diagnostics and exact source edits by originating document.
   */
  referenceDiagnostics(): ReadonlyMap<KnowledgeId, readonly KnowledgeReferenceIssue[]> {
    return this.referenceIndex().issues
  }

  /**
   * Set explicit logical collection names used to resolve cross-library relative links.
   * @param collections - visible collections with stable ids and display names.
   */
  setCollections(collections: readonly { id: CollectionId; name: string }[]): void {
    this.collectionNames.clear()
    for (const collection of collections) {
      this.collectionNames.set(normalized(collection.id), collection.id)
      this.collectionNames.set(normalized(collection.name), collection.id)
    }
    this.references = undefined
  }

  /**
   * Count text availability in the metadata-filtered scope before matching keywords.
   * @param request - collection and metadata filters.
   * @param selected - optional fixed document scope for the current question.
   * @returns counts whose warnings prevent an empty result from implying complete coverage.
   */
  coverage(request: KnowledgeSearch, selected?: ReadonlySet<KnowledgeId>): KnowledgeCoverage {
    const key = JSON.stringify([request.collectionId, request.kind, request.category, request.extension,
      request.status, request.quality, selected === undefined ? null : [...selected].sort()])
    const cached = this.coverageCache.get(key)
    if (cached !== undefined) return { ...cached }
    const counts = { documents: 0, ready: 0, warned: 0, unparsed: 0, unsupported: 0, failed: 0 }
    for (const { document } of this.filtered(request, undefined, selected)) {
      const quality = knowledgeQuality(document, this.stale?.(document.id))
      if (request.quality !== undefined && request.quality !== quality) continue
      counts.documents += 1
      counts[document.status] += 1
      if (quality === 'review') counts.warned += 1
    }
    if (this.coverageCache.size >= searchCacheEntries) {
      const oldest = this.coverageCache.keys().next().value
      if (oldest !== undefined) this.coverageCache.delete(oldest)
    }
    this.coverageCache.set(key, counts)
    return { ...counts }
  }

  /** Search titles and filenames, or all indexed fields and admitted text.
   * @param request - optional collection/kind filters and bounded page.
   * @param maxBytes - complete UTF-8 response budget, when configured.
   * @param project - additional document metadata included before the byte budget is applied.
   * @param policyMatches - current documents matching the query's complete policy number.
   * @param selected - optional document scope applied before counting and ranking.
   * @returns ranked matching metadata and the total before pagination.
   */
  search(
    request: KnowledgeSearch, maxBytes?: number, project?: (document: KnowledgeDocument) => Omit<KnowledgeSearchHit, 'quality'>,
    policyMatches?: ReadonlySet<KnowledgeId>, selected?: ReadonlySet<KnowledgeId>,
  ): KnowledgeSearchResult {
    const limit = pageLimit(request.limit, this.maxSearchResults)
    const passageLimit = request.passageLimit ?? 1
    if (!Number.isSafeInteger(passageLimit) || passageLimit < 1) throw new Error('passageLimit must be a positive integer.')
    const signature = this.signature('search', request, policyMatches, selected)
    const offset = request.cursor === undefined ? request.offset ?? 0 : this.cursorOffset(request.cursor, signature)
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('offset must be a non-negative integer.')
    if (request.cursor !== undefined && request.offset !== undefined) throw new Error('Use cursor or offset, not both.')
    const prepared = this.prepareSearch(signature, request, policyMatches, selected)
    const found = prepared.records
    const items = found.slice(offset, offset + limit).map<KnowledgeSearchHit>((record) => {
      const result = project === undefined ? record.document : project(record.document)
      const document = this.stale?.(result.id) ? { ...result, wikiNeedsReview: true as const } : result
      const evidence = this.searchEvidence(record, prepared, policyMatches?.has(result.id) === true,
        Math.min(passageLimit, this.maxSearchResults))
      return { ...document, quality: knowledgeQuality(document), ...evidence }
    })
    const coverage = this.coverage(request, selected)
    const page = (): KnowledgeSearchResult => {
      const nextOffset = Math.min(found.length, offset + items.length)
      return { items, total: found.length, nextOffset,
        nextCursor: nextOffset < found.length ? this.cursor(signature, nextOffset) : null,
        truncated: nextOffset < found.length, coverage, qualityCounts: { ...prepared.qualityCounts },
        outcome: found.length > 0 ? 'matches'
          : (request.field ?? 'all') === 'all' && coverage.unparsed + coverage.unsupported + coverage.failed + coverage.warned > 0 ? 'incomplete'
            : 'no_match' }
    }
    const complete = page()
    if (maxBytes === undefined || Buffer.byteLength(JSON.stringify(complete)) <= maxBytes) return complete
    if (items.length > 1) {
      // The continuation can grow when the last item is removed. Recheck its envelope at each offset.
      const itemBytes = items.map(item => Buffer.byteLength(JSON.stringify(item)))
      let bytes = itemBytes.reduce((sum, size) => sum + size, 0)
      for (const size of itemBytes.reverse()) {
        if (items.length === 1) break
        const envelope = Buffer.byteLength(JSON.stringify({ ...page(), items: [] }))
        if (envelope + bytes + items.length - 1 <= maxBytes) break
        items.pop()
        bytes -= size
      }
      if (items.length > 1) return page()
    }
    if (items[0]?.additionalMatches !== undefined && Buffer.byteLength(JSON.stringify(page())) > maxBytes) {
      const { additionalMatches: _additionalMatches, ...document } = items[0]
      items[0] = document
    }
    if (items[0]?.policy !== undefined && Buffer.byteLength(JSON.stringify(page())) > maxBytes) {
      const { policy: _policy, ...document } = items[0]
      items[0] = document
    }
    if (Buffer.byteLength(JSON.stringify(page())) > maxBytes) throw new Error('One search result exceeds the response budget; increase maxResponseBytes.')
    return page()
  }

  private prepareSearch(signature: string, request: KnowledgeSearch, policyMatches?: ReadonlySet<KnowledgeId>,
    selected?: ReadonlySet<KnowledgeId>): PreparedSearch {
    const cached = this.searchCache.get(signature)
    if (cached !== undefined) {
      this.searchCache.delete(signature)
      this.searchCache.set(signature, cached)
      return cached
    }
    const terms = new SearchTerms(request)
    const prepared: PreparedSearch = { signature, terms, locations: new Map(),
      ...this.matches(request, policyMatches, undefined, terms, selected) }
    if (request.query.length > 4096) return prepared
    // Broad sorted results share a reference budget proportional to the active corpus.
    while (this.searchCache.size >= searchCacheEntries || this.cachedRecords + prepared.records.length > 2 * this.documents.size) {
      const oldest = this.searchCache.values().next().value
      if (oldest === undefined) break
      this.searchCache.delete(oldest.signature)
      this.cachedRecords -= oldest.records.length
    }
    this.searchCache.set(signature, prepared)
    this.cachedRecords += prepared.records.length
    return prepared
  }

  private searchEvidence(record: IndexedKnowledge, search: PreparedSearch, policy: boolean, limit: number): ReturnType<SearchTerms['evidenceFor']> {
    const id = record.document.id
    const cached = search.locations.get(id)
    if (cached) return cached
    const fields = this.searchable.get(id)
    if (fields === undefined) throw new Error(`Search fields are missing for knowledge document: ${id}`)
    const evidence = search.terms.evidenceFor(record.content, fields, policy, limit)
    // Keep a bounded prefix. Evicting it during a long page would miss every entry on a repeated read.
    if ((search.locations.size + 1) * limit <= this.maxSearchResults) search.locations.set(id, evidence)
    return evidence
  }

  /**
   * Return a section page without requiring a complete large index in one model response.
   * @param id - live indexed document identity.
   * @param offset - zero-based section offset.
   * @param limit - positive section page size.
   * @returns document size and section locations with continuation.
   */
  outline(id: KnowledgeId, offset: number, limit: number): KnowledgeOutline {
    const record = this.documents.get(id)
    if (record === undefined) throw new Error(`Unknown knowledge document: ${id}`)
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Outline offset must be a non-negative integer.')
    pageLimit(limit, this.maxSearchResults)
    const sections = knowledgeSections(record.content)
    return { id, title: record.document.title, characters: record.content.length, lines: record.content.split('\n').length,
      sections: sections.slice(offset, offset + limit), nextOffset: offset + limit < sections.length ? offset + limit : null }
  }

  /**
   * Search live extracted text using literal terms or bounded RE2 expressions, with source locations.
   * @param request - filters, expression, context and continuation.
   * @param limits - resolved output and scan bounds.
   * @param signal - caller cancellation checked between documents and scan batches.
   * @param selected - optional document scope applied before coverage and line budgets.
   * @returns a byte-bounded page; nextCursor indicates remaining lines, including after a zero-match page.
   */
  async grep(
    request: KnowledgeGrep,
    limits: { maxBytes: number; scanLines: number; contextLines: number; patternCharacters: number },
    signal: AbortSignal,
    selected?: ReadonlySet<KnowledgeId>,
  ): Promise<KnowledgeGrepResult> {
    if (request.pattern === '' || request.pattern.length > limits.patternCharacters) throw new Error('Grep pattern is empty or exceeds maxGrepPatternCharacters.')
    const context = request.contextLines ?? 2
    if (!Number.isSafeInteger(context) || context < 0 || context > limits.contextLines) throw new Error('Grep contextLines exceeds maxGrepContextLines.')
    const limit = pageLimit(request.limit, this.maxSearchResults)
    const signature = this.signature('grep', request, undefined, selected)
    const start = request.cursor === undefined ? 0 : this.cursorOffset(request.cursor, signature)
    const revision = this.revision
    const expression = RE2JS.compile(request.regex ? request.pattern : RE2JS.quote(request.pattern),
      request.caseSensitive ? 0 : RE2JS.CASE_INSENSITIVE)
    const literal = !request.regex
    const directLiteral = literal && (request.caseSensitive === true || uncasedLiteral.test(request.pattern))
    const records = this.filtered({ ...request, query: '' }, undefined, selected)
    const items: KnowledgeGrepResult['items'][number][] = []
    const coverage = this.coverage({ ...request, query: '' }, selected)
    let ordinal = 0
    let scannedLines = 0
    let next: number | null = null
    const page = (): KnowledgeGrepResult => ({ items, nextCursor: next === null ? null : this.cursor(signature, next, revision),
      truncated: next !== null, coverage, scannedLines })
    scan: for (const record of records) {
      signal.throwIfAborted()
      if (record.content === '') continue
      if (literal || ordinal < start) {
        const lineCount = this.countLines(record)
        const first = Math.max(start, ordinal)
        const end = ordinal + lineCount
        if (first >= end) { ordinal = end; continue }
        if (scannedLines >= limits.scanLines || items.length >= limit) { next = first; break }
        const hasMatch = !literal || (directLiteral
          ? record.content.includes(request.pattern)
          : expression.matcher(record.content).find())
        if (!hasMatch) {
          const skipped = Math.min(end - first, limits.scanLines - scannedLines)
          const before = scannedLines
          scannedLines += skipped
          if (Math.floor(before / 500) !== Math.floor(scannedLines / 500)) {
            await new Promise<void>((resolve) => { setImmediate(resolve) })
            signal.throwIfAborted()
          }
          if (first + skipped < end) { next = first + skipped; break }
          ordinal = end
          continue
        }
      }
      const lines = record.content.split('\n')
      let character = 0
      for (let line = 0; line < lines.length; line += 1) {
        const text = lines[line] ?? ''
        const current = ordinal++
        const offset = character
        character += text.length + 1
        if (current < start) continue
        if (scannedLines >= limits.scanLines || items.length >= limit) { next = current; break scan }
        scannedLines += 1
        const match = expression.matcher(text)
        const found = match.find() ? match.start() : -1
        if (found >= 0) {
          const location = knowledgeLocation(record.content, offset + found, match.group()?.length ?? 1)
          const hit = { id: record.document.id, collectionId: record.document.collectionId, title: record.document.title,
            relativePath: record.document.relativePath, location,
            context: lines.slice(Math.max(0, line - context), line + context + 1).join('\n').slice(0, 2000) }
          items.push(hit)
          next = ordinal
          if (Buffer.byteLength(JSON.stringify(page())) > limits.maxBytes) {
            items.pop()
            next = current
            if (items.length === 0) throw new Error('One grep match exceeds the response budget; increase maxResponseBytes.')
            break scan
          }
          next = null
        }
        if (scannedLines % 500 === 0) {
          await new Promise<void>((resolve) => { setImmediate(resolve) })
          signal.throwIfAborted()
        }
      }
    }
    return page()
  }

  private countLines(record: IndexedKnowledge): number {
    const count = this.lineCounts.get(record)
    if (count !== undefined) return count
    let lines = 1
    for (let offset = record.content.indexOf('\n'); offset >= 0; offset = record.content.indexOf('\n', offset + 1)) lines += 1
    this.lineCounts.set(record, lines)
    return lines
  }

  private signature(kind: string, request: KnowledgeSearch | KnowledgeGrep, policyMatches?: ReadonlySet<KnowledgeId>,
    selected?: ReadonlySet<KnowledgeId>): string {
    const { cursor: _cursor, offset: _offset, limit: _limit, maxBytes: _bytes, ...fields } = request as KnowledgeSearch
    return createHash('sha256').update(JSON.stringify([kind, Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)),
      policyMatches === undefined ? [] : [...policyMatches].sort(), selected === undefined ? null : [...selected].sort()])).digest('hex')
  }

  private cursor(signature: string, offset: number, revision = this.revision): KnowledgeCursor {
    return Buffer.from(JSON.stringify({ generation: this.generation, revision, signature, offset })).toString('base64url') as KnowledgeCursor
  }

  private cursorOffset(cursor: KnowledgeCursor, signature: string): number {
    if (cursor.length > 1024) throw new Error('Invalid knowledge cursor.')
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (typeof value !== 'object' || value === null) throw new Error('Invalid knowledge cursor.')
    const entry = value as Record<string, unknown>
    if (entry.generation !== this.generation || entry.revision !== this.revision || entry.signature !== signature) throw new Error('Knowledge cursor expired or belongs to another query; restart the search.')
    if (!Number.isSafeInteger(entry.offset) || Number(entry.offset) < 0) throw new Error('Invalid knowledge cursor offset.')
    return Number(entry.offset)
  }

  private filtered(request: KnowledgeSearch, candidates?: Iterable<IndexedKnowledge>,
    selected?: ReadonlySet<KnowledgeId>): IndexedKnowledge[] {
    candidates ??= selected === undefined ? this.documents.values() : this.recordsFor([...selected].sort())
    const extension = request.extension?.replace(/^\./u, '').toLowerCase()
    const records: IndexedKnowledge[] = []
    for (const record of candidates) {
      const { document } = record
      if ((selected === undefined || selected.has(document.id))
        && (request.status === undefined || document.status === request.status)
        && (request.collectionId === undefined || document.collectionId === request.collectionId)
        && (request.kind === undefined || document.kind === request.kind)
        && (request.category === undefined || document.category === request.category)
        && (extension === undefined || document.extension === extension)) records.push(record)
    }
    return records
  }

  /** Read a page and its actual resolved references; unknown identities reject.
   * @param id - document identity.
   * @returns admitted content, resolved references, and local targets absent from the configured collections.
   */
  read(id: KnowledgeId): KnowledgeRead {
    const record = this.documents.get(id)
    if (record === undefined) throw new Error(`Unknown knowledge document: ${id}`)
    const references = this.referenceIndex()
    const related = (ids: Iterable<KnowledgeId>): KnowledgeDocument[] => [...ids]
      .map(key => this.documents.get(key)?.document).filter((value): value is KnowledgeDocument => value !== undefined)
    return { document: record.document, content: record.content,
      ...(record.ocrPages === undefined ? {} : { ocrPages: record.ocrPages }),
      links: related(references.outgoing.get(id)?.keys() ?? []),
      backlinks: related(references.incoming.get(id)?.keys() ?? []),
      unresolvedLinks: references.unresolved.get(id) ?? [],
      referenceIssues: (references.issues.get(id) ?? []).map(({ edit: _edit, ...issue }) => issue) }
  }

  /** Project bounded connections or the neighborhood of one document using the resolved-reference index.
   * @param request - focus, collection and text scope, relations and node limit.
   * @param policyMatches - current documents matching the query's complete policy number.
   * @returns actual links and a truncation flag when matching documents were omitted.
   */
  graph(request: KnowledgeGraphQuery, policyMatches?: ReadonlySet<KnowledgeId>): KnowledgeGraph {
    const limit = pageLimit(request.limit, this.maxGraphNodes)
    const references = this.referenceIndex()
    const { field, ...scope } = request
    const search = { ...scope, query: request.query ?? '', ...(field === undefined ? {} : { field }) }
    const rank = (candidates?: Iterable<IndexedKnowledge>): IndexedKnowledge[] => {
      const found = this.matches(search, policyMatches, candidates).records
      if (search.query.trim() !== '') return found
      const degree = (id: KnowledgeId): number =>
        (references.outgoing.get(id)?.size ?? 0) + (references.incoming.get(id)?.size ?? 0)
      return found.sort((left, right) => degree(right.document.id) - degree(left.document.id)
        || Number(right.document.kind === 'wiki') - Number(left.document.kind === 'wiki'))
    }
    const { distances, total } = request.focus === undefined
      ? this.graphOverview(rank().map(({ document }) => document.id), request, references, limit)
      : this.graphNeighborhood(request.focus, request, references, limit, rank)
    const omittedNodes = total - distances.size
    const direction = request.focus === undefined ? undefined : request.direction
    return {
      nodes: [...distances.keys()].map((id) => {
        const document = this.documents.get(id)?.document
        if (document === undefined) throw new Error(`Unknown knowledge document: ${id}`)
        return { id, title: document.title, collectionId: document.collectionId, kind: document.kind, category: document.category }
      }),
      edges: projectGraphEdges(references.outgoing, distances, request.relation, direction),
      truncated: omittedNodes > 0,
      ...(omittedNodes > 0 ? { omittedNodes } : {}),
    }
  }

  private graphOverview(ranked: readonly KnowledgeId[], request: KnowledgeGraphQuery, references: ReferenceIndex,
    limit: number): GraphSelection {
    const matching = new Set(ranked)
    const distances = new Map<KnowledgeId, number>()
    const isolated: KnowledgeId[] = []
    let connected = 0
    for (const id of ranked) {
      if (request.connectedOnly !== true && distances.size === limit) break
      let partner: KnowledgeId | undefined
      for (const neighbor of graphNeighbors(references, id, request.relation)) {
        if (!matching.has(neighbor)) continue
        partner = neighbor
        if (distances.size !== limit - 1 || limit === 1 || distances.has(neighbor)) break
      }
      if (partner === undefined) {
        if (isolated.length < limit) isolated.push(id)
        continue
      }
      connected += 1
      if (distances.has(id) || distances.size === limit) continue
      if (limit > 1 && distances.size === limit - 1 && !distances.has(partner)) continue
      distances.set(id, 0)
      if (distances.size < limit) distances.set(partner, 0)
    }
    if (request.connectedOnly !== true) {
      for (const id of isolated) {
        if (distances.size === limit) break
        distances.set(id, 0)
      }
    }
    return { distances, total: request.connectedOnly === true ? connected : ranked.length }
  }

  private graphNeighborhood(focus: KnowledgeId, request: KnowledgeGraphQuery, references: ReferenceIndex, limit: number,
    rank: (candidates: Iterable<IndexedKnowledge>) => IndexedKnowledge[]): GraphSelection {
    if (!this.documents.has(focus)) throw new Error(`Unknown knowledge document: ${focus}`)
    const depth: unknown = request.depth ?? 1
    if (depth !== 1 && depth !== 2) throw new Error('Knowledge graph depth must be one or two.')
    const distances = new Map([[focus, 0]])
    const visited = new Set([focus])
    let frontier = [focus]
    let total = 1
    for (let distance = 1; distance <= depth && frontier.length > 0; distance += 1) {
      const candidates: IndexedKnowledge[] = []
      for (const id of frontier) {
        for (const neighbor of graphNeighbors(references, id, request.relation, request.direction)) {
          if (visited.has(neighbor)) continue
          visited.add(neighbor)
          const record = this.documents.get(neighbor)
          if (record !== undefined) candidates.push(record)
        }
      }
      frontier = rank(candidates).map(({ document }) => document.id)
      total += frontier.length
      for (const id of frontier.slice(0, limit - distances.size)) distances.set(id, distance)
    }
    return { distances, total }
  }

  private matches(request: KnowledgeSearch, policyMatches?: ReadonlySet<KnowledgeId>,
    candidates?: Iterable<IndexedKnowledge>, terms = new SearchTerms(request),
    selected?: ReadonlySet<KnowledgeId>): RankedDocuments {
    const field: unknown = request.field
    if (field !== undefined && field !== 'all' && field !== 'title' && field !== 'number') throw new Error('Unknown knowledge search field.')
    const titleOnly = field === 'title'
    if (candidates === undefined && field === 'number') candidates = this.recordsFor(policyMatches ?? [])
    else if (candidates === undefined && selected === undefined) {
      const ids = this.postings.candidates(terms.candidates, request.mode === 'any', this.documents.size, titleOnly ? undefined : policyMatches)
      if (ids !== undefined) candidates = this.recordsFor(ids)
    }
    const found: { record: IndexedKnowledge; score: number; stale: boolean }[] = []
    const qualityCounts = { readable: 0, review: 0, unavailable: 0 }
    for (const record of this.filtered(request, candidates, selected)) {
      const { document } = record
      const text = this.searchable.get(document.id)
      if (text === undefined) throw new Error(`Search fields are missing for knowledge document: ${document.id}`)
      const score = terms.score(text, !titleOnly && policyMatches?.has(document.id) === true)
      if (score === undefined) continue
      const needsReview = this.stale?.(document.id) ?? document.wikiNeedsReview === true
      const quality = knowledgeQuality(document, needsReview)
      qualityCounts[quality] += 1
      if (request.quality === undefined || request.quality === quality) found.push({ record, score, stale: needsReview })
    }
    const title = (left: typeof found[number], right: typeof found[number]): number =>
      searchTitles.compare(left.record.document.title, right.record.document.title)
    const status: Record<KnowledgeStatus, number> = { ready: 0, unparsed: 1, unsupported: 2, failed: 3 }
    const compare: Record<KnowledgeSort, (left: typeof found[number], right: typeof found[number]) => number> = {
      relevance: (left, right) => Number(left.stale) - Number(right.stale) || right.score - left.score,
      title_asc: title,
      title_desc: (left, right) => title(right, left),
      updated_desc: (left, right) => right.record.document.updatedAt.localeCompare(left.record.document.updatedAt),
      updated_asc: (left, right) => left.record.document.updatedAt.localeCompare(right.record.document.updatedAt),
      size_desc: (left, right) => right.record.document.bytes - left.record.document.bytes,
      size_asc: (left, right) => left.record.document.bytes - right.record.document.bytes,
      status: (left, right) => status[left.record.document.status] - status[right.record.document.status],
    }
    const records = found.sort((left, right) => compare[request.sort ?? 'relevance'](left, right)
      || title(left, right)
      || left.record.document.id.localeCompare(right.record.document.id, 'en')).map(({ record }) => record)
    return { records, qualityCounts }
  }

  private *recordsFor(ids: Iterable<KnowledgeId>): IterableIterator<IndexedKnowledge> {
    for (const id of ids) {
      const record = this.documents.get(id)
      if (record !== undefined) yield record
    }
  }

  private referenceIndex(): ReferenceIndex {
    if (this.references !== undefined) return this.references
    const paths = new Map<string, KnowledgeId[]>()
    const names = new Map<string, KnowledgeId[]>()
    const globalNames = new Map<string, KnowledgeId[]>()
    const add = (map: Map<string, KnowledgeId[]>, key: string, id: KnowledgeId): void => {
      const values = map.get(key)
      if (values === undefined) map.set(key, [id])
      else if (!values.includes(id)) values.push(id)
    }
    const keyOf = (collection: CollectionId, path: string): string => JSON.stringify([collection, normalized(path)])
    for (const { document } of this.documents.values()) {
      add(paths, keyOf(document.collectionId, document.relativePath), document.id)
      add(names, keyOf(document.collectionId, posix.basename(document.relativePath)), document.id)
      add(globalNames, normalized(posix.basename(document.relativePath)), document.id)
      if (document.extension === 'md') {
        const extension = posix.extname(document.relativePath)
        add(names, keyOf(document.collectionId, posix.basename(document.relativePath, extension)), document.id)
        add(names, keyOf(document.collectionId, document.title), document.id)
        add(globalNames, normalized(posix.basename(document.relativePath, extension)), document.id)
        add(globalNames, normalized(document.title), document.id)
      }
    }
    const edges = new Map<string, KnowledgeGraphEdge>()
    const unresolved = new Map<KnowledgeId, readonly string[]>()
    const issues = new Map<KnowledgeId, readonly KnowledgeReferenceIssue[]>()
    const addEdge = (source: KnowledgeId, target: KnowledgeId, kind: KnowledgeGraphEdge['kind']): void => {
      if (source === target) return
      const key = JSON.stringify([source, target])
      if (kind === 'source' || !edges.has(key)) edges.set(key, { source, target, kind })
    }
    for (const record of this.documents.values()) {
      const document = record.document
      const missing = new Set<string>()
      const diagnostics: KnowledgeReferenceIssue[] = []
      for (const target of record.sourceIds) {
        if (this.documents.has(target)) addEdge(document.id, target, 'source')
        else missing.add(target)
      }
      if (record.legacySources !== undefined) {
        const evidence = this.legacyReferenceIndex().evidence(record)
        for (const target of evidence.sourceIds) addEdge(document.id, target, 'source')
        for (const issue of evidence.issues) { missing.add(issue.target); diagnostics.push(issue) }
      }
      let parsed = this.parsedReferences.get(record)
      if (parsed === undefined) {
        parsed = knowledgeReferences(record.content, record.legacySources === undefined)
        this.parsedReferences.set(record, parsed)
      }
      for (const reference of parsed) {
        const raw = reference.target
        if (reference.invalid) { missing.add(raw); diagnostics.push({ target: raw, reason: 'invalid', line: reference.line }); continue }
        if (!localReference(raw)) continue
        const target = decodedTarget(raw)
        if (target === undefined) { missing.add(raw); diagnostics.push({ target: raw, reason: /^[a-z]:|^file:/iu.test(raw) ? 'outside' : 'invalid', line: reference.line }); continue }
        const id = target as KnowledgeId
        const start = reference.edit?.start
        const isWikiLink = start !== undefined && /^!?\[\[/u.test(record.content.slice(start, start + 3))
        const byId = this.documents.get(id)?.document
        if (isWikiLink && (byId !== undefined || record.sourceIds.includes(id))) {
          if (byId !== undefined) addEdge(document.id, id, byId.kind === 'source' ? 'source' : 'link')
          else diagnostics.push({ target: raw, reason: 'missing', line: reference.line })
          continue
        }
        const rootRelative = posix.normalize(target.replace(/^\//u, ''))
        const candidates = target.startsWith('/') ? [rootRelative]
          : [posix.normalize(posix.join(posix.dirname(document.relativePath), target)), rootRelative]
        let resolved: KnowledgeId | undefined
        let ambiguous = false
        const logical = rootRelative.replace(/^(?:\.\.\/)+/u, '').split('/')
        const collection = this.collectionNames.get(normalized(logical[0] ?? ''))
        if (collection !== undefined && logical.length > 1) {
          const cross = paths.get(keyOf(collection, logical.slice(1).join('/')))
          if (cross?.length === 1) resolved = cross[0]
          else if ((cross?.length ?? 0) > 1) ambiguous = true
        }
        for (const candidate of candidates) {
          if (candidate.startsWith('../')) continue
          const exact = paths.get(keyOf(document.collectionId, candidate))
            ?? paths.get(keyOf(document.collectionId, `${candidate}.md`))
          if (exact?.length === 1 && resolved === undefined) { resolved = exact[0]; break }
          if ((exact?.length ?? 0) > 1) ambiguous = true
        }
        if (resolved === undefined && !target.includes('/')) {
          const named = names.get(keyOf(document.collectionId, target))
          if (named?.length === 1) resolved = named[0]
          else if ((named?.length ?? 0) > 1) ambiguous = true
          else if (named === undefined) {
            const global = globalNames.get(normalized(target))
            if (global?.length === 1) resolved = global[0]
            else if ((global?.length ?? 0) > 1) ambiguous = true
          }
        }
        if (resolved !== undefined) addEdge(document.id, resolved, this.documents.get(resolved)?.document.kind === 'source' ? 'source' : 'link')
        else {
          missing.add(raw)
          const reason = ambiguous ? 'ambiguous' : rootRelative.startsWith('../') && collection === undefined ? 'outside' : 'missing'
          diagnostics.push({ target: raw, reason, line: reference.line,
            ...(reference.edit === undefined ? {} : { edit: reference.edit }) })
        }
      }
      if (missing.size > 0) unresolved.set(document.id, [...missing])
      if (diagnostics.length > 0) issues.set(document.id, diagnostics)
    }
    const outgoing = new Map<KnowledgeId, Map<KnowledgeId, KnowledgeGraphEdge>>()
    const incoming = new Map<KnowledgeId, Map<KnowledgeId, KnowledgeGraphEdge>>()
    const addNeighbor = (adjacency: typeof outgoing, id: KnowledgeId, neighbor: KnowledgeId, edge: KnowledgeGraphEdge): void => {
      const current = adjacency.get(id)
      if (current === undefined) adjacency.set(id, new Map([[neighbor, edge]]))
      else current.set(neighbor, edge)
    }
    for (const edge of edges.values()) {
      addNeighbor(outgoing, edge.source, edge.target, edge)
      addNeighbor(incoming, edge.target, edge.source, edge)
    }
    this.references = { outgoing, incoming, unresolved, issues }
    return this.references
  }
}
