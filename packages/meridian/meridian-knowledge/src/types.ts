/** Client-safe records for the shared fiscal knowledge library. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Stable identity of one indexed document. */
export type KnowledgeId = Branded<'KnowledgeId'>
/** One server-owned upload and organization batch. */
export type KnowledgeBatchId = Branded<'KnowledgeBatchId'>
/** Stable identity of a configured or user-created shared collection. */
export type CollectionId = Branded<'KnowledgeCollectionId'>
/** Opaque continuation pinned to one query and one index generation. */
export type KnowledgeCursor = Branded<'KnowledgeCursor'>
/** One server-issued permanent-deletion preview. */
export type KnowledgePurgeToken = Branded<'KnowledgePurgeToken'>
/** Opaque identity for a finding in one knowledge health report. */
export type KnowledgeHealthFindingId = Branded<'KnowledgeHealthFindingId'>
/** Opaque version of the findings and files behind a knowledge health report. */
export type KnowledgeHealthRevision = Branded<'KnowledgeHealthRevision'>
/** Explicit keyword matching semantics. */
export type KnowledgeQueryMode = 'all' | 'any' | 'phrase'
/** Global result order applied before pagination; ties use title and document identity. */
export type KnowledgeSort = 'relevance' | 'title_asc' | 'title_desc' | 'updated_desc' | 'updated_asc' | 'size_desc' | 'size_asc' | 'status'
/** Business template selected for one collection. */
export type KnowledgeProfile = 'general' | 'policy' | 'project' | 'standard' | 'duties'
/** Business organization state, independent of text extraction. */
export type KnowledgeCurationState = 'awaiting_parse' | 'unavailable' | 'unorganized' | 'imported' | 'draft' | 'pending_review' | 'reviewed' | 'organized'
/** Durable progress for one document's dedicated organization Agent. */
export interface KnowledgeIngestion {
  /** A recognition pass still needs verification against the visual original. */
  readonly visual?: true
  readonly id: KnowledgeId
  readonly phase: 'queued' | 'running' | 'completed' | 'failed' | 'interrupted' | 'blocked'
  readonly sessionId?: SessionId
  readonly batchId?: KnowledgeBatchId
  readonly error?: string
  readonly updatedAt: string
}

/** Durable upload grouping; expected file count also exposes unfinished uploads. */
export interface KnowledgeBatch {
  readonly id: KnowledgeBatchId
  readonly collectionId: CollectionId
  readonly totalFiles: number
  readonly parallel: boolean
  readonly documentIds: readonly KnowledgeId[]
  readonly duplicates: readonly { name: string; id: KnowledgeId }[]
  readonly sealed: boolean
  readonly createdAt: string
}

/** Batch progress derived from live documents and durable task outcomes. */
export interface KnowledgeBatchProgress {
  readonly id: KnowledgeBatchId
  readonly collectionId: CollectionId
  readonly totalFiles: number
  readonly uploadedFiles: number
  readonly skippedFiles: number
  readonly parallel: boolean
  readonly sealed: boolean
  readonly createdAt: string
  readonly completed: number
  readonly running: number
  readonly queued: number
  readonly failed: number
  readonly pending: number
  readonly unfinishedUploads: number
  readonly failures: readonly { id: KnowledgeId; title: string; error: string }[]
  readonly failuresTruncated: boolean
}

/** Read-only excerpts of an internal organization run, outside the chat list. */
export interface KnowledgeIngestionLog {
  readonly ingestion: KnowledgeIngestion | null
  readonly entries: readonly {
    readonly sequence: number
    readonly time: number
    readonly kind: 'message' | 'tool' | 'result' | 'completed' | 'error'
    readonly name?: string
    readonly text: string
    readonly truncated: boolean
  }[]
  readonly nextOffset: number | null
}
/** Original files and editable or imported Wiki pages. */
export type KnowledgeKind = 'source' | 'wiki'
/** Text availability; originals remain available when extraction fails. */
export type KnowledgeStatus = 'ready' | 'unparsed' | 'unsupported' | 'failed'
/** Text availability and recorded warnings, independent of a policy's legal status. */
export type KnowledgeQuality = 'readable' | 'review' | 'unavailable'

