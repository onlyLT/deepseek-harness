/** Knowledge reads and mutation feedback, with obsolete responses discarded after selection changes or disposal. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-meridian-knowledge/remote'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  CollectionId, KnowledgeCatalog, KnowledgeCursor, KnowledgeClassification, KnowledgeCollectionCreate,
  KnowledgeGraph, KnowledgeGraphQuery, KnowledgeId, KnowledgeRead,
  KnowledgePassage, KnowledgeSearch, KnowledgeSearchResult, KnowledgeTrash, KnowledgeUpload, KnowledgeWikiRun,
  KnowledgeCollectionGuide, KnowledgeCollectionSettings, KnowledgeCuration, KnowledgeCurationDraft, KnowledgeCurationReview,
  KnowledgeIngestion,
  KnowledgeRuleDraft, KnowledgeRuleDraftWrite, KnowledgeCollectionIndex,
  KnowledgeIngestionLog,
  KnowledgeBatch, KnowledgeBatchId, KnowledgeBatchProgress, KnowledgeUploadResult, KnowledgeOrganizationQuery, KnowledgeOrganizationPage,
  KnowledgePurgeTarget, KnowledgePurgePreview, KnowledgePurgeRequest,
  KnowledgeAsk,
  KnowledgeHealthScope, KnowledgeHealthRepair, KnowledgeHealthRepairResult, KnowledgeHealthReport,
  KnowledgeCollectionTopics, KnowledgeLegacySourcePreview, KnowledgeLegacySourcePreviewRequest, KnowledgeLibrarianStatus,
  KnowledgeTopicWikiRequest, KnowledgeTopicWikiResult,
} from '@deepseek-ai/dsh-meridian-knowledge/types'

/** Number of documents presented on one list page. */
export const PAGE_SIZE = 40

const emptyResult: KnowledgeSearchResult = { items: [], total: 0 }

function isSameGraphSearch(left: KnowledgeSearch, right: KnowledgeSearch): boolean {
  return left.query === right.query && left.collectionId === right.collectionId && left.kind === right.kind
    && left.quality === right.quality
    && left.category === right.category && left.extension === right.extension && left.field === right.field && left.mode === right.mode
}

function isSameSearch(left: KnowledgeSearch, right: KnowledgeSearch): boolean {
  return isSameGraphSearch(left, right) && left.sort === right.sort && left.cursor === right.cursor && left.maxBytes === right.maxBytes
    && (left.offset ?? 0) === (right.offset ?? 0) && left.passageLimit === right.passageLimit
}

/** Coordinates within the complete extracted text; a health finding may identify a single line. */
export type KnowledgeDetailLocation = Pick<KnowledgePassage, 'line'> & Partial<KnowledgePassage> & {
  readonly additionalMatches?: readonly KnowledgePassage[]
  readonly sourceUpdatedAt?: string
}

/** Relationship traversal controls shared by the canvas and its Host query. */
export type KnowledgeGraphOptions = Pick<KnowledgeGraphQuery, 'depth' | 'relation' | 'direction' | 'connectedOnly'>

/** Knowledge page views that can issue collection queries. */
export type KnowledgeView = 'list' | 'graph' | 'organization' | 'librarian'

/** Host snapshots and the page's in-flight operation state. */
export interface KnowledgeState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly catalog: KnowledgeCatalog | null
  readonly request: KnowledgeSearch
  readonly result: KnowledgeSearchResult
  readonly searching: boolean
  readonly searchFailure: string | null
  readonly selectedId: KnowledgeId | null
  readonly location: KnowledgeDetailLocation | null
  readonly detail: KnowledgeRead | null
  readonly reading: boolean
  readonly graph: KnowledgeGraph | null
  readonly graphLoading: boolean
  readonly graphFocus: KnowledgeId | null
  readonly graphOptions: KnowledgeGraphOptions
  readonly graphFailure: string | null
  readonly busy: boolean
  readonly failure: string | null
  readonly trash: KnowledgeTrash | null
  readonly trashLoading: boolean
  readonly previousPages: readonly KnowledgeSearch[]
  readonly previousDocuments: readonly { id: KnowledgeId; title: string; location: KnowledgeDetailLocation | null }[]
}

