# Meridian cards and knowledge

English | [中文](meridian.zh.md)

The Meridian subsystem provides card runs and a shared fiscal knowledge library. Cards become ordinary Sessions whose outcomes are checked against output contracts; knowledge documents support retrieval, classification, references, and agent Wiki work. The [Meridian group README](../../packages/meridian/README.md) maps the packages; this page defines their shared records and service API.

## Cards and runs

A card is a `card.json` in a folder that also holds the skill's `SKILL.md`: an id (the folder name, also the skill name), a title, form fields (`text`, `textarea`, `select`, `dir`, `file`, `files`), a prompt template with `{{key}}` placeholders, and an optional `outputContract` JSON Schema. `CardDef` is the full definition; `CardSummary` is the list row without the template. Both are client-safe JSON declared in [`packages/meridian/meridian-cards/src/types.ts`](../../packages/meridian/meridian-cards/src/types.ts).

A run is one submission of a card. `RunCardRequest` carries the card id, the typed field values, and inline base64 uploads; `RunCardValue` returns the run id and the Session id that executes it. The Session's working directory is `<runsRoot>/<runId>/` with the uploads under `inputs/` and the model's deliverables under `output/`; its first user message starts with the `/<card-id>` skill gesture, continues with the interpolated template, and ends with the contract tail when the card has one.

## Run records

`RunRecord` is the durable sidecar row of one run in the `meridian_runs` storage domain, keyed by run id: card id and title, Session id, working directory, `status`, the contract snapshot, the number of corrective `attempts`, and timestamps. `RunStatus` is `running`, `succeeded`, `failed`, `cancelled`, `interrupted`, or `incomplete-output`. `RunPatch` names the fields a settlement may change: `status`, `attempts`, `endedAt`, and `error`. The store emits `meridian/run-changed` after every durable write; a `running` record whose Session has no live Agent at activation becomes `interrupted`.

## Output contract

At `agent/turn-stopping` the contract plugin reads `output/result.json`, validates it against the record's contract with the hand-written JSON Schema subset in [`packages/meridian/meridian-output-contract/src/validate.ts`](../../packages/meridian/meridian-output-contract/src/validate.ts), and either marks the run `succeeded` or steers one corrective user message (`source.kind: 'plugin'`, `plugin: 'meridian-output-contract'`) into the same turn. A second failure settles `incomplete-output`; turn aborts settle `cancelled`; turn and Agent errors settle `failed`.

## Knowledge records

A collection identifies a configured server directory or shared managed storage. `KnowledgeDocument` identifies one original or Wiki page and records its extraction status, classification, and source-relative location. A document id is an opaque lookup key, not a filesystem path; clients cannot add server roots through a request. The records are declared in [`meridian-knowledge/src/types.ts`](../../packages/meridian/meridian-knowledge/src/types.ts).

`KnowledgeRead` returns the admitted text, resolved outgoing and incoming references, and unresolved reference names when present. `KnowledgeGraph` contains links resolved from Wiki references and explicit source citations; its `truncated` flag reports an omitted part of the requested view. Neither structure infers that referenced policies agree or remain effective.

`KnowledgeTrash` lists removed documents and collections, including `purging` identities whose partial permanent deletion blocks restoration. `KnowledgePurgeTarget` selects a removed document or collection; `KnowledgePurgePreview` returns exact local file paths, a document count, the required name and an opaque `KnowledgePurgeToken`. `KnowledgePurgeRequest` confirms that token, the exact name and irreversible local-file deletion acknowledgement. File or selection changes invalidate confirmation. The [knowledge package](../../packages/meridian/meridian-knowledge/README.md) defines deletion scope and restart behavior.

`KnowledgeWikiWrite` records explicit source document ids beside managed Wiki content. `KnowledgeWikiRun` selects documents for an ordinary Agent Session and returns that Session's id. Automatic upload organization uses internal Sessions and publishes a cited managed Wiki through the same knowledge store and index. The [knowledge package](../../packages/meridian/meridian-knowledge/README.md) owns storage and extraction limits, and the [user guide](../user/guide/knowledge.md) owns the browser workflow.

