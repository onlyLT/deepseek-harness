import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { CollectionId, KnowledgeCursor, KnowledgeGraph, KnowledgeGraphQuery, KnowledgeRead, KnowledgeSearchResult, KnowledgePurgePreview } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { KnowledgeController, PAGE_SIZE } from '../src/client/controller.ts'
import { catalog, collectionId, detail, document, documentId, otherId, wiki } from './fixtures.client.ts'

const success = <T>(value: T) => ({ ok: true as const, value })

function bench() {
  const api = {
    catalog: vi.fn(async () => success(catalog)),
    createCollection: vi.fn(async () => success({ id: 'collection-new' as CollectionId, name: '采购库' })),
    deleteDocuments: vi.fn(async () => success(undefined)), deleteCollection: vi.fn(async () => success(undefined)),
    restoreDocuments: vi.fn(async () => success(undefined)), restoreCollection: vi.fn(async () => success(undefined)),
    trash: vi.fn(async () => success({ documents: [document], collections: [], purging: [] })),
    previewPurge: vi.fn(async () => success<KnowledgePurgePreview>({ target: { kind: 'document', id: documentId },
      token: 'purge-preview' as KnowledgePurgePreview['token'], name: document.name, documents: 1, files: [] })),
    purgeTrash: vi.fn(async () => success(undefined)),
    refresh: vi.fn(async () => success(catalog)),
    runLibrarian: vi.fn(async () => success({ collectionId, staleWiki: 2 })),
    search: vi.fn(async () => success<KnowledgeSearchResult>({ items: [document, wiki], total: 2 })),
    read: vi.fn(async () => success(detail)),
    graph: vi.fn(async (_query: KnowledgeGraphQuery) => success<KnowledgeGraph>({ nodes: [], edges: [], truncated: false })),
    upload: vi.fn(async () => success({ ...document, disposition: 'added' as const })),
    parse: vi.fn(async () => success(document)),
    classify: vi.fn(async () => success(document)),
    runWiki: vi.fn(async () => success({ sessionId: 'knowledge-session' })),
    askKnowledge: vi.fn(async () => success({ sessionId: 'question-session' })),
  }
  const openSession = vi.fn()
  const controller = new KnowledgeController({ remote: { meridianKnowledge: api }, uiWorkspace: { openSession } } as unknown as Context)
  const face = controller.face()
  return { api, controller, face, state: () => face.hooks.knowledge.getSnapshot(), openSession }
}

