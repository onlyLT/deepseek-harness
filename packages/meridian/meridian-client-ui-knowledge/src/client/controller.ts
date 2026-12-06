/** Knowledge reads and mutation feedback, with obsolete responses discarded after selection changes or disposal. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-meridian-knowledge/remote'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  CollectionId, KnowledgeCatalog, KnowledgeClassification, KnowledgeCollectionCreate, KnowledgeGraph, KnowledgeId, KnowledgeRead,
  KnowledgeSearch, KnowledgeSearchResult, KnowledgeTrash, KnowledgeUpload, KnowledgeWikiRun,
  KnowledgeCollectionGuide, KnowledgeCollectionSettings, KnowledgeCuration, KnowledgeCurationDraft, KnowledgeCurationReview,
  KnowledgeIngestion,
  KnowledgeRuleDraft, KnowledgeRuleDraftWrite, KnowledgeCollectionIndex,
  KnowledgeIngestionLog,
  KnowledgeBatch, KnowledgeBatchId, KnowledgeBatchProgress, KnowledgeUploadResult, KnowledgeOrganizationQuery, KnowledgeOrganizationPage,
  KnowledgePurgeTarget, KnowledgePurgePreview, KnowledgePurgeRequest,
  KnowledgeHealthScope, KnowledgeHealthRepair, KnowledgeHealthReport,
} from '@deepseek-ai/dsh-meridian-knowledge/types'

/** Number of documents presented on one list page. */
export const PAGE_SIZE = 40

/** Host snapshots and the page's in-flight operation state. */
export interface KnowledgeState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly catalog: KnowledgeCatalog | null
  readonly request: KnowledgeSearch
  readonly result: KnowledgeSearchResult
  readonly searching: boolean
  readonly selectedId: KnowledgeId | null
  readonly detail: KnowledgeRead | null
  readonly reading: boolean
  readonly graph: KnowledgeGraph | null
  readonly graphLoading: boolean
  readonly graphFocus: KnowledgeId | null
  readonly busy: boolean
  readonly failure: string | null
  readonly trash: KnowledgeTrash | null
  readonly trashLoading: boolean
  readonly pageOffsets: readonly number[]
}