/** Metadata returned by lists, searches, imports, and mutations. */
export interface KnowledgeDocument {
  readonly id: KnowledgeId
  readonly collectionId: CollectionId
  readonly title: string
  readonly name: string
  readonly relativePath: string
  readonly kind: KnowledgeKind
  readonly status: KnowledgeStatus
  readonly extension: string
  readonly category: string
  readonly tags: readonly string[]
  readonly bytes: number
  /** Server admission time of an uploaded original; absent on imports, generated Wiki pages and older records. */
  readonly uploadedAt?: string
  readonly updatedAt: string
  readonly readOnly: boolean
  readonly excerpt: string
  readonly error?: string
  readonly importedStatus?: string
  readonly ocr?: KnowledgeOcrSummary
  /** The most recent librarian inspection found evidence that needs review. */
  readonly wikiNeedsReview?: true
}

/** OCR text positions are UTF-16 offsets in the indexed content, coordinates are pixels of the rendered page. */
export interface KnowledgeOcrBlock {
  readonly start: number
  readonly end: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly tableRow?: number | undefined
  readonly tableColumn?: number | undefined
  readonly confidence?: number | undefined
  readonly suspect?: true | undefined
}

/** One visual page handled locally. Empty blocks with a failure require the original page. */
export interface KnowledgeOcrPage {
  readonly page: number
  readonly width: number
  readonly height: number
  readonly blocks: readonly KnowledgeOcrBlock[]
  readonly tableRows: number
  readonly issue?: 'empty' | 'failed' | 'limit' | 'uncertain' | undefined
}

/** Compact extraction state exposed with search hits and ingestion records. */
export type KnowledgeOcrSummary = {
  readonly engine: 'windows' | 'paddle' | 'rapid'
  readonly pages: number
  readonly reviewPages: number
  readonly unscored: boolean
  readonly vision: boolean
}

/** Upload outcome. A duplicate returns the existing document without changing or organizing it. */
export interface KnowledgeUploadResult extends KnowledgeDocument {
  readonly disposition: 'added' | 'duplicate'
  /** Diagnostic when an admitted original needs an explicit retry of automatic organization. */
  readonly organizationError?: string
}

/** Organization states used by the cross-library work list. */
export type KnowledgeOrganizationPhase = 'pending' | 'queued' | 'running' | 'organized' | 'failed' | 'unavailable' | 'draft' | 'imported'

/** Filters and pagination for uploaded originals and explicitly submitted organization work. */
export interface KnowledgeOrganizationQuery {
  readonly collectionId?: CollectionId
  readonly batchId?: KnowledgeBatchId
  readonly query?: string
  readonly phase?: KnowledgeOrganizationPhase
  /** Needed excludes completed work; omission includes both pending and completed organization tasks. */
  readonly tab?: 'needed' | 'completed'
  readonly offset?: number
  readonly limit?: number
}

/** Bounded task rows and task-only counts before the tab/phase filters and pagination. */
export interface KnowledgeOrganizationPage {
  readonly items: readonly {
    document: KnowledgeDocument
    phase: KnowledgeOrganizationPhase
    state: KnowledgeCurationState
    ingestion?: KnowledgeIngestion
  }[]
  readonly summary: Readonly<Record<KnowledgeOrganizationPhase, number>> & { readonly total: number }
  readonly total: number
  readonly nextOffset: number | null
}

/** One collection shared by all authenticated users of this server. */
export interface KnowledgeCollection {
  readonly id: CollectionId
  readonly name: string
  readonly documents: number
  readonly sources: number
  readonly wikiPages: number
  readonly ready: number
}

/** User-created collection metadata, persisted independently of its documents. */
export interface KnowledgeCollectionDefinition {
  readonly id: CollectionId
  readonly name: string
}

/** Name for a new server-owned collection; filesystem paths are not accepted. */
export interface KnowledgeCollectionCreate {
  readonly name: string
  readonly purpose?: string
}

/** Editable library instructions; revisions remain inactive until explicitly approved. */
export interface KnowledgeRuleDraft {
  readonly id: CollectionId
  readonly revision: string
  readonly previous: string | null
  readonly purpose: string
  readonly profile: KnowledgeProfile
  readonly tags: readonly string[]
  readonly content: string
  readonly sha256: string
  readonly updatedAt: string
}

/** Optimistic update of a library instruction draft, without approving it. */
export interface KnowledgeRuleDraftWrite {
  readonly id: CollectionId
  readonly revision?: string
  readonly purpose: string
  readonly profile: KnowledgeProfile
  readonly tags: readonly string[]
  readonly content: string
}

/** A bounded character window of the automatically maintained library directory. */
export interface KnowledgeCollectionIndex {
  readonly revision: string
  readonly path: string
  readonly content: string
  readonly offset: number
  readonly nextOffset: number | null
  readonly characters: number
}