/** Plain callbacks and one private observable bound to the page by Slots. */
export interface KnowledgeFace {
  readonly hooks: { readonly knowledge: SnapshotStore<KnowledgeState> }
  readonly ensure: () => void
  readonly refresh: () => void
  readonly search: (request: KnowledgeSearch) => void
  readonly select: (id: KnowledgeId, location?: KnowledgeDetailLocation) => void
  readonly closeDetail: () => void
  readonly setView: (view: KnowledgeView | null, focus?: KnowledgeId) => void
  readonly setGraphFocus: (focus: KnowledgeId | null) => void
  readonly setGraphOptions: (options: KnowledgeGraphOptions) => void
  readonly retryGraph: () => void
  readonly createCollection: (request: KnowledgeCollectionCreate) => Promise<CollectionId | null>
  readonly deleteDocuments: (ids: readonly KnowledgeId[]) => Promise<boolean>
  readonly deleteCollection: (id: CollectionId) => Promise<boolean>
  readonly loadTrash: () => void
  readonly restoreDocuments: (ids: readonly KnowledgeId[]) => Promise<boolean>
  readonly restoreCollection: (id: CollectionId) => Promise<boolean>
  readonly previewPurge: (target: KnowledgePurgeTarget) => Promise<KnowledgePurgePreview>
  readonly purgeTrash: (request: KnowledgePurgeRequest) => Promise<boolean>
  readonly scanHealth: (request: KnowledgeHealthScope) => Promise<KnowledgeHealthReport>
  readonly repairHealth: (request: KnowledgeHealthRepair) => Promise<KnowledgeHealthRepairResult>
  readonly librarianStatus: (request: { collectionId: CollectionId }) => Promise<KnowledgeLibrarianStatus>
  readonly runLibrarian: (request: { collectionId: CollectionId }) => Promise<KnowledgeLibrarianStatus>
  readonly legacySourcePreview: (request: KnowledgeLegacySourcePreviewRequest) => Promise<KnowledgeLegacySourcePreview>
  readonly collectionTopics: (request: {
    id: CollectionId
    topicId?: string
    offset?: number
    limit?: number
    revision?: string
  }) => Promise<KnowledgeCollectionTopics>
  readonly runTopicWiki: (request: KnowledgeTopicWikiRequest, signal: AbortSignal) => Promise<KnowledgeTopicWikiResult>
  readonly uploadDocument: (request: KnowledgeUpload) => Promise<KnowledgeUploadResult | null>
  readonly parse: (id: KnowledgeId) => void
  readonly classify: (request: KnowledgeClassification) => Promise<boolean>
  readonly buildWiki: (request: KnowledgeWikiRun) => Promise<boolean>
  readonly askKnowledge: (request: KnowledgeAsk) => Promise<void>
  readonly openCollection: (id: CollectionId) => Promise<KnowledgeCollectionGuide>
  readonly saveCollectionSettings: (request: KnowledgeCollectionSettings) => Promise<KnowledgeCollectionSettings>
  readonly saveCollectionRuleDraft: (request: KnowledgeRuleDraftWrite) => Promise<KnowledgeRuleDraft>
  readonly prepareCollectionRules: (id: CollectionId) => Promise<KnowledgeRuleDraft>
  readonly approveCollectionRules: (request: { id: CollectionId; revision: string; sha256: string }) => Promise<KnowledgeCollectionSettings>
  readonly generateCollectionRules: (id: CollectionId) => Promise<NonNullable<KnowledgeIngestion['sessionId']>>
  readonly readCollectionIndex: (id: CollectionId, offset?: number) => Promise<KnowledgeCollectionIndex>
  readonly loadCuration: (id: KnowledgeId) => Promise<KnowledgeCuration>
  readonly saveCuration: (request: KnowledgeCurationDraft) => Promise<KnowledgeCuration>
  readonly submitCuration: (id: KnowledgeId, revision: string) => Promise<KnowledgeCuration>
  readonly completeCuration: (id: KnowledgeId, revision: string) => Promise<KnowledgeCuration>
  readonly reviewCuration: (request: KnowledgeCurationReview) => Promise<KnowledgeCuration>
  readonly curationHistory: (id: KnowledgeId, revision?: string) => Promise<{
    records: readonly { revision: string; state: string; note: string; updatedAt: string }[]
    nextRevision: string | null
  }>
  readonly searchSources: (query: string, collectionId?: CollectionId, cursor?: KnowledgeCursor) => Promise<KnowledgeSearchResult>
  readonly readSource: (id: KnowledgeId) => Promise<KnowledgeRead>
  readonly organize: (id: KnowledgeId) => Promise<void>
  readonly readTaskLog: (id: KnowledgeId, offset?: number) => Promise<KnowledgeIngestionLog>
  readonly createUploadBatch: (request: { collectionId: CollectionId; totalFiles: number; parallel: boolean }) => Promise<KnowledgeBatch>
  readonly finishUploadBatch: (id: KnowledgeBatchId) => Promise<void>
  readonly listBatches: (request: { collectionId?: CollectionId; offset?: number }) => Promise<{
    items: readonly KnowledgeBatchProgress[]
    nextOffset: number | null
  }>
  readonly organizationTasks: (request: KnowledgeOrganizationQuery) => Promise<KnowledgeOrganizationPage>
  readonly retryBatch: (id: KnowledgeBatchId) => Promise<number>
  readonly openTask: (id: NonNullable<KnowledgeIngestion['sessionId']>) => void
}