/** Plain callbacks and one private observable bound to the page by Slots. */
export interface KnowledgeFace {
  readonly hooks: { readonly knowledge: SnapshotStore<KnowledgeState> }
  readonly ensure: () => void
  readonly refresh: () => void
  readonly search: (request: KnowledgeSearch) => void
  readonly select: (id: KnowledgeId) => void
  readonly closeDetail: () => void
  readonly loadGraph: (focus?: KnowledgeId) => void
  readonly createCollection: (request: KnowledgeCollectionCreate) => Promise<CollectionId | null>
  readonly deleteDocuments: (ids: readonly KnowledgeId[]) => Promise<boolean>
  readonly deleteCollection: (id: CollectionId) => Promise<boolean>
  readonly loadTrash: () => void
  readonly restoreDocuments: (ids: readonly KnowledgeId[]) => Promise<boolean>
  readonly restoreCollection: (id: CollectionId) => Promise<boolean>
  readonly previewPurge: (target: KnowledgePurgeTarget) => Promise<KnowledgePurgePreview>
  readonly purgeTrash: (request: KnowledgePurgeRequest) => Promise<boolean>
  readonly scanHealth: (request: KnowledgeHealthScope) => Promise<KnowledgeHealthReport>
  readonly repairHealth: (request: KnowledgeHealthRepair) => Promise<KnowledgeHealthReport>
  readonly uploadDocument: (request: KnowledgeUpload) => Promise<KnowledgeUploadResult | null>
  readonly parse: (id: KnowledgeId) => void
  readonly classify: (request: KnowledgeClassification) => Promise<boolean>
  readonly buildWiki: (request: KnowledgeWikiRun) => Promise<boolean>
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
  readonly searchSources: (query: string) => Promise<KnowledgeSearchResult>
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
  readonly retryBatch: (id: KnowledgeBatchId) => Promise<void>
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
    result: { items: [], total: 0 }, searching: false, selectedId: null, detail: null,
    reading: false,
    graph: null, graphLoading: false, graphFocus: null, busy: false, failure: null, trash: null, trashLoading: false, pageOffsets: [],
  })
  private disposed = false
  private progressTimer: ReturnType<typeof setTimeout> | undefined
  private catalogGeneration = 0
  private searchGeneration = 0
  private readGeneration = 0
  private graphGeneration = 0
  private trashGeneration = 0

  /** @param ctx - plugin context carrying the knowledge Remote and session navigation. */
  constructor(private readonly ctx: Context) {}

  /** Prevent every pending response from publishing after plugin disposal. */
  dispose(): void { this.disposed = true; clearTimeout(this.progressTimer) }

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
      select: (id) => { void this.read(id) },
      closeDetail: () => { this.readGeneration += 1; this.patch({ selectedId: null, detail: null, reading: false }) },
      loadGraph: (focus) => { void this.loadGraph(focus) },
      createCollection: async (request) => {
        let created: CollectionId | null = null
        const success = await this.mutate(async () => {
          const collection = valueOf(await this.ctx.remote.meridianKnowledge.createCollection(request))
          created = collection.id
          this.readGeneration += 1
          this.graphGeneration += 1
          this.patch({ request: { query: '', collectionId: collection.id, offset: 0, limit: PAGE_SIZE },
            selectedId: null, detail: null, reading: false, graph: null, graphLoading: false, graphFocus: null })
        })
        return success ? created : null
      },
      deleteDocuments: ids => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.deleteDocuments(ids))
        const state = this.store.getSnapshot()
        if (state.selectedId !== null && ids.includes(state.selectedId)) this.clearDetail()
        if (state.graphFocus !== null && ids.includes(state.graphFocus)) this.patch({ graphFocus: null })
        this.patch({ request: { ...this.store.getSnapshot().request, offset: 0 } })
      }),
      deleteCollection: id => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.deleteCollection(id))
        if (this.store.getSnapshot().request.collectionId === id) this.patch({ request: { query: '', offset: 0, limit: PAGE_SIZE } })
        this.clearDetail()
        this.graphGeneration += 1
        this.patch({ graph: null, graphLoading: false, graphFocus: null })
      }),
      loadTrash: () => { void this.loadTrash() },
      previewPurge: async target => valueOf(await this.ctx.remote.meridianKnowledge.previewPurge(target)),
      purgeTrash: request => this.mutate(async () => {
        valueOf(await this.ctx.remote.meridianKnowledge.purgeTrash(request))
        await this.loadTrash()
      }),
      scanHealth: async request => valueOf(await this.ctx.remote.meridianKnowledge.healthCheck(request)),
      repairHealth: request => this.writeOrganization(async () => {
        const report = valueOf(await this.ctx.remote.meridianKnowledge.repairHealth(request))
        const { selectedId } = this.store.getSnapshot()
        if (selectedId !== null) await this.read(selectedId)
        return report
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
        const ok = await this.mutate(async () => { result = valueOf(await this.ctx.remote.meridianKnowledge.upload(request)) })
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
        if (!this.disposed) this.ctx.uiWorkspace.openSession(run.sessionId)
      }),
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
      searchSources: async query => valueOf(await this.ctx.remote.meridianKnowledge.search({ query, limit: 20, mode: 'any' })),
      readSource: async id => valueOf(await this.ctx.remote.meridianKnowledge.read(id)),
      organize: id => this.writeOrganization(async () => { valueOf(await this.ctx.remote.meridianKnowledge.organize(id)) }),
      readTaskLog: async (id, offset) => valueOf(await this.ctx.remote.meridianKnowledge.ingestionLog({
        id, ...(offset === undefined ? {} : { offset }),
      })),
      createUploadBatch: async request => valueOf(await this.ctx.remote.meridianKnowledge.createUploadBatch(request)),
      finishUploadBatch: async (id) => { valueOf(await this.ctx.remote.meridianKnowledge.finishUploadBatch(id)) },
      listBatches: async request => valueOf(await this.ctx.remote.meridianKnowledge.batches(request)),
      organizationTasks: async request => valueOf(await this.ctx.remote.meridianKnowledge.organizationTasks(request)),
      retryBatch: id => this.writeOrganization(async () => { valueOf(await this.ctx.remote.meridianKnowledge.retryBatch(id)) }),
      openTask: (id) =>{  this.ctx.uiWorkspace.openSession(id) },
    }
  }

  /** Refresh a page that has already been opened after connection recovery. */
  refreshIfLoaded(): void { if (this.store.getSnapshot().status !== 'idle') this.refresh() }

  private clearDetail(): void {
    this.readGeneration += 1
    this.patch({ selectedId: null, detail: null, reading: false })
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
      if (generation === this.catalogGeneration) this.acceptCatalog(catalog)
      void this.search(this.store.getSnapshot().request)
      const state = this.store.getSnapshot()
      if (state.graph !== null) void this.loadGraph(state.graphFocus ?? undefined)
      if (state.selectedId !== null) void this.read(state.selectedId)
    } catch (error) { this.fail(error) }
    finally { this.patch({ busy: false }) }
  }

  private refresh(): void {
    if (this.disposed) return
    void this.catalog()
    void this.search(this.store.getSnapshot().request)
    const state = this.store.getSnapshot()
    if (state.graph !== null) void this.loadGraph(state.graphFocus ?? undefined)
  }

  private async catalog(): Promise<void> {
    if (this.disposed) return
    const generation = ++this.catalogGeneration
    this.patch({ status: this.store.getSnapshot().catalog === null ? 'loading' : 'ready' })
    try {
      const catalog = valueOf(await this.ctx.remote.meridianKnowledge.catalog())
      if (generation === this.catalogGeneration && this.acceptCatalog(catalog)) {
        void this.search(this.store.getSnapshot().request)
        if (this.store.getSnapshot().graph !== null) void this.loadGraph()
      }
    } catch (error) {
      if (generation === this.catalogGeneration) { this.patch({ status: 'error' }); this.fail(error) }
    }
  }

  private async search(request: KnowledgeSearch): Promise<void> {
    if (this.disposed) return
    const generation = ++this.searchGeneration
    const normalized = { ...request, limit: PAGE_SIZE, offset: request.offset ?? 0 }
    const current = this.store.getSnapshot()
    let pageOffsets = [...current.pageOffsets]
    if (normalized.offset === 0) pageOffsets = []
    else if (normalized.offset === pageOffsets.at(-1)) pageOffsets.pop()
    else if (normalized.offset !== (current.request.offset ?? 0)) pageOffsets.push(current.request.offset ?? 0)
    this.patch({ request: normalized, searching: true, failure: null, pageOffsets })
    try {
      const result = valueOf(await this.ctx.remote.meridianKnowledge.search(normalized))
      if (generation === this.searchGeneration) {
        this.patch({ result, searching: false })
        clearTimeout(this.progressTimer)
        const pollMs = this.store.getSnapshot().catalog?.ingestionPollMs
        if (pollMs !== undefined && result.items.some(item => item.ingestion?.phase === 'queued' || item.ingestion?.phase === 'running')) {
          this.progressTimer = setTimeout(() => {
            void this.search(this.store.getSnapshot().request)
            const selected = this.store.getSnapshot().selectedId
            if (selected !== null) void this.read(selected)
          }, pollMs)
        }
      }
    } catch (error) {
      if (generation === this.searchGeneration) { this.patch({ searching: false }); this.fail(error) }
    }
  }

  private acceptCatalog(catalog: KnowledgeCatalog): boolean {
    const request = this.store.getSnapshot().request
    if (request.collectionId !== undefined && !catalog.collections.some(collection => collection.id === request.collectionId)) {
      const { collectionId: _removed, ...next } = request
      this.clearDetail()
      this.graphGeneration += 1
      const graph = this.store.getSnapshot().graph === null ? null : { nodes: [], edges: [], truncated: false }
      this.patch({ catalog, status: 'ready', request: { ...next, offset: 0 }, graph, graphLoading: false, graphFocus: null })
      return true
    }
    this.patch({ catalog, status: 'ready' })
    return false
  }

  private async read(id: KnowledgeId): Promise<void> {
    if (this.disposed) return
    const generation = ++this.readGeneration
    this.patch({ selectedId: id, detail: null, reading: true, failure: null })
    try {
      const detail = valueOf(await this.ctx.remote.meridianKnowledge.read(id))
      if (generation === this.readGeneration) this.patch({ detail, reading: false })
    } catch (error) {
      if (generation === this.readGeneration) { this.patch({ reading: false }); this.fail(error) }
    }
  }

  private async loadGraph(focus?: KnowledgeId): Promise<void> {
    if (this.disposed) return
    const generation = ++this.graphGeneration
    const { collectionId, query, kind, category, extension, mode } = this.store.getSnapshot().request
    this.patch({ graphLoading: true, graphFocus: focus ?? null, failure: null })
    try {
      const graph = valueOf(await this.ctx.remote.meridianKnowledge.graph({
        ...(collectionId === undefined ? {} : { collectionId }), query,
        ...(kind === undefined ? {} : { kind }),
        ...(category === undefined ? {} : { category }),
        ...(extension === undefined ? {} : { extension }),
        ...(mode === undefined ? {} : { mode }),
        ...(focus === undefined ? {} : { focus }),
      }))
      if (generation === this.graphGeneration) this.patch({ graph, graphLoading: false })
    } catch (error) {
      if (generation === this.graphGeneration) { this.patch({ graphLoading: false }); this.fail(error) }
    }
  }

  private async mutate(operation: () => Promise<void>): Promise<boolean> {
    if (this.disposed || this.store.getSnapshot().busy) return false
    this.patch({ busy: true, failure: null })
    try {
      await operation()
      this.refresh()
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

  private patch(next: Partial<KnowledgeState>): void {
    if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), ...next })
  }
}