/** Removed library entries; incomplete permanent deletions block restoration because bytes may be absent. */
export interface KnowledgeTrash {
  readonly documents: readonly KnowledgeDocument[]
  readonly collections: readonly KnowledgeCollectionDefinition[]
  readonly purging: readonly KnowledgePurgeTarget[]
}

/** A recycle-bin entry selected for permanent local-file deletion. */
export type KnowledgePurgeTarget = { readonly kind: 'document'; readonly id: KnowledgeId }
  | { readonly kind: 'collection'; readonly id: CollectionId }

/** Exact local files and name required before an irreversible deletion. */
export interface KnowledgePurgePreview {
  readonly token: KnowledgePurgeToken
  readonly target: KnowledgePurgeTarget
  readonly name: string
  readonly documents: number
  readonly files: readonly { readonly path: string; readonly bytes: number }[]
}

/** Confirmation of a current preview; arbitrary filesystem paths are never accepted. */
export interface KnowledgePurgeRequest {
  readonly token: KnowledgePurgeToken
  readonly confirmation: string
  readonly acknowledged: boolean
}

/** Server limits and current collection counts. */
export interface KnowledgeCatalog {
  readonly maxWikiSources?: number
  readonly collections: readonly KnowledgeCollection[]
  readonly uploadBytes: number
  readonly documentTextCharacters: number
  readonly categories: readonly string[]
  readonly extensions: readonly string[]
  readonly autoOrganizeUploads: boolean
  readonly ingestionPollMs: number
}

/** Search filters; an empty query lists the selected documents. */
export interface KnowledgeSearch {
  readonly status?: KnowledgeStatus
  readonly quality?: KnowledgeQuality
  /** Number of local passages requested per document. Defaults to one. */
  readonly passageLimit?: number
  readonly query: string
  readonly collectionId?: CollectionId
  readonly kind?: KnowledgeKind
  readonly category?: string
  readonly extension?: string
  readonly limit?: number
  readonly offset?: number
  readonly mode?: KnowledgeQueryMode
  /** Search all fields, only titles and filenames, or complete document numbers from current policy records. */
  readonly field?: 'all' | 'title' | 'number'
  /** Defaults to relevance, with title order when the query is empty. */
  readonly sort?: KnowledgeSort
  readonly cursor?: KnowledgeCursor
  readonly maxBytes?: number
}

/** Text position used by search, grep, outlines and source evidence. Lines are one-based. */
export interface KnowledgeLocation {
  readonly line: number
  readonly endLine: number
  readonly column: number
  readonly heading?: string
  readonly page?: number
  readonly excerpt: string
}

/** Values recorded during current policy organization, without an independent validity determination. */
export interface KnowledgePolicyMetadata {
  readonly documentNumber?: string
  readonly issuer?: string
  readonly issueDate?: string
  readonly validity?: string
}

/** One verbatim search excerpt. Highlight offsets are zero-based UTF-16 ranges within the excerpt. */
export interface KnowledgePassage extends KnowledgeLocation {
  readonly excerptColumn: number
  readonly highlights: readonly { readonly start: number; readonly end: number }[]
  /** Some query terms are outside this passage. */
  readonly partial?: true
  /** Only part of a long line fits in the excerpt. */
  readonly clipped?: true
}

/** A document matched by its body or by a named field when there is no local passage. */
export interface KnowledgeSearchHit extends KnowledgeDocument {
  readonly quality: KnowledgeQuality
  readonly match?: KnowledgePassage
  readonly additionalMatches?: readonly KnowledgePassage[]
  readonly matchedBy?: 'title' | 'policy' | 'metadata'
  readonly policy?: KnowledgePolicyMetadata
  readonly curationState?: KnowledgeCurationState
  readonly ingestion?: KnowledgeIngestion
}

/** Extraction coverage within the requested collection and metadata filters, before keyword matching. */
export interface KnowledgeCoverage {
  readonly documents: number
  readonly ready: number
  readonly warned: number
  readonly unparsed: number
  readonly unsupported: number
  readonly failed: number
}

/** A bounded page of full-text search matches. */
export interface KnowledgeSearchResult {
  readonly items: readonly KnowledgeSearchHit[]
  readonly total: number
  /** Counts after the query and all other filters, before quality selection and pagination. */
  readonly qualityCounts?: Readonly<Record<KnowledgeQuality, number>>
  readonly nextOffset?: number
  readonly nextCursor?: KnowledgeCursor | null
  readonly truncated?: boolean
  readonly coverage?: KnowledgeCoverage
  readonly outcome?: 'matches' | 'no_match' | 'incomplete'
}