type Answer<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }

function valueOf<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(answer.error.message)
  return answer.value
}

/** Owns each response until a newer request or plugin disposal invalidates it. */
export class KnowledgeController {
  private readonly store = createSnapshotStore<KnowledgeState>({
    status: 'idle', catalog: null, request: { query: '', offset: 0, limit: PAGE_SIZE },
    result: emptyResult, searching: false, searchFailure: null, selectedId: null, location: null, detail: null,
    reading: false,
    graph: null, graphLoading: false, graphFocus: null, graphOptions: {}, graphFailure: null,
    busy: false, failure: null, trash: null, trashLoading: false, previousPages: [], previousDocuments: [],
  })
  private disposed = false
  private progressTimer: ReturnType<typeof setTimeout> | undefined
  private catalogGeneration = 0
  private searchGeneration = 0
  private readGeneration = 0
  private graphRevision = 0
  private graphLoadedKey: string | null = null
  private graphPendingKey: string | null = null
  private readonly graphInFlight = new Set<string>()
  private view: KnowledgeView | null = null
  private listStale = false
  private trashGeneration = 0

  /** @param ctx - plugin context carrying the knowledge Remote and session navigation. */
  constructor(private readonly ctx: Context) {}

  /** Prevent every pending response from publishing after plugin disposal. */
  dispose(): void { this.disposed = true; clearTimeout(this.progressTimer); this.graphInFlight.clear() }