`KnowledgeHealthScope` selects a collection scope, a finding filter and a page offset. `KnowledgeHealthReport` returns scope-wide counts, the filtered page and the revision used by `KnowledgeHealthRepair`. A document-backed finding includes the document id and title where available.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxmeridiancards--meridiancardservice"></a>

### `ctx.meridianCards` — `MeridianCardService`

Card catalog plus the run launcher exposed as the `meridianCards` Remote.

```ts cordis-catalog
/**
 * List every discoverable card.
 * @returns card rows in root precedence order.
 */
@Remote('list') list(): CardSummary[]

/**
 * Read one full card definition.
 * @param cardId - the card id.
 * @returns the card.
 * @throws {RemoteError} `gateway/bad-request` when no root supplies the id.
 */
@Remote('get') get(cardId: string): CardDef

/**
 * Snapshot every recorded run.
 * @returns run records, newest first.
 */
@Remote('listRuns') listRuns(): RunRecord[]

/**
 * Start one card run: validate the form, create the run directory and
 * Workspace, create the Session, record the run, and enqueue the first user message.
 * @param request - card id, field values, and inline uploads.
 * @param signal - creation-only cancellation; the Session outlives the call.
 * @returns the run id and the Session id that executes it.
 * @throws {RemoteError} `gateway/bad-request` for an unknown card, an unknown template key, a missing
 * required field, or a `file` field with several uploads; nothing is created in that case.
 */
@Remote('run') async run(request: RunCardRequest, signal: AbortSignal): Promise<RunCardValue>
```

Source: [`packages/meridian/meridian-cards/src/index.ts`](../../packages/meridian/meridian-cards/src/index.ts)

<a id="ctxmeridianknowledge--meridianknowledge"></a>

### `ctx.meridianKnowledge` — `MeridianKnowledge`

Shared knowledge service with serialized metadata changes and confirmed permanent file deletion.