/** Controlled text search over live indexed documents; removed documents are never candidates. */
export interface KnowledgeGrep extends Omit<KnowledgeSearch, 'query' | 'offset' | 'mode' | 'field' | 'sort' | 'quality' | 'passageLimit'> {
  readonly pattern: string
  readonly regex?: boolean
  readonly caseSensitive?: boolean
  readonly contextLines?: number
}

/** One matching line with its stable document identity and surrounding text. */
export interface KnowledgeGrepHit {
  readonly id: KnowledgeId
  readonly collectionId: CollectionId
  readonly title: string
  readonly relativePath: string
  readonly location: KnowledgeLocation
  readonly context: string
}

/** Bounded grep page; a continuation may be present even when this page contains no match. */
export interface KnowledgeGrepResult {
  readonly items: readonly KnowledgeGrepHit[]
  readonly nextCursor: KnowledgeCursor | null
  readonly truncated: boolean
  readonly coverage: KnowledgeCoverage
  readonly scannedLines: number
}

/** Heading position in a readable document. */
export interface KnowledgeSection {
  readonly heading: string
  readonly level: number
  readonly line: number
  readonly offset: number
}

/** Bounded table of contents for reading a large index by section. */
export interface KnowledgeOutline {
  readonly id: KnowledgeId
  readonly title: string
  readonly characters: number
  readonly lines: number
  readonly sections: readonly KnowledgeSection[]
  readonly nextOffset: number | null
}

/** Explicitly approved root-level instruction file, pinned to its exact bytes. */
export interface KnowledgeRuleApproval {
  readonly name: string
  readonly sha256: string
}

/** Administrator-confirmed collection purpose, template and instruction approvals. */
export interface KnowledgeCollectionSettings {
  readonly id: CollectionId
  readonly purpose: string
  readonly profile: KnowledgeProfile
  readonly rules: readonly KnowledgeRuleApproval[]
  readonly tags: readonly string[]
  readonly managedRule?: KnowledgeRuleDraft
}

/** Candidate or approved instruction text; changed files lose their trusted status. */
export interface KnowledgeRule {
  readonly name: string
  readonly sha256: string
  readonly status: 'unapproved' | 'approved' | 'changed'
  readonly content: string
}

/** Collection entry returned to users and logged to Agents through knowledge_open. */
export interface KnowledgeCollectionGuide {
  readonly collection: KnowledgeCollection
  readonly settings: KnowledgeCollectionSettings
  readonly rules: readonly KnowledgeRule[]
  readonly indexes: readonly { id: KnowledgeId; title: string; characters: number; sections: readonly KnowledgeSection[] }[]
  readonly ruleDraft?: KnowledgeRuleDraft
  readonly ruleHistory?: readonly { revision: string; updatedAt: string; approved: boolean }[]
  readonly navigation?: { revision: string; characters: number; path: string }
  readonly coverage: KnowledgeCoverage
  readonly fields: readonly { key: string; required: boolean; options?: readonly string[] }[]
  readonly capabilities: {
    readonly queryModes: readonly KnowledgeQueryMode[]
    readonly navigation: readonly ('grep' | 'outline' | 'read_lines')[]
    readonly textExtraction: boolean
    readonly pdfExtraction: boolean
    readonly officeToPdf: boolean
    readonly ocr: boolean
    readonly sourceWrites: boolean
    readonly review: 'automatic_validation'
  }
}

/** Located verbatim evidence for a draft field or calculation. */
export interface KnowledgeEvidence {
  readonly id: KnowledgeId
  readonly line: number
  readonly endLine: number
  readonly quote: string
}

/** Deterministic decimal check; a result checks arithmetic, not the authority of its operands. */
export interface KnowledgeCalculation {
  readonly label: string
  readonly operation: 'sum' | 'multiply'
  readonly operands: readonly string[]
  readonly expected: string
  readonly unit: string
}

/** Structured organization draft; imported originals and existing Markdown are never rewritten. */
export interface KnowledgeCurationDraft {
  readonly id: KnowledgeId
  readonly revision?: string
  readonly fields: readonly { key: string; value: string }[]
  readonly evidence: readonly KnowledgeEvidence[]
  readonly calculations: readonly KnowledgeCalculation[]
  readonly note: string
}

/** A validation issue that prevents approval, or a duplicate candidate requiring human comparison. */
export interface KnowledgeCurationIssue {
  readonly code: string
  readonly field: string
  readonly message: string
}