  /**
   * Build the callbacks and observable consumed by the Slots renderer.
   * @returns the page's Remote actions and stable snapshot source.
   */
  face(): KnowledgeFace {
    return {
      hooks: { knowledge: this.store },
      ensure: () => { if (this.store.getSnapshot().status === 'idle') this.refresh() },
      refresh: () => { void this.refreshSources() },
      search: (request) => { void this.search(request) },
      select: (id, location) => { void this.read(id, location ?? null) },
      closeDetail: () => { this.clearDetail() },
      setView: (view, focus) => { this.setView(view, focus) },
      setGraphFocus: (graphFocus) => {
        this.patch({ graphFocus })
        void this.loadGraph()
      },
      setGraphOptions: (graphOptions) => {
        this.patch({ graphOptions })
        void this.loadGraph()
      },
      retryGraph: () => { void this.loadGraph() },
      createCollection: async (request) => {
        let created: CollectionId | null = null
        const success = await this.mutate(async () => {
          const collection = valueOf(await this.ctx.remote.meridianKnowledge.createCollection(request))
          created = collection.id
          this.resetScope({ query: '', collectionId: collection.id, offset: 0, limit: PAGE_SIZE })
        })
        return success ? created : null
      },
      deleteDocuments: ids => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.deleteDocuments(ids))
        const state = this.store.getSnapshot()
        if (state.selectedId !== null && ids.includes(state.selectedId)) this.clearDetail()
        if (state.graphFocus !== null && ids.includes(state.graphFocus)) this.patch({ graphFocus: null })
        const { cursor: _cursor, ...request } = state.request
        this.searchGeneration += 1
        clearTimeout(this.progressTimer)
        this.progressTimer = undefined
        this.patch({ request: { ...request, offset: 0 }, result: emptyResult,
          searching: this.view !== 'graph' && this.view !== 'librarian', previousPages: [] })
      }),
      deleteCollection: id => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.deleteCollection(id))
        const { cursor: _cursor, ...request } = this.store.getSnapshot().request
        this.resetScope(request.collectionId === id ? { query: '', offset: 0, limit: PAGE_SIZE } : { ...request, offset: 0 })
      }),
      loadTrash: () => { void this.loadTrash() },
      previewPurge: async target => valueOf(await this.ctx.remote.meridianKnowledge.previewPurge(target)),
      purgeTrash: request => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.purgeTrash(request))
        await this.loadTrash()
      }),
      scanHealth: async request => valueOf(await this.ctx.remote.meridianKnowledge.healthCheck(request)),
      librarianStatus: async request => valueOf(await this.ctx.remote.meridianKnowledge.librarianStatus(request)),
      runLibrarian: request => this.writeOrganization(async () => valueOf(await this.ctx.remote.meridianKnowledge.runLibrarian(request))),
      legacySourcePreview: async request => valueOf(await this.ctx.remote.meridianKnowledge.legacySourcePreview(request)),
      collectionTopics: async request => valueOf(await this.ctx.remote.meridianKnowledge.collectionTopics(request)),
      runTopicWiki: (request, signal) => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.runTopicWiki(request, signal))),
      repairHealth: request => this.writeOrganization(async () => {
        const receipt = valueOf(await this.ctx.remote.meridianKnowledge.repairHealth(request))
        const { selectedId } = this.store.getSnapshot()
        if (selectedId !== null) await this.read(selectedId)
        return receipt
      }),
      restoreDocuments: ids => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.restoreDocuments(ids))
        await this.loadTrash()
      }),
      restoreCollection: id => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.restoreCollection(id))
        await this.loadTrash()
      }),
      uploadDocument: async (request) => {
        let result: KnowledgeUploadResult | null = null
        const ok = await this.mutate(async () => {
          result = valueOf(await this.ctx.remote.meridianKnowledge.upload(request))
        }, request.batchId === undefined)
        const failure = this.store.getSnapshot().failure
        if (!ok && request.batchId !== undefined && failure !== null) throw new Error(failure)
        return ok ? result : null
      },
      parse: (id) => { void this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.parse(id))
        if (this.store.getSnapshot().selectedId === id) await this.read(id)
      }) },
      classify: request => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.classify(request))
        if (this.store.getSnapshot().selectedId === request.id) await this.read(request.id)
      }),
      buildWiki: request => this.mutate(async () => {
        const run = valueOf(await this.ctx.remote.meridianKnowledge.runWiki(request))
        if (this.canPublish()) this.ctx.uiWorkspace.openSession(run.sessionId)
      }),
      askKnowledge: async (request) => {
        if (this.disposed) return
        const run = valueOf(await this.ctx.remote.meridianKnowledge.askKnowledge(request))
        if (this.canPublish()) this.ctx.uiWorkspace.openSession(run.sessionId)
      },
      openCollection: async id => valueOf(await this.ctx.remote.meridianKnowledge.openCollection(id)),
      saveCollectionSettings: request => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.saveCollectionSettings(request))),
      saveCollectionRuleDraft: request => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.saveCollectionRuleDraft(request))),
      prepareCollectionRules: id => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.prepareCollectionRules(id))),
      approveCollectionRules: request => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.approveCollectionRules(request))),
      generateCollectionRules: async id => valueOf(await this.ctx.remote.meridianKnowledge.generateCollectionRules(id)).sessionId,
      readCollectionIndex: async (id, offset) => valueOf(await this.ctx.remote.meridianKnowledge.readCollectionIndex({
        id, ...(offset === undefined ? {} : { offset }),
      })),
      loadCuration: async id => valueOf(await this.ctx.remote.meridianKnowledge.curation(id)),
      saveCuration: request => this.writeOrganization(async () => valueOf(await this.ctx.remote.meridianKnowledge.saveCuration(request))),
      submitCuration: (id, revision) => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.submitCuration({ id, revision }))),
      completeCuration: (id, revision) => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.completeCuration({ id, revision }))),
      reviewCuration: request => this.writeOrganization(async () =>
        valueOf(await this.ctx.remote.meridianKnowledge.reviewCuration(request))),
      curationHistory: async (id, revision) => valueOf(await this.ctx.remote.meridianKnowledge.curationHistory({
        id, limit: 10, ...(revision === undefined ? {} : { revision }),
      })),
      searchSources: async (query, collectionId, cursor) => valueOf(await this.ctx.remote.meridianKnowledge.search({
        query, limit: 20, mode: 'any', status: 'ready', kind: 'source',
        ...(cursor === undefined ? {} : { cursor }), ...(collectionId === undefined ? {} : { collectionId }),
      })),
      readSource: async id => valueOf(await this.ctx.remote.meridianKnowledge.read(id)),
      organize: id => this.writeOrganization(async () => { valueOf(await this.ctx.remote.meridianKnowledge.organize(id)) }),
      readTaskLog: async (id, offset) => valueOf(await this.ctx.remote.meridianKnowledge.ingestionLog({
        id, ...(offset === undefined ? {} : { offset }),
      })),
      createUploadBatch: async request => valueOf(await this.ctx.remote.meridianKnowledge.createUploadBatch(request)),
      finishUploadBatch: async (id) => {
        valueOf(await this.ctx.remote.meridianKnowledge.finishUploadBatch(id))
        this.refresh()
      },
      listBatches: async request => valueOf(await this.ctx.remote.meridianKnowledge.batches(request)),
      organizationTasks: async request => valueOf(await this.ctx.remote.meridianKnowledge.organizationTasks(request)),
      retryBatch: id => this.writeOrganization(async () => valueOf(await this.ctx.remote.meridianKnowledge.retryBatch(id))),
      openTask: (id) =>{  this.ctx.uiWorkspace.openSession(id) },
    }
  }

  /** Refresh a page that has already been opened after connection recovery. */
  refreshIfLoaded(): void { if (this.store.getSnapshot().status !== 'idle') this.refresh() }

  private clearDetail(): void {
    this.readGeneration += 1
    this.patch({ selectedId: null, location: null, detail: null, reading: false, previousDocuments: [] })
  }

  private async loadTrash(): Promise<void> {
    if (this.disposed) return
    const generation = ++this.trashGeneration
    this.patch({ trashLoading: true, failure: null })
    try {
      const trash = valueOf(await this.ctx.remote.meridianKnowledge.trash())
      if (generation === this.trashGeneration) this.patch({ trash })
    } catch (error) { if (generation === this.trashGeneration) this.fail(error) }
    finally { if (generation === this.trashGeneration) this.patch({ trashLoading: false }) }
  }

  private async refreshSources(): Promise<void> {
    if (this.disposed || this.store.getSnapshot().busy) return
    const generation = ++this.catalogGeneration
    this.patch({ busy: true, failure: null })
    try {
      const catalog = valueOf(await this.ctx.remote.meridianKnowledge.refresh())
      if (!this.canPublish() || generation !== this.catalogGeneration) return
      this.acceptCatalog(catalog)
      this.reloadResults()
      const { selectedId } = this.store.getSnapshot()
      if (selectedId !== null) void this.read(selectedId)
    } catch (error) { this.fail(error) }
    finally { this.patch({ busy: false }) }
  }

  private refresh(): void {
    if (this.disposed) return
    void this.catalog()
  }

  private async catalog(): Promise<void> {
    if (this.disposed) return
    const generation = ++this.catalogGeneration
    this.patch({ status: this.store.getSnapshot().catalog === null ? 'loading' : 'ready' })
    try {
      const catalog = valueOf(await this.ctx.remote.meridianKnowledge.catalog())
      if (!this.canPublish() || generation !== this.catalogGeneration) return
      this.acceptCatalog(catalog)
      this.reloadResults()
    } catch (error) {
      if (generation === this.catalogGeneration) { this.patch({ status: 'error' }); this.fail(error) }
    }
  }

  private async search(request: KnowledgeSearch, polling = false): Promise<void> {
    if (this.disposed) return
    const generation = ++this.searchGeneration
    clearTimeout(this.progressTimer)
    this.progressTimer = undefined
    const { offset, ...query } = request
    const normalized: KnowledgeSearch = { ...query, limit: PAGE_SIZE, ...(query.cursor === undefined ? { offset: offset ?? 0 } : {}) }
    const current = this.store.getSnapshot()
    const searchChanged = !isSameSearch(normalized, current.request)
    const collectionChanged = normalized.collectionId !== current.request.collectionId
    const focusChanged = collectionChanged || normalized.query !== current.request.query || normalized.quality !== current.request.quality
    if (collectionChanged) this.clearDetail()
    if (this.view === 'graph' || this.view === 'librarian') {
      this.listStale ||= searchChanged
      this.patch({
        request: normalized, searching: false,
        ...(searchChanged ? { result: emptyResult, searchFailure: null, previousPages: [] } : {}),
        ...(focusChanged ? { graphFocus: null } : {}),
        ...(collectionChanged ? { graph: null } : {}),
      })
      if (this.view === 'graph') void this.loadGraph()
      return
    }
    this.listStale = false
    const previous = current.previousPages.at(-1)
    let previousPages = current.previousPages
    if (normalized.offset === 0) previousPages = []
    else if (searchChanged && previous !== undefined && isSameSearch(previous, normalized)) previousPages = previousPages.slice(0, -1)
    else if (searchChanged && isSameGraphSearch(normalized, current.request) && normalized.sort === current.request.sort) {
      previousPages = [...previousPages, current.request]
    }
    this.patch({
      request: normalized, searching: !polling, searchFailure: null, previousPages,
      ...(searchChanged ? { result: emptyResult } : {}),
      ...(focusChanged ? { graphFocus: null } : {}),
      ...(collectionChanged ? { graph: null, graphFailure: null } : {}),
    })
    try {
      const result = valueOf(await this.ctx.remote.meridianKnowledge.search(normalized))
      if (this.canPublish() && generation === this.searchGeneration) {
        this.patch({ result, searching: false })
        const pollMs = this.store.getSnapshot().catalog?.ingestionPollMs
        if (pollMs !== undefined && result.items.some(item => item.ingestion?.phase === 'queued' || item.ingestion?.phase === 'running')) {
          this.progressTimer = setTimeout(() => {
            if (generation !== this.searchGeneration) return
            const { request: pendingRequest, selectedId: selected } = this.store.getSnapshot()
            void this.search(pendingRequest, true)
            if (selected !== null) void this.read(selected)
          }, pollMs)
        }
      }
    } catch (error) {
      if (generation === this.searchGeneration) {
        this.patch({ result: emptyResult, searching: false, searchFailure: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  private resetScope(request: KnowledgeSearch, catalog?: KnowledgeCatalog): void {
    this.searchGeneration += 1
    clearTimeout(this.progressTimer)
    this.progressTimer = undefined
    this.clearDetail()
    this.graphPendingKey = null
    this.listStale = true
    this.patch({ request, result: emptyResult, searching: this.view !== 'graph' && this.view !== 'librarian', searchFailure: null, previousPages: [],
      graph: null, graphLoading: false, graphFocus: null, graphFailure: null,
      ...(catalog === undefined ? {} : { catalog, status: 'ready' }) })
  }

  private acceptCatalog(catalog: KnowledgeCatalog): void {
    const request = this.store.getSnapshot().request
    if (request.collectionId !== undefined && !catalog.collections.some(collection => collection.id === request.collectionId)) {
      const { collectionId: _removed, cursor: _cursor, ...next } = request
      this.resetScope({ ...next, offset: 0 }, catalog)
      return
    }
    this.patch({ catalog, status: 'ready' })
  }

  private reloadResults(): void {
    this.graphRevision += 1
    if (this.view === 'graph' || this.view === 'librarian') {
      this.listStale = true
      if (this.view === 'graph') void this.loadGraph()
    } else void this.search(this.store.getSnapshot().request)
  }

  private setView(view: KnowledgeView | null, focus?: KnowledgeId): void {
    if (this.disposed) return
    const previous = this.view
    this.view = view
    if ((view === 'graph' || view === 'librarian') && previous !== 'graph' && previous !== 'librarian') {
      const { searching } = this.store.getSnapshot()
      this.listStale ||= searching || this.progressTimer !== undefined
      this.searchGeneration += 1
      clearTimeout(this.progressTimer)
      this.progressTimer = undefined
      this.patch({ searching: false })
    }
    if (view === 'graph') {
      if (focus !== undefined) this.patch({ graphFocus: focus })
      void this.loadGraph()
      return
    }
    if (previous === 'graph') {
      this.graphPendingKey = null
      this.patch({ graphLoading: false })
    }
    if (view === 'list' && this.listStale) void this.search(this.store.getSnapshot().request)
  }

  private async read(id: KnowledgeId, location?: KnowledgeDetailLocation | null): Promise<void> {
    if (this.disposed) return
    const generation = ++this.readGeneration
    const current = this.store.getSnapshot()
    const previous = location === undefined && current.selectedId === id ? current.detail : null
    const target = location === undefined && current.selectedId === id ? current.location : location ?? null
    let previousDocuments = current.previousDocuments
    if (current.detail && current.selectedId !== id && location !== undefined) {
      const { document } = current.detail
      const prior = previousDocuments.findIndex(entry => entry.id === id)
      previousDocuments = prior === -1
        ? [...previousDocuments, { id: document.id, title: document.title, location: current.location }]
        : previousDocuments.slice(0, prior)
    }
    this.patch({ selectedId: id, location: target, detail: previous, reading: previous === null, failure: null })
    try {
      const detail = valueOf(await this.ctx.remote.meridianKnowledge.read(id))
      if (generation === this.readGeneration) {
        const changed = previous !== null && previous.content !== detail.content
        this.patch({ detail, previousDocuments, location: changed ? null : target, reading: false })
      }
    } catch (error) {
      if (generation === this.readGeneration) { this.patch({ reading: false }); this.fail(error) }
    }
  }

  private async loadGraph(): Promise<void> {
    if (this.disposed || this.view !== 'graph') return
    const { graph, request, graphFocus, graphOptions, graphLoading, graphFailure } = this.store.getSnapshot()
    const { collectionId, query, kind, category, extension, field, mode, quality } = request
    const { depth, relation, direction, connectedOnly } = graphOptions
    const queryGraph: KnowledgeGraphQuery = {
      ...(collectionId === undefined ? {} : { collectionId }),
      ...(kind === undefined ? {} : { kind }),
      ...(category === undefined ? {} : { category }),
      ...(extension === undefined ? {} : { extension }),
      ...(quality === undefined ? {} : { quality }),
      ...(relation === undefined ? {} : { relation }),
      ...(graphFocus === null ? {
        query, ...(field === undefined ? {} : { field }), ...(mode === undefined ? {} : { mode }),
        ...(connectedOnly === true ? { connectedOnly } : {}),
      } : {
        focus: graphFocus,
        ...(depth === 2 ? { depth } : {}),
        ...(direction === undefined ? {} : { direction }),
      }),
    }
    const key = JSON.stringify([this.graphRevision, queryGraph])
    if (key === this.graphPendingKey) return
    if (key === this.graphLoadedKey && graph !== null) {
      this.graphPendingKey = null
      if (graphLoading || graphFailure !== null) this.patch({ graphLoading: false, graphFailure: null })
      return
    }
    this.graphPendingKey = key
    this.patch({ graphLoading: true, graphFailure: null })
    if (this.graphInFlight.has(key)) return
    this.graphInFlight.add(key)
    try {
      const result = valueOf(await this.ctx.remote.meridianKnowledge.graph(queryGraph))
      if (!this.canPublish() || this.graphPendingKey !== key) return
      this.graphLoadedKey = key
      this.patch({ graph: result, graphLoading: false })
    } catch (error) {
      if (this.graphPendingKey === key) {
        this.patch({ graphLoading: false, graphFailure: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (this.graphPendingKey === key) this.graphPendingKey = null
      this.graphInFlight.delete(key)
    }
  }

  private async mutate(operation: () => Promise<void>, refresh = true): Promise<boolean> {
    if (this.disposed || this.store.getSnapshot().busy) return false
    this.patch({ busy: true, failure: null })
    try {
      await operation()
      if (refresh) this.refresh()
      return true
    } catch (error) { this.fail(error); return false }
    finally { this.patch({ busy: false }) }
  }

  private async writeOrganization<T>(operation: () => Promise<T>): Promise<T> {
    if (this.disposed || this.store.getSnapshot().busy) throw new Error('Another knowledge operation is active, or the panel was closed.')
    this.patch({ busy: true, failure: null })
    try {
      const value = await operation()
      this.refresh()
      return value
    } catch (error) { this.fail(error); throw error }
    finally { this.patch({ busy: false }) }
  }

  private fail(error: unknown): void { this.patch({ failure: error instanceof Error ? error.message : String(error) }) }

  private canPublish(): boolean { return !this.disposed }

  private patch(next: Partial<KnowledgeState>): void {
    if (this.canPublish()) this.store.set({ ...this.store.getSnapshot(), ...next })
  }
}