```ts cordis-catalog
/**
 * Read current collection counts and the bounds needed by upload controls.
 * @returns a catalog shared by all authenticated users.
 */
@Remote catalog(): KnowledgeCatalog

/**
 * Rescan trusted directories and durable records, replacing the visible index only on success.
 * @returns fresh shared collection counts.
 */
@Remote refresh(): Promise<KnowledgeCatalog>

/**
 * Inspect current files and local references, or page a retained scan for the supplied revision.
 * @param request - optional live collection, observed revision, findings filter and offset.
 * @returns full-scope counts, a filtered page and the revision required to approve repairs.
 */
@Remote healthCheck(request: KnowledgeHealthScope): Promise<KnowledgeHealthReport>

/**
 * Apply explicitly selected repairs from a current health report. Previous Wiki revisions and quarantined bytes are retained.
 * @param request - scope, observed revision and selected repairable findings.
 * @returns committed cleanup counts, any quarantine path, and independent directory and report refresh outcomes.
 */
@Remote repairHealth(request: KnowledgeHealthRepair): Promise<KnowledgeHealthRepairResult>

/**
 * Create a shared, initially empty collection without mounting a server filesystem directory.
 * Names must be nonempty, unique after normalization, and at most 100 characters.
 * @param request - display name for the new collection.
 * @returns stable identity and trimmed name after the registry is durable.
 */
@Remote createCollection(request: KnowledgeCollectionCreate): Promise<KnowledgeCollectionDefinition>

/**
 * Remove selected documents from shared searches, reads, downloads and graphs, retaining original files.
 * The complete selection is validated and saved atomically; refresh and restart preserve the removal.
 * @param ids - nonempty selection of existing document identities.
 * @returns completion after the selection is durably moved to the recycle bin.
 */
@Remote deleteDocuments(ids: readonly KnowledgeId[]): Promise<void>

/**
 * Remove a shared collection and all its documents without deleting source files or managed originals.
 * The exclusion is durable, including for configured source roots; the last collection may be removed.
 * @param id - existing collection identity to remove.
 * @returns completion after the collection is durably moved to the recycle bin.
 */
@Remote deleteCollection(id: CollectionId): Promise<void>

/**
 * List retained metadata for explicitly removed entries.
 * @returns removed labels and names, with incomplete permanent deletions marked as non-restorable.
 */
@Remote trash(): KnowledgeTrash

/**
 * Preview exact local originals, Wiki revisions and organization files selected from the recycle bin.
 * Source directories and unindexed files are retained; referenced documents are never selected implicitly.
 * @param target - removed document or collection identity, never an arbitrary server path.
 * @returns file paths and a current token requiring exact-name and irreversible-deletion acknowledgement.
 */
@Remote previewPurge(target: KnowledgePurgeTarget): Promise<KnowledgePurgePreview>

/**
 * Permanently unlink the current preview's files after revalidating its selection and file versions.
 * Partial failures remain in the recycle bin for an explicitly confirmed retry and cannot be restored.
 * @param request - current preview token, exact name and irreversible local-file deletion acknowledgement.
 * @returns completion after file deletion and durable exclusion from restoration, refresh and restart.
 */
@Remote purgeTrash(request: KnowledgePurgeRequest): Promise<void>

/**
 * Restore selected documents after their parent collections are active.
 * @param ids - nonempty selection of document identities in the recycle bin.
 * @returns completion after restoration is saved and the source index is refreshed.
 */
@Remote restoreDocuments(ids: readonly KnowledgeId[]): Promise<void>

/**
 * Restore a removed collection and documents not independently moved to the recycle bin.
 * @param id - collection identity in the recycle bin.
 * @returns completion after restoration is saved and the source index is refreshed.
 */
@Remote restoreCollection(id: CollectionId): Promise<void>

/**
 * Search titles and filenames, or include categories, tags, policy numbers and admitted full text.
 * @param request - query, filters, result order, and bounded pagination.
 * @returns matching document metadata and total count.
 */
@Remote search(request: KnowledgeSearch): KnowledgeSearchResult

/**
 * Search within the selection captured by a live question.
 * @param request - filters and pagination.
 * @param sessionId - tool caller, absent for shared catalog queries.
 * @returns selected documents and coverage for only those documents.
 */
searchForAgent(request: KnowledgeSearch, sessionId: SessionId | undefined): KnowledgeSearchResult

/**
 * Open a visible collection's purpose, approved rules, index sections and extraction coverage.
 * @param id - visible collection identity.
 * @returns the library entry; changed instruction files lose their approved status.
 */
@Remote async openCollection(id: CollectionId): Promise<KnowledgeCollectionGuide>

/**
 * Save a library instruction draft without changing the approved revision.
 * @param request - complete draft and expected current revision.
 * @returns the immutable new draft.
 */
@Remote saveCollectionRuleDraft(request: KnowledgeRuleDraftWrite): Promise<KnowledgeRuleDraft>

/**
 * Complete a saved organization revision under approved instructions and deterministic validation.
 * @param request - live document identity and expected revision.
 * @returns organized content; invalid evidence and stale sources reject completion.
 */
@Remote completeCuration(request: { id: KnowledgeId; revision: string }): Promise<KnowledgeCuration>

/**
 * Activate exactly the draft version and hash reviewed by the user.
 * @param request - visible library, current revision and previewed hash.
 * @returns settings with the approved instructions; stale approvals reject.
 */
@Remote approveCollectionRules(request: { id: CollectionId; revision: string; sha256: string }): Promise<KnowledgeCollectionSettings>

/**
 * Read the generated library index; directory links identify live knowledge documents.
 * @param request - library identity and bounded character pagination.
 * @returns directory Markdown, content hash and explicit continuation.
 */
@Remote readCollectionIndex(request: { id: CollectionId offset?: number limit?: number revision?: string }): Promise<KnowledgeCollectionIndex>

/**
 * Read compact topic cards or one topic's document cards from a single published library revision.
 * @param request - library, optional topic, and revision-pinned item pagination.
 * @returns the requested page of topic or document cards.
 */
@Remote collectionTopics(request: { id: CollectionId topicId?: string offset?: number limit?: number revision?: string }): KnowledgeCollectionTopics

/**
 * Inspect the source paths declared by imported Wiki pages without modifying their files.
 * @param request - visible library and bounded pagination.
 * @returns resolved originals, uncertain matches and the next page offset.
 */
@Remote legacySourcePreview(request: KnowledgeLegacySourcePreviewRequest): KnowledgeLegacySourcePreview

/**
 * Read the latest inspection state for a visible library.
 * @param request - the library to inspect.
 * @returns durable inspection counts together with current scan progress.
 */
@Remote librarianStatus(request: { collectionId: CollectionId }): KnowledgeLibrarianStatus

/**
 * Rescan mounted sources and reconcile one visible library against its last inspection.
 * @param request - library to inspect.
 * @returns committed inspection counts and the number of Wiki pages requiring review.
 */
@Remote runLibrarian(request: { collectionId: CollectionId }): Promise<KnowledgeLibrarianStatus>

/**
 * Prepare a starter draft for an existing library without replacing an existing draft or approval.
 * @param id - visible library identity.
 * @returns the current or newly initialized draft.
 */
@Remote prepareCollectionRules(id: CollectionId): Promise<KnowledgeRuleDraft>

/**
 * Open a restricted Agent chat that may propose a new rule draft but cannot approve it.
 * @param id - library whose name, purpose, draft and documents may inform the proposal.
 * @param signal - request cancellation until the chat has been created.
 * @returns the normal task chat identity.
 */
@Remote generateCollectionRules(id: CollectionId, signal: AbortSignal): Promise<KnowledgeWikiRunResult>

/**
 * Save explicit purpose, template, controlled tags and exact root-level instruction approvals.
 * @param request - complete manager-confirmed collection settings.
 * @returns durable settings; uploaded files cannot become instruction candidates.
 */
@Remote saveCollectionSettings(request: KnowledgeCollectionSettings): Promise<KnowledgeCollectionSettings>

/**
 * Search live indexed text with literal terms or bounded RE2 expressions and source positions.
 * @param request - expression, filters, context and continuation.
 * @param signal - caller cancellation.
 * @returns a bounded match page and extraction coverage, excluding recycle-bin entries.
 */
@Remote grep(request: KnowledgeGrep, signal: AbortSignal): Promise<KnowledgeGrepResult>

/**
 * Search original lines within the selection captured by a live question.
 * @param request - line filters and pagination.
 * @param signal - caller cancellation.
 * @param sessionId - tool caller, absent for shared catalog queries.
 * @returns matching lines and coverage within the selection.
 */
grepForAgent(request: KnowledgeGrep, signal: AbortSignal, sessionId: SessionId | undefined): Promise<KnowledgeGrepResult>

/**
 * Read section locations without returning the complete body of a large index page.
 * @param request - live document identity and section pagination.
 * @returns heading lines and character offsets for subsequent located reads.
 */
@Remote outline(request: { id: KnowledgeId; offset?: number; limit?: number }): KnowledgeOutline

/**
 * Read business organization state separately from extraction status.
 * @param id - live document identity.
 * @returns current draft, validation blockers, decimal results and duplicate suggestions.
 */
@Remote curation(id: KnowledgeId): KnowledgeCuration

/**
 * Read organization work for uploaded originals and explicitly submitted documents without activating Agents.
 * @param request - collection, keyword, batch, tab, state and bounded pagination.
 * @returns counts before the state filter, sorted rows and continuation.
 */
@Remote organizationTasks(request: KnowledgeOrganizationQuery): KnowledgeOrganizationPage

/**
 * Start or retry a dedicated Agent for organization and an indexed Wiki for original sources.
 * @param id - live document selected explicitly by the user.
 * @returns durable queue progress; originals remain searchable independently of review.
 */
@Remote organize(id: KnowledgeId): Promise<KnowledgeIngestion>

/**
 * Save a structured draft and immutable audit revision without rewriting imported originals.
 * @param request - fields, located source evidence, decimal checks and expected revision.
 * @returns committed draft and validation results.
 */
@Remote saveCuration(request: KnowledgeCurationDraft): Promise<KnowledgeCuration>

/**
 * Submit a valid current draft for explicit review.
 * @param request - live document and expected draft revision.
 * @returns durable pending-review state; incomplete or inconsistent drafts reject submission.
 */
@Remote submitCuration(request: { id: KnowledgeId; revision: string }): Promise<KnowledgeCuration>

/**
 * Record an explicit source/applicability review without overriding failed validation.
 * @param request - expected pending revision, decision, acknowledgements and review note.
 * @returns reviewed state or a returned draft.
 */
@Remote reviewCuration(request: KnowledgeCurationReview): Promise<KnowledgeCuration>

/**
 * Read immutable organization audit revisions, newest first.
 * @param request - live document and optional older-revision continuation.
 * @returns retained revisions and the next older revision identity.
 */
@Remote curationHistory(request: { id: KnowledgeId; revision?: string; limit?: number }): Promise<{ records: readonly KnowledgeCurationRecord[] nextRevision: string | null }>

/**
 * Read extracted text and resolved Wiki references without calling a model.
 * @param id - indexed document identity.
 * @returns text, current policy metadata when available, outgoing references, and backlinks.
 */
@Remote read(id: KnowledgeId): Promise<KnowledgeRead>

/**
 * Read knowledge for an Agent, limiting link results to the question's registered source scope.
 * @param id - indexed document identity, already permitted by the Agent's tool policy.
 * @param sessionId - live Session identity when the call belongs to an Agent.
 * @returns the source body and in-scope reference metadata.
 */
async readForAgent(id: KnowledgeId, sessionId: SessionId | undefined): Promise<KnowledgeRead>

/**
 * Project actual document references with a count of nodes omitted by the limit.
 * @param request - scope, relations, focus depth and node limit.
 * @returns a graph whose nodes open the corresponding indexed documents.
 */
@Remote graph(request: KnowledgeGraphQuery): KnowledgeGraph

/**
 * Create a durable upload group without starting a model or ordinary chat.
 * @param request - visible library, selected file count and child-agent preference.
 * @returns the group identity used by uploads and progress reads.
 */
@Remote createUploadBatch(request: { collectionId: CollectionId; totalFiles: number; parallel: boolean }): Promise<KnowledgeBatch>

/**
 * Finish file admission while queued organization continues on the server.
 * @param id - visible upload group.
 * @returns the sealed group; partial uploads remain explicit in its counts.
 */
@Remote finishUploadBatch(id: KnowledgeBatchId): Promise<KnowledgeBatch>

/**
 * List bounded batch progress without reading model logs or promoting task Sessions.
 * @param request - optional library filter and batch-offset pagination.
 * @returns current counts and bounded failure previews; originals remain independent.
 */
@Remote batches(request: { collectionId?: CollectionId; offset?: number }): { items: readonly KnowledgeBatchProgress[] nextOffset: number | null }

/**
 * Retry only unfinished supported documents from a visible batch.
 * @param id - retained upload group.
 * @returns the number queued or already active; completed results remain unchanged.
 */
@Remote retryBatch(id: KnowledgeBatchId): Promise<number>

/**
 * Preserve one original upload, extract available text, and queue organization for supported sources.
 * @param request - collection, leaf filename, and canonical base64 bytes.
 * @returns added metadata with any queue admission error, or the existing document for a byte-identical duplicate.
 */
@Remote upload(request: KnowledgeUpload): Promise<KnowledgeUploadResult>

/**
 * Extract a bounded original without rewriting it or making a model request.
 * @param id - indexed original or Wiki identity.
 * @returns updated metadata; unsupported, scanned, and invalid files retain their original bytes.
 */
@Remote parse(id: KnowledgeId): Promise<KnowledgeDocument>

/**
 * Save shared category/tag overrides without changing an imported source.
 * @param request - document identity and complete classification.
 * @returns durable updated metadata.
 */
@Remote classify(request: KnowledgeClassification): Promise<KnowledgeDocument>

/**
 * Create or update an owned Wiki page with nonempty citations to indexed documents.
 * Imported Wiki pages are immutable; an update must name an owned Wiki in the same collection.
 * @param request - Markdown body, title, classification, and source identities.
 * @returns metadata after the new source version and record are durable.
 */
@Remote writeWiki(request: KnowledgeWikiWrite): Promise<KnowledgeDocument>

/**
 * Start an ordinary logged chat that reads selected sources and creates cited Wiki pages through tools.
 * @param request - selected source identities and optional user directions.
 * @param signal - caller cancellation before the chat has accepted its first message.
 * @returns the normal session identity used by the UI to open the chat.
 */
@Remote runWiki(request: KnowledgeWikiRun, signal: AbortSignal): Promise<KnowledgeWikiRunResult>

/**
 * Run a scoped Agent and commit a topic revision after validating its evidence and live source versions.
 * @param request - library, category and exact original sources to use.
 * @param signal - caller cancellation through completion of the evidence draft.
 * @returns the published managed topic and its logged Agent session.
 */
@Remote runTopicWiki(request: KnowledgeTopicWikiRequest, signal: AbortSignal): Promise<KnowledgeTopicWikiResult>

/**
 * Start a logged Agent question with read-only knowledge tools scoped to the requested sources.
 * @param request - nonempty question and optional library or selected live documents.
 * @param signal - caller cancellation before the chat has accepted its first message.
 * @returns the normal chat identity that owns the answer and tool evidence.
 */
@Remote askKnowledge(request: KnowledgeAsk, signal: AbortSignal): Promise<{ sessionId: SessionId }>

/**
 * Read bounded task-log excerpts for a live library document without opening a chat.
 * @param request - document identity and event-offset pagination; arbitrary Session ids are not accepted.
 * @param signal - cancellation for the persisted log read.
 * @returns progress and read-only excerpts, including explicit text truncation and continuation.
 */
@Remote async ingestionLog(request: { id: KnowledgeId; offset?: number; limit?: number }, signal: AbortSignal): Promise<KnowledgeIngestionLog>

/**
 * Resolve an original selected by identity for authenticated downloads and extraction.
 * @param id - existing indexed document identity.
 * @returns a confined regular file and its display name; arbitrary paths are never accepted.
 */
async sourceFile(id: KnowledgeId): Promise<{ path: string; name: string; bytes: number }>
```