describe('knowledge controller', () => {
  it('uses exclusive page cursors, remembers previous requests and filters originals before paging', async () => {
    const b = bench()
    const query = '预算'
    const first = { query, limit: PAGE_SIZE, offset: 0 }
    const second = { query, cursor: 'page2' as KnowledgeCursor, limit: PAGE_SIZE }
    const third = { query, cursor: 'page3' as KnowledgeCursor, limit: PAGE_SIZE }
    for (const request of [first, second, third]) {
      b.face.search(request)
      await vi.waitFor(() => { expect(b.state().searching).toBe(false) })
      expect(b.api.search).toHaveBeenLastCalledWith(request)
    }
    expect(b.state().previousPages).toEqual([first, second])
    b.face.search(second)
    expect(b.state().previousPages).toEqual([first])
    b.face.search(first)
    expect(b.state().previousPages).toEqual([])
    await b.face.searchSources(query, collectionId, second.cursor)
    expect(b.api.search).toHaveBeenLastCalledWith({
      query, cursor: second.cursor, limit: 20, mode: 'any', status: 'ready', kind: 'source', collectionId,
    })
    b.controller.dispose()
  })

  it('defers document searches while browsing a different collection in the librarian', async () => {
    const b = bench()
    b.face.setView('list')
    b.face.search({ query: '预算' })
    await vi.waitFor(() => { expect(b.state().searching).toBe(false) })
    b.face.setView('librarian')
    b.face.search({ query: '预算', collectionId })
    expect(b.state().request.collectionId).toBe(collectionId)
    expect(b.state().searching).toBe(false)
    expect(b.api.search).toHaveBeenCalledOnce()
    expect(b.api.graph).not.toHaveBeenCalled()
    b.face.setView('list')
    await vi.waitFor(() => { expect(b.api.search).toHaveBeenCalledTimes(2) })
    expect(b.api.search).toHaveBeenLastCalledWith({ query: '预算', collectionId, offset: 0, limit: PAGE_SIZE })
    b.controller.dispose()
  })

  it('drops the collection filter when another user deletes the selected collection', async () => {
    const b = bench()
    b.face.search({ query: '共享检索', collectionId })
    b.face.select(documentId)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    b.api.refresh.mockResolvedValueOnce(success({ ...catalog, collections: [] }))
    b.face.refresh()
    await vi.waitFor(() => { expect(b.state().busy).toBe(false) })
    expect(b.state().request.collectionId).toBeUndefined()
    expect(b.state().selectedId).toBeNull()
    expect(b.api.search).toHaveBeenLastCalledWith({ query: '共享检索', offset: 0, limit: PAGE_SIZE })
    b.controller.dispose()
  })

  it('clears deleted detail and collection filters and refreshes the recycle bin after restoration', async () => {
    const b = bench()
    b.face.select(documentId)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    expect(await b.face.deleteDocuments([documentId])).toBe(true)
    expect(b.state().selectedId).toBeNull()
    b.face.search({ query: '', collectionId })
    expect(await b.face.deleteCollection(collectionId)).toBe(true)
    expect(b.state().request.collectionId).toBeUndefined()
    b.face.loadTrash()
    await vi.waitFor(() => { expect(b.state().trash?.documents).toHaveLength(1) })
    expect(await b.face.restoreDocuments([documentId])).toBe(true)
    expect(b.api.trash).toHaveBeenCalledTimes(2)
    expect(await b.face.restoreCollection(collectionId)).toBe(true)
    b.controller.dispose()
  })

  it('reads a permanent-deletion preview without mutation and reloads trash after confirmation', async () => {
    const b = bench()
    const target = { kind: 'document' as const, id: documentId }
    const preview = await b.face.previewPurge(target)
    expect(b.api.purgeTrash).not.toHaveBeenCalled()
    expect(await b.face.purgeTrash({ token: preview.token, confirmation: preview.name, acknowledged: true })).toBe(true)
    expect(b.api.trash).toHaveBeenCalledOnce()
    b.controller.dispose()
  })

  it('selects a newly created collection and clears the previous document and search filters', async () => {
    const b = bench()
    b.face.select(documentId)
    b.face.search({ query: '旧检索', category: '部门预算', offset: 40 })
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    b.api.catalog.mockResolvedValueOnce(success({ ...catalog, collections: [...catalog.collections,
      { id: 'collection-new' as CollectionId, name: '采购库', documents: 0, sources: 0, wikiPages: 0, ready: 0 }] }))
    expect(await b.face.createCollection({ name: '采购库' })).toBe('collection-new')
    expect(b.api.createCollection).toHaveBeenCalledWith({ name: '采购库' })
    expect(b.state()).toMatchObject({ selectedId: null, detail: null, request: { query: '', collectionId: 'collection-new', offset: 0 } })
    expect(b.api.search).toHaveBeenLastCalledWith({ query: '', collectionId: 'collection-new', offset: 0, limit: PAGE_SIZE })
    b.controller.dispose()
  })

  it('loads lazily, passes full search filters and rescans only on explicit refresh', async () => {
    const b = bench()
    expect(b.api.catalog).not.toHaveBeenCalled()
    b.face.ensure()
    await vi.waitFor(() => { expect(b.state().status).toBe('ready') })
    b.face.ensure()
    expect(b.api.catalog).toHaveBeenCalledOnce()
    b.face.search({ query: '项目', collectionId, kind: 'source', category: '部门预算', extension: 'pdf', offset: PAGE_SIZE })
    expect(b.api.search).toHaveBeenLastCalledWith({ query: '项目', collectionId, kind: 'source', category: '部门预算', extension: 'pdf', offset: PAGE_SIZE, limit: PAGE_SIZE })
    b.face.refresh()
    await vi.waitFor(() => { expect(b.state().busy).toBe(false) })
    expect(b.api.refresh).toHaveBeenCalledOnce()
    b.controller.dispose()
  })

  it('drops older search and detail results when newer requests finish first', async () => {
    const b = bench()
    const olderSearch = Promise.withResolvers<ReturnType<typeof success<KnowledgeSearchResult>>>()
    b.api.search.mockReturnValueOnce(olderSearch.promise)
    b.face.search({ query: 'old' })
    b.face.search({ query: 'new' })
    await vi.waitFor(() => { expect(b.state().searching).toBe(false) })
    olderSearch.resolve(success({ items: [], total: 0 }))
    await olderSearch.promise
    expect(b.state().request.query).toBe('new')
    expect(b.state().result.total).toBe(2)
    const olderRead = Promise.withResolvers<ReturnType<typeof success<KnowledgeRead>>>()
    b.api.read.mockReturnValueOnce(olderRead.promise)
    b.face.select(documentId, { line: 2 })
    b.face.select(otherId, { line: 7 })
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    olderRead.resolve(success({ ...detail, content: 'obsolete' }))
    await olderRead.promise
    expect(b.state().selectedId).toBe(otherId)
    expect(b.state().detail?.content).toBe('')
    expect(b.state().location).toEqual({ line: 7 })
    b.controller.dispose()
  })

  it('rechecks the catalog and results on returning from a completed inspection', async () => {
    const b = bench()
    b.face.setView('librarian')
    await b.face.runLibrarian({ collectionId })
    expect(b.api.catalog).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(b.state().catalog).toEqual(catalog) })
    expect(b.api.search).not.toHaveBeenCalled()
    b.face.setView('list')
    expect(b.api.search).toHaveBeenCalledOnce()
    b.controller.dispose()
  })

  it('keeps the source position when following references without retaining whole documents or cycles', async () => {
    const b = bench()
    const location = { line: 3, endLine: 3, excerpt: '原文摘录' }
    b.face.select(documentId, location)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    b.api.read.mockResolvedValueOnce(success({ ...detail, document: wiki }))
    b.face.select(otherId)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    expect(b.state().previousDocuments).toEqual([{ id: documentId, title: document.title, location }])
    b.face.select(documentId, location)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    expect(b.state().previousDocuments).toEqual([])
    expect(b.api.read).toHaveBeenCalledTimes(3)
    b.face.select(otherId)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    b.face.closeDetail()
    expect(b.state().previousDocuments).toEqual([])
    b.controller.dispose()
  })

  it('keeps evidence during a background read and clears its coordinates when text changes', async () => {
    const b = bench()
    const location = { line: 1 }
    b.face.select(documentId, location)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    const refresh = Promise.withResolvers<ReturnType<typeof success<KnowledgeRead>>>()
    b.api.read.mockReturnValueOnce(refresh.promise)
    b.face.refresh()
    await vi.waitFor(() => { expect(b.api.read).toHaveBeenCalledTimes(2) })
    expect(b.state()).toMatchObject({ detail, location, reading: false })
    refresh.resolve(success({ ...detail, content: '更新后的正文' }))
    await vi.waitFor(() => { expect(b.state().detail?.content).toBe('更新后的正文') })
    expect(b.state().location).toBeNull()
    b.controller.dispose()
  })

  it('clears results and detail when a new collection search fails', async () => {
    const b = bench()
    b.face.search({ query: '' })
    b.face.select(documentId)
    await vi.waitFor(() => { expect(b.state().result.items).toEqual([document, wiki]) })
    b.api.search.mockRejectedValueOnce(new Error('search unavailable'))
    b.face.search({ query: '', collectionId })
    expect(b.state()).toMatchObject({ request: { collectionId }, result: { items: [], total: 0 }, detail: null })
    await vi.waitFor(() => { expect(b.state().searchFailure).toBe('search unavailable') })
    expect(b.state().result.items).toEqual([])
    b.controller.dispose()
  })

  it('opens the ordinary chat returned by an explicitly scoped question', async () => {
    const b = bench()
    const request = { question: '申报需要哪些材料？', collectionId, documentIds: [documentId] }
    await b.face.askKnowledge(request)
    expect(b.api.askKnowledge).toHaveBeenCalledWith(request)
    expect(b.openSession).toHaveBeenCalledWith('question-session')
    b.controller.dispose()
  })

  it('refreshes committed metadata and opens the session returned by Wiki construction', async () => {
    const b = bench()
    b.face.select(documentId)
    await vi.waitFor(() => { expect(b.state().reading).toBe(false) })
    expect(await b.face.classify({ id: documentId, category: '专项资金', tags: ['申报'] })).toBe(true)
    expect(b.api.classify).toHaveBeenCalledWith({ id: documentId, category: '专项资金', tags: ['申报'] })
    expect(b.api.read).toHaveBeenCalledTimes(2)
    b.face.setView('graph', documentId)
    await vi.waitFor(() => { expect(b.state().graphLoading).toBe(false) })
    expect(b.api.graph).toHaveBeenCalledWith({ focus: documentId })
    expect(await b.face.buildWiki({ documentIds: [documentId], instruction: '按流程整理' })).toBe(true)
    expect(b.openSession).toHaveBeenCalledWith('knowledge-session')
    b.controller.dispose()
  })

  it('uses the active graph query and retains collection filters when exploring a search hit', async () => {
    const b = bench()
    b.face.ensure()
    await vi.waitFor(() => { expect(b.state().searching).toBe(false); expect(b.state().status).toBe('ready') })
    b.face.setView('graph')
    b.face.setView('graph')
    const request = { collectionId, query: '项目', extension: 'md' }
    b.face.search(request)
    b.face.setGraphFocus(otherId)
    expect(b.api.search).toHaveBeenCalledOnce()
    expect(b.api.graph.mock.calls).toEqual([[{ query: '' }], [request], [{ collectionId, extension: 'md', focus: otherId }]])
    b.face.setGraphOptions({ relation: 'link', depth: 2, direction: 'outgoing' })
    expect(b.api.graph).toHaveBeenLastCalledWith({ collectionId, extension: 'md', focus: otherId, relation: 'link', depth: 2, direction: 'outgoing' })
    b.face.search({ ...request, category: '专项政策' })
    expect(b.state().graphFocus).toBe(otherId)
    b.face.setView('list')
    expect(b.api.search).toHaveBeenLastCalledWith({ ...request, category: '专项政策', offset: 0, limit: PAGE_SIZE })
    const graphReads = b.api.graph.mock.calls.length
    b.face.refresh()
    await vi.waitFor(() => { expect(b.state().busy).toBe(false) })
    expect(b.api.graph).toHaveBeenCalledTimes(graphReads)
    b.controller.dispose()
  })

  it('applies the text status filter to both views and clears a focus that may no longer match', async () => {
    const b = bench()
    b.face.setView('graph', otherId)
    const query = { collectionId, query: '申报', quality: 'review' as const }
    b.face.search(query)
    expect(b.state().graphFocus).toBeNull()
    expect(b.api.graph).toHaveBeenLastCalledWith(query)
    b.face.setGraphFocus(otherId)
    expect(b.api.graph).toHaveBeenLastCalledWith({ collectionId, quality: 'review', focus: otherId })
    b.face.search({ ...query, quality: 'readable' })
    expect(b.state().graphFocus).toBeNull()
    b.face.setView('list')
    expect(b.api.search).toHaveBeenLastCalledWith({ ...query, quality: 'readable', limit: PAGE_SIZE, offset: 0 })
    b.controller.dispose()
  })

  it('shares pending graph requests and discards the obsolete focus result', async () => {
    const b = bench()
    const overview = Promise.withResolvers<ReturnType<typeof success<KnowledgeGraph>>>()
    const local = Promise.withResolvers<ReturnType<typeof success<KnowledgeGraph>>>()
    b.api.graph.mockReturnValueOnce(overview.promise).mockReturnValueOnce(local.promise)
    b.face.setView('graph')
    b.face.setGraphFocus(otherId)
    b.face.setGraphFocus(null)
    expect(b.api.graph).toHaveBeenCalledTimes(2)
    const expected = { nodes: [document, wiki], edges: [], truncated: false } as const
    overview.resolve(success(expected))
    await vi.waitFor(() => { expect(b.state().graph).toBe(expected) })
    local.resolve(success({ nodes: [wiki], edges: [], truncated: false }))
    await local.promise
    expect(b.state().graph).toBe(expected)
    b.face.setView('graph')
    expect(b.api.graph).toHaveBeenCalledTimes(2)
    b.controller.dispose()
  })

  it('retries a failed graph query and clears focus when switching collections', async () => {
    const b = bench()
    b.api.graph.mockRejectedValueOnce(new Error('graph unavailable'))
    b.face.setView('graph', otherId)
    await vi.waitFor(() => { expect(b.state().graphFailure).toBe('graph unavailable') })
    expect(b.state().failure).toBeNull()
    b.face.retryGraph()
    await vi.waitFor(() => { expect(b.state().graph).not.toBeNull() })
    b.face.search({ query: '预算', collectionId })
    expect(b.state().graph).toBeNull()
    expect(b.state().graphFocus).toBeNull()
    expect(b.api.graph).toHaveBeenLastCalledWith({ query: '预算', collectionId })
    b.controller.dispose()
  })

  it('reports failed uploads, serializes mutations and suppresses work after disposal', async () => {
    const b = bench()
    b.api.upload.mockRejectedValueOnce(new Error('upload refused'))
    expect(await b.face.uploadDocument({ collectionId, name: 'sample.txt', data: 'eA==' })).toBeNull()
    expect(b.state().failure).toBe('upload refused')
    const pending = Promise.withResolvers<ReturnType<typeof success<typeof document & { disposition: 'added' }>>>()
    b.api.upload.mockReturnValueOnce(pending.promise)
    const upload = b.face.uploadDocument({ collectionId, name: 'sample.txt', data: 'eA==' })
    expect(await b.face.classify({ id: documentId, category: '预算', tags: [] })).toBe(false)
    const snapshot = b.state()
    b.controller.dispose()
    pending.resolve(success({ ...document, disposition: 'added' as const }))
    await upload
    expect(b.state()).toBe(snapshot)
    expect(b.api.catalog).not.toHaveBeenCalled()
    b.face.select(otherId)
    b.face.search({ query: 'late' })
    expect(b.api.read).not.toHaveBeenCalled()
    expect(b.api.search).not.toHaveBeenCalled()
  })
})