/** Versioned curation audit record, independent of document extraction state. */
export interface KnowledgeCurationRecord {
  readonly version: 1
  readonly id: KnowledgeId
  readonly revision: string
  readonly previous: string | null
  readonly profile: KnowledgeProfile
  readonly state: 'draft' | 'pending_review' | 'reviewed' | 'organized'
  readonly rulesVersion?: string
  readonly documentVersion: string
  readonly fields: readonly { key: string; value: string }[]
  readonly evidence: readonly KnowledgeEvidence[]
  readonly calculations: readonly KnowledgeCalculation[]
  readonly sourceVersions: readonly { id: KnowledgeId; version: string }[]
  readonly note: string
  readonly updatedAt: string
}

/** Current organization state with validation results and non-destructive duplicate suggestions. */
export interface KnowledgeCuration {
  readonly id: KnowledgeId
  readonly state: KnowledgeCurationState
  readonly record: KnowledgeCurationRecord | null
  readonly issues: readonly KnowledgeCurationIssue[]
  readonly calculations: readonly { label: string; actual: string; expected: string; unit: string; passed: boolean }[]
  readonly duplicateCandidates: readonly KnowledgeDocument[]
  readonly evidenceSources?: readonly KnowledgeDocument[]
  readonly prefill?: readonly { key: string; value: string }[]
  readonly importedStatus?: string
  readonly ingestion?: KnowledgeIngestion
}

/** Explicit shared-user review acknowledgement; stale revisions and failed validations reject approval. */
export interface KnowledgeCurationReview {
  readonly id: KnowledgeId
  readonly revision: string
  readonly approve: boolean
  readonly confirmSources: boolean
  readonly confirmApplicability: boolean
  readonly note: string
}

/** Text and resolved outgoing/incoming references for one document. */
export interface KnowledgeRead {
  readonly ocrPages?: readonly KnowledgeOcrPage[]
  readonly document: KnowledgeDocument
  readonly policy?: KnowledgePolicyMetadata
  readonly content: string
  readonly links: readonly KnowledgeDocument[]
  readonly backlinks: readonly KnowledgeDocument[]
  readonly unresolvedLinks?: readonly string[]
  readonly referenceIssues?: readonly { target: string; reason: 'missing' | 'outside' | 'ambiguous' | 'invalid'; line?: number }[]
  readonly ingestion?: KnowledgeIngestion
}

/** Select all findings, those eligible for cleanup, or those requiring manual review. */
export type KnowledgeHealthMode = 'all' | 'repairable' | 'review'

/** Scan a live collection or the complete shared library and page its filtered findings. */
export interface KnowledgeHealthScope {
  readonly collectionId?: CollectionId
  readonly mode?: KnowledgeHealthMode
  /** Reuse this observed scan when available. Omit to inspect the filesystem again. */
  readonly revision?: KnowledgeHealthRevision
  /** Zero-based offset within the filtered findings. */
  readonly offset?: number
}

/** One broken reference, unavailable document, or unclaimed managed file. */
export interface KnowledgeHealthFinding {
  readonly id: KnowledgeHealthFindingId
  readonly kind: 'broken_link' | 'missing_citation' | 'missing_file' | 'unreadable_document' | 'orphan_file'
  readonly collectionId?: CollectionId
  readonly documentId?: KnowledgeId
  /** Display title when a document record identifies the finding. */
  readonly title?: string
  readonly path: string
  readonly target?: string
  readonly line?: number
  readonly reason?: NonNullable<KnowledgeRead['referenceIssues']>[number]['reason']
  readonly status?: KnowledgeStatus
  readonly repairable: boolean
}

/** Full-scope counts and a bounded page of findings for the requested filter. */
export interface KnowledgeHealthReport {
  readonly collectionId?: CollectionId
  readonly revision: KnowledgeHealthRevision
  readonly collections: number
  readonly documents: number
  readonly totalFindings: number
  /** Number of findings eligible for cleanup across the full scanned scope. */
  readonly repairableFindings: number
  /** Number of findings matching the filter before pagination. */
  readonly filteredFindings: number
  readonly findings: readonly KnowledgeHealthFinding[]
  readonly nextOffset: number | null
}

/** Explicitly selected repairable findings from a current report for the same scope. */
export interface KnowledgeHealthRepair {
  readonly collectionId?: CollectionId
  readonly revision: KnowledgeHealthRevision
  readonly findingIds: readonly KnowledgeHealthFindingId[]
}