Types: [SessionId](core.md)

Source: [`packages/meridian/meridian-knowledge/src/index.ts`](../../packages/meridian/meridian-knowledge/src/index.ts)

<a id="ctxmeridianruns--meridianrunstore"></a>

### `ctx.meridianRuns` — `MeridianRunStore`

Durable run records keyed by run id, opened over the routed storage backend.

```ts cordis-catalog
/**
 * Read one run record.
 * @param runId - run identity.
 * @returns the record, or `undefined` when unknown.
 */
get(runId: string): RunRecord | undefined

/**
 * Read the run that executes in one Session.
 * @param sessionId - Session identity.
 * @returns the record, or `undefined` when the Session is not a card run.
 */
bySession(sessionId: SessionId): RunRecord | undefined

/**
 * Snapshot every run, newest first.
 * @returns the records ordered by `createdAt` descending.
 */
list(): RunRecord[]

/**
 * Insert or replace one run record durably.
 * @param record - the full record.
 */
async put(record: RunRecord): Promise<void>

/**
 * Change the mutable fields of one run durably.
 * @param runId - run identity.
 * @param patch - fields to overwrite; `undefined` values are ignored.
 * @returns the updated record.
 * @throws when the run is unknown.
 */
async update(runId: string, patch: RunPatch): Promise<RunRecord>

/**
 * Remove one run record durably.
 * @param runId - run identity.
 * @returns whether a record existed.
 */
async delete(runId: string): Promise<boolean>
```

Types: [SessionId](core.md)

Source: [`packages/meridian/meridian-cards/src/run-store.ts`](../../packages/meridian/meridian-cards/src/run-store.ts)

<a id="meridian-events"></a>

### `meridian/*` events

<a id="meridianrun-changed--emit"></a>

#### `meridian/run-changed` — emit

One run record was created or changed.

```ts cordis-catalog
/**
 * One run record was created or changed.
 * @mode emit
 * @param record - the new durable record.
 */
'meridian/run-changed'(record: RunRecord): void
```

Source: [`packages/meridian/meridian-cards/src/run-store.ts`](../../packages/meridian/meridian-cards/src/run-store.ts)
<!-- END GENERATED cordis-surface -->