/** Committed changes and the independent outcomes of refreshing the directory and report. */
export interface KnowledgeHealthRepairResult {
  readonly cleanedLinks: number
  readonly quarantinedFiles: number
  readonly notCleaned: number
  /** Recovery directory relative to the server's knowledge data directory. */
  readonly quarantinePath?: string
  readonly indexUpdated: boolean
  /** Fresh first page, or null when the post-cleanup scan could not be returned. */
  readonly report: KnowledgeHealthReport | null
}

/** Scope for a bounded visualization of actual document references. */
export interface KnowledgeGraphQuery {
  readonly collectionId?: CollectionId
  readonly quality?: KnowledgeQuality
  readonly query?: string
  readonly kind?: KnowledgeKind
  readonly category?: string
  readonly extension?: string
  readonly limit?: number
  readonly focus?: KnowledgeId
  readonly mode?: KnowledgeQueryMode
  readonly field?: KnowledgeSearch['field']
  /** Maximum number of links followed from the focused document. Defaults to one. */
  readonly depth?: 1 | 2
  /** Restrict the result to one relation kind. */
  readonly relation?: KnowledgeGraphEdge['kind']
  /** Follow incoming or outgoing links from the focus. Omit to follow both. */
  readonly direction?: 'incoming' | 'outgoing'
  /** Exclude documents without a matching neighbor in the overview. */
  readonly connectedOnly?: boolean
}

/** Visual node retaining the document identity used by read(). */
export interface KnowledgeGraphNode {
  readonly id: KnowledgeId
  readonly title: string
  readonly collectionId: CollectionId
  readonly kind: KnowledgeKind
  readonly category: string
}

/** Resolved Wiki hyperlink or explicit source citation. */
export interface KnowledgeGraphEdge {
  readonly source: KnowledgeId
  readonly target: KnowledgeId
  readonly kind: 'link' | 'source'
}

/** Graph returned with an explicit indication that its node bound omitted documents. */
export interface KnowledgeGraph {
  readonly nodes: readonly KnowledgeGraphNode[]
  readonly edges: readonly KnowledgeGraphEdge[]
  readonly truncated: boolean
  /** Matching documents omitted by the node limit, when the result is truncated. */
  readonly omittedNodes?: number
}

/** Original upload; data is canonical base64 and name is a leaf filename. */
export interface KnowledgeUpload {
  /** Stable client file slot within this batch, retained across transport retries. */
  readonly batchItemId?: string
  readonly collectionId: CollectionId
  readonly name: string
  readonly data: string
  readonly batchId?: KnowledgeBatchId
}

/** Classification override kept in the shared library, without editing imported originals. */
export interface KnowledgeClassification {
  readonly id: KnowledgeId
  readonly category: string
  readonly tags: readonly string[]
}

/** Wiki create/update with explicit citations to existing indexed documents. */
export interface KnowledgeWikiWrite {
  readonly collectionId: CollectionId
  readonly title: string
  readonly content: string
  readonly sourceIds: readonly KnowledgeId[]
  readonly tags?: readonly string[]
  readonly category?: string
  readonly id?: KnowledgeId
}

/** User-selected documents sent to an ordinary, logged Agent session for Wiki construction. */
export interface KnowledgeWikiRun {
  readonly documentIds: readonly KnowledgeId[]
  readonly instruction?: string
}

/** A source-grounded question scoped to selected documents, a collection, or all collections. */
export interface KnowledgeAsk {
  readonly question: string
  readonly collectionId?: CollectionId
  readonly documentIds?: readonly KnowledgeId[]
}

/** The normal chat that owns the model work and its logged tool calls. */
export interface KnowledgeWikiRunResult {
  readonly sessionId: SessionId
}
export type { KnowledgeCollectionTopics } from './collection-resources.ts'
export type { KnowledgeLibrarianStatus } from './librarian.ts'
export type { KnowledgeLegacySourcePreview, KnowledgeLegacySourcePreviewRequest, KnowledgeLegacySourceReference,
  KnowledgeLegacySourceRow, KnowledgeLegacySourceStatus } from './legacy-sources.ts'

/** A topic and the original evidence selected for its revision. */
export interface KnowledgeTopicWikiRequest {
  readonly collectionId: CollectionId
  readonly category: string
  readonly documentIds: readonly KnowledgeId[]
  readonly instruction?: string
}

/** The committed topic revision and its Agent session. */
export interface KnowledgeTopicWikiResult {
  readonly document: KnowledgeDocument
  readonly sessionId: SessionId
}
