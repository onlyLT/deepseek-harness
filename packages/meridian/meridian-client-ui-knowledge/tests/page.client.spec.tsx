// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { KnowledgeCursor, KnowledgeBatchId, KnowledgeUploadResult, KnowledgeOrganizationPage, KnowledgeCuration, KnowledgeIngestionLog } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeHealthFinding, KnowledgeHealthRepair, KnowledgeHealthRepairResult, KnowledgeHealthReport, KnowledgeHealthScope } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeCollectionTopics, KnowledgeLegacySourcePreview, KnowledgeLibrarianStatus, KnowledgeTopicWikiResult } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeState } from '../src/client/controller.ts'
import { KnowledgePage, type KnowledgePageProps } from '../src/client/KnowledgePage.tsx'
import { KnowledgePanelIcon } from '../src/client/KnowledgePanelIcon.tsx'
import { zh } from '../src/client/locales.ts'
import { catalog, collectionId, detail, document, documentId, otherId, wiki } from './fixtures.client.ts'

afterEach(cleanup)
const t = makeTranslate(zh) as KnowledgePageProps['t']
const batchId = 'batch-11111111-1111-4111-8111-111111111111' as KnowledgeBatchId
const healthy: KnowledgeHealthReport = { revision: 'updated-report' as KnowledgeHealthReport['revision'],
  collections: 1, documents: 2, totalFindings: 0, repairableFindings: 0, filteredFindings: 0, findings: [], nextOffset: null }
const brokenLink: KnowledgeHealthFinding = { id: 'broken-link' as KnowledgeHealthFinding['id'], kind: 'broken_link',
  collectionId, documentId: otherId, title: wiki.title, path: wiki.relativePath, target: 'missing.md', line: 3, repairable: true }
const missingFile: KnowledgeHealthFinding = { id: 'missing-file' as KnowledgeHealthFinding['id'], kind: 'missing_file',
  collectionId, documentId, title: document.title, path: document.relativePath, repairable: false }
const orphanFile: KnowledgeHealthFinding = { id: 'orphan-file' as KnowledgeHealthFinding['id'], kind: 'orphan_file',
  path: 'managed/old-preview.md', repairable: true }
const inspection: KnowledgeLibrarianStatus = { collectionId, phase: 'idle', checkedAt: null, sources: 0, wikiPages: 0,
  changed: 0, removed: 0, staleWiki: 0, rulesChanged: false }
const legacy: KnowledgeLegacySourcePreview = { collectionId, offset: 0, total: 0,
  summary: { linked: 0, needs_review: 0, missing_metadata: 0, invalid_metadata: 0 }, items: [] }

function bench(overrides: Partial<KnowledgeState> = {}) {
  const state = createSnapshotStore<KnowledgeState>({
    status: 'ready', catalog, request: { query: '', offset: 0, limit: 40 },
    result: { items: [document, wiki], total: 2 }, searching: false, searchFailure: null, selectedId: null, location: null, detail: null,
    reading: false, previousDocuments: [], graph: null, graphLoading: false, graphFocus: null, graphOptions: {}, graphFailure: null,
    busy: false, failure: null,
    trash: null, trashLoading: false, previousPages: [], ...overrides,
  })
  const callbacks = {
    ensure: vi.fn(), refresh: vi.fn(), search: vi.fn(), select: vi.fn(), closeDetail: vi.fn(),
    setView: vi.fn(), setGraphFocus: vi.fn(), setGraphOptions: vi.fn(), retryGraph: vi.fn(),
    scanHealth: vi.fn(async (_scope: KnowledgeHealthScope) => healthy),
    librarianStatus: vi.fn<KnowledgePageProps['librarianStatus']>(async () => inspection),
    runLibrarian: vi.fn<KnowledgePageProps['runLibrarian']>(async () => inspection),
    legacySourcePreview: vi.fn<KnowledgePageProps['legacySourcePreview']>(async () => legacy),
    collectionTopics: vi.fn<KnowledgePageProps['collectionTopics']>(async () => ({ view: 'topics', revision: 'index',
      offset: 0, total: 0, nextOffset: null, items: [] })),
    runTopicWiki: vi.fn<KnowledgePageProps['runTopicWiki']>(async () => ({ document: wiki, sessionId: 'topic-run' as KnowledgeTopicWikiResult['sessionId'] })),
    searchSources: vi.fn<KnowledgePageProps['searchSources']>(async () => ({ total: 0, items: [] })),
    repairHealth: vi.fn(async (_request: KnowledgeHealthRepair): Promise<KnowledgeHealthRepairResult> => ({
      cleanedLinks: 1, quarantinedFiles: 0, notCleaned: 0, indexUpdated: true, report: healthy,
    })),
    createCollection: vi.fn(async () => 'collection-new' as typeof collectionId | null),
    openCollection: vi.fn(async () => ({ collection:catalog.collections[0],settings:{ id:collectionId,purpose:'',profile:'general',tags:[],rules:[] },rules:[],indexes:[],fields:[],coverage:{} })),
    deleteDocuments: vi.fn(async () => true), deleteCollection: vi.fn(async () => true), loadTrash: vi.fn(),
    restoreDocuments: vi.fn(async () => true), restoreCollection: vi.fn(async () => true),
    uploadDocument: vi.fn(async (): Promise<KnowledgeUploadResult | null> => ({ ...document, disposition: 'added' })), parse: vi.fn(), classify: vi.fn(async () => true), buildWiki: vi.fn(async () => true),
    askKnowledge: vi.fn(async () => {}),
    createUploadBatch: vi.fn(async () => ({ id: batchId })), finishUploadBatch: vi.fn(async () => {}),
    organizationTasks: vi.fn(async (): Promise<KnowledgeOrganizationPage> => ({
      items: [{ document, phase: 'pending', state: 'unorganized' }], total: 1, nextOffset: null,
      summary: { total: 1, pending: 1, organized: 0, queued: 0, running: 0, failed: 0, unavailable: 0, draft: 0, imported: 0 },
    })),
    loadCuration: vi.fn(async (): Promise<KnowledgeCuration> => ({ id: documentId, state: 'unorganized', record: null, issues: [], calculations: [], duplicateCandidates: [] })),
    readTaskLog: vi.fn(async (): Promise<KnowledgeIngestionLog> => ({ ingestion: null, entries: [{ sequence: 1, time: 0, kind: 'message', text: '后台读取原文完成', truncated: false }], nextOffset: null })),
    curationHistory: vi.fn(async () => ({ records: [{ revision: 'revision-one', state: 'organized', note: '整编历史备注', updatedAt: new Date(0).toISOString() }], nextRevision: null })),
    listBatches: vi.fn<KnowledgePageProps['listBatches']>(async () => ({ items: [], nextOffset: null })),
    retryBatch: vi.fn(async () => 0),
  }
  const props = { ...callbacks, t, useKnowledge: bindSnapshotSelector(state) } as unknown as KnowledgePageProps
  const view = render(<KnowledgePage {...props} />)
  return { state, callbacks, view }
}

describe('knowledge page', () => {
  it('shows a scoped inspection and reveals paged legacy evidence only when opened', async () => {
    const b = bench({ request: { query: '', limit: 40, collectionId } })
    expect(b.callbacks.librarianStatus).not.toHaveBeenCalled()
    const run = Promise.withResolvers<KnowledgeLibrarianStatus>()
    b.callbacks.runLibrarian.mockReturnValueOnce(run.promise)
    b.callbacks.legacySourcePreview.mockResolvedValueOnce({ ...legacy, total: 2, nextOffset: 1,
      summary: { ...legacy.summary, needs_review: 2 }, items: [{ id: otherId, title: wiki.title, relativePath: wiki.relativePath,
        state: 'needs_review', nativeSourceIds: [], suggestedSourceIds: [],
        omittedReferences: 0, references: [{ field: '原文', label: '旧库保存的引用', status: 'candidate',
          candidates: [{ id: documentId, title: document.title, relativePath: document.relativePath }] }] }] })
      .mockResolvedValueOnce({ ...legacy, total: 2, offset: 1, summary: { ...legacy.summary, needs_review: 2 },
        items: [{ id: otherId, title: '另一页旧 Wiki', relativePath: 'wiki/other.md', state: 'needs_review', nativeSourceIds: [],
          suggestedSourceIds: [], references: [], omittedReferences: 0 }] })
    fireEvent.click(screen.getByRole('button', { name: '图书管理员' }))
    await screen.findByText('等待首次检查')
    expect(b.callbacks.librarianStatus).toHaveBeenCalledWith({ collectionId })
    expect(b.callbacks.legacySourcePreview).not.toHaveBeenCalled()
    expect(b.callbacks.collectionTopics).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '检查来源变化' }))
    expect(b.callbacks.runLibrarian).toHaveBeenCalledWith({ collectionId })
    expect(screen.getByText('正在检查来源变化…')).toBeTruthy()
    run.resolve({ ...inspection, phase: 'ready', checkedAt: '2026-01-01T12:00:00.000Z', sources: 3, staleWiki: 2 })
    await screen.findByText('来源检查完成')
    fireEvent.click(screen.getByRole('button', { name: '预览旧来源' }))
    await screen.findByRole('button', { name: '打开「预算编制」' })
    expect(b.callbacks.legacySourcePreview).toHaveBeenCalledWith({ collectionId, offset: 0, limit: 24 })
    expect(screen.queryByText('旧库保存的引用')).toBeNull()
    fireEvent.click(screen.getByText('展开来源记录'))
    expect(await screen.findByText('旧库保存的引用')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '打开「支出标准」' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(documentId)
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    expect(await screen.findByRole('button', { name: '打开「另一页旧 Wiki」' })).toBeTruthy()
    expect(b.callbacks.legacySourcePreview).toHaveBeenLastCalledWith({ collectionId, offset: 1, limit: 24 })
    expect(b.callbacks.runLibrarian).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: zh.reviewWiki }))
    expect(b.callbacks.search).toHaveBeenCalledWith({ collectionId, query: '', offset: 0, kind: 'wiki', quality: 'review' })
    expect(b.callbacks.setView).toHaveBeenLastCalledWith('list')
  })

  it('pins topic pages to the published revision and submits only selected originals', async () => {
    const b = bench({ request: { query: '', limit: 40, collectionId } })
    const crossCategoryId = 'cross-category' as typeof documentId
    const overview: KnowledgeCollectionTopics = { view: 'topics', revision: 'index-one', offset: 0, nextOffset: null, total: 1,
      items: [{ id: 'budget', title: '预算专题', documents: 2, wikiPages: 1 }] }
    const topic: KnowledgeCollectionTopics = { view: 'topic', revision: overview.revision, offset: 0, nextOffset: null,
      topicId: 'budget', category: '部门预算', total: 2, items: [{ ...document, status: 'ready' }, wiki] }
    b.callbacks.collectionTopics.mockResolvedValueOnce(overview).mockResolvedValue(topic)
    const cursor = 'eligible-page' as KnowledgeCursor
    b.callbacks.searchSources.mockResolvedValueOnce({ total: 21, items: Array.from({ length: 20 }, () => document), nextCursor: cursor })
      .mockResolvedValueOnce({ total: 21, items: [{ ...document, id: crossCategoryId, status: 'ready',
        title: '跨主题原件', category: '其他主题' }] })
    const publication = Promise.withResolvers<KnowledgeTopicWikiResult>()
    b.callbacks.runTopicWiki.mockReturnValueOnce(publication.promise)
    fireEvent.click(screen.getByRole('button', { name: '图书管理员' }))
    fireEvent.click(screen.getByRole('button', { name: '主题目录' }))
    fireEvent.click(await screen.findByRole('button', { name: '预算专题' }))
    expect(b.callbacks.collectionTopics).toHaveBeenLastCalledWith({ id: collectionId, topicId: 'budget', offset: 0,
      limit: 12, revision: 'index-one' })
    const update = await screen.findByRole<HTMLButtonElement>('button', { name: '用所选原件更新主题 Wiki' })
    expect(update.disabled).toBe(true)
    expect(screen.queryByRole('checkbox', { name: '选择 预算编制' })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 支出标准' }))
    expect(b.callbacks.searchSources).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('查找依据资料'))
    fireEvent.change(screen.getByRole('searchbox', { name: '查找依据资料' }), { target: { value: '跨主题' } })
    fireEvent.click(screen.getByRole('button', { name: zh.searchAction }))
    expect(b.callbacks.searchSources).toHaveBeenCalledWith('跨主题', collectionId)
    fireEvent.click(await screen.findByRole('button', { name: '下一页原件' }))
    expect(b.callbacks.searchSources).toHaveBeenLastCalledWith('跨主题', collectionId, cursor)
    fireEvent.click(await screen.findByRole('checkbox', { name: '跨主题原件' }))
    fireEvent.click(update)
    expect(b.callbacks.runTopicWiki).toHaveBeenCalledWith({ collectionId, category: '部门预算',
      documentIds: [documentId, crossCategoryId] }, expect.any(AbortSignal))
    expect(screen.getByText('正在核对依据并更新主题 Wiki…')).toBeTruthy()
    publication.resolve({ document: wiki, sessionId: 'topic-run' as KnowledgeTopicWikiResult['sessionId'] })
    await waitFor(() => { expect(b.callbacks.select).toHaveBeenCalledWith(otherId) })
  })

  it('starts checking the selected collection immediately and waits for cleanup confirmation', async () => {
    const b = bench({ request: { query: '', limit: 40, collectionId } })
    const scan = Promise.withResolvers<KnowledgeHealthReport>()
    const pending = Promise.withResolvers<KnowledgeHealthRepairResult>()
    const revision = 'current-report' as KnowledgeHealthReport['revision']
    b.callbacks.scanHealth.mockReturnValueOnce(scan.promise)
    b.callbacks.repairHealth.mockReturnValueOnce(pending.promise)
    fireEvent.click(screen.getByRole('button', { name: '体检' }))
    const dialog = within(screen.getByRole('dialog', { name: '知识库体检' }))
    expect(dialog.getByRole<HTMLSelectElement>('combobox', { name: '体检范围' }).value).toBe(collectionId)
    expect(dialog.getByRole('status').textContent).toContain('正在检查知识库')
    expect(b.callbacks.scanHealth).toHaveBeenCalledWith({ collectionId })
    scan.resolve({ ...healthy, collectionId, revision, totalFindings: 2, repairableFindings: 1, filteredFindings: 2,
      findings: [brokenLink, missingFile] })
    expect(await dialog.findByText('missing.md')).toBeTruthy()
    expect(dialog.getByText('资料文件缺失')).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '可清理 1 项' }))
    expect(dialog.queryByText('资料文件缺失')).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: '全部问题 2 项' }))
    expect(dialog.getByText('资料文件缺失')).toBeTruthy()
    expect(b.callbacks.scanHealth).toHaveBeenCalledOnce()
    fireEvent.click(dialog.getByRole('checkbox', { name: /missing\.md/u }))
    expect(dialog.queryByRole('button', { name: /^确认清理/u })).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: '查看清理方案' }))
    expect(dialog.getByRole('heading', { name: '清理方案' })).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '返回检查结果' }))
    expect(b.callbacks.repairHealth).not.toHaveBeenCalled()
    expect(dialog.getByRole<HTMLInputElement>('checkbox', { name: /missing\.md/u }).checked).toBe(true)
    fireEvent.click(dialog.getByRole('button', { name: '查看清理方案' }))
    fireEvent.click(dialog.getByRole('button', { name: '确认清理' }))
    expect(b.callbacks.repairHealth).toHaveBeenCalledOnce()
    expect(b.callbacks.repairHealth).toHaveBeenCalledWith({ collectionId, revision, findingIds: [brokenLink.id] })
    expect(dialog.getByText(/正在清理/u)).toBeTruthy()
    pending.resolve({ cleanedLinks: 1, quarantinedFiles: 0, notCleaned: 0, indexUpdated: true,
      report: { ...healthy, collectionId, totalFindings: 1, filteredFindings: 1, findings: [missingFile] } })
    expect(await dialog.findByText('已清理 1 项。')).toBeTruthy()
    expect(dialog.queryByText('missing.md')).toBeNull()
    expect(dialog.getByText('资料文件缺失')).toBeTruthy()
  })

  it('returns from a located document to the same health check without discarding selected repairs', async () => {
    const b = bench()
    b.callbacks.scanHealth.mockResolvedValueOnce({ ...healthy, totalFindings: 1, repairableFindings: 1,
      filteredFindings: 1, findings: [brokenLink] })
    fireEvent.click(screen.getByRole('button', { name: zh.healthCheck }))
    const dialog = within(screen.getByRole('dialog', { name: '知识库体检' }))
    fireEvent.click(await dialog.findByRole('checkbox', { name: /missing\.md/u }))
    fireEvent.click(dialog.getByRole('button', { name: '查看资料：预算编制' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(otherId, { line: 3 })
    act(() => { b.state.set({ ...b.state.getSnapshot(), location: { line: 3 },
      detail: { document: wiki, links: [], backlinks: [], content: '# 预算编制\n\n[[missing.md]]' } }) })
    const back = screen.getByRole('button', { name: zh.healthResume })
    fireEvent.keyDown(back, { key: 'Tab' })
    expect(b.callbacks.closeDetail).not.toHaveBeenCalled()
    fireEvent.click(back)
    expect(dialog.getByRole<HTMLInputElement>('checkbox', { name: /missing\.md/u }).checked).toBe(true)
    expect(b.callbacks.scanHealth).toHaveBeenCalledOnce()
  })

  it('keeps the selected findings across filtered pages and sends both for cleanup', async () => {
    const b = bench()
    const report = { ...healthy, totalFindings: 3, repairableFindings: 2 }
    b.callbacks.scanHealth.mockResolvedValueOnce({ ...report, filteredFindings: 3, findings: [missingFile], nextOffset: 1 })
      .mockResolvedValueOnce({ ...report, filteredFindings: 2, findings: [brokenLink], nextOffset: 1 })
      .mockResolvedValueOnce({ ...report, filteredFindings: 2, findings: [orphanFile] })
      .mockResolvedValueOnce({ ...report, filteredFindings: 1, findings: [missingFile] })
    b.callbacks.repairHealth.mockResolvedValueOnce({ cleanedLinks: 1, quarantinedFiles: 1, notCleaned: 0, indexUpdated: true,
      quarantinePath: 'health-quarantine/batch', report: healthy })
    fireEvent.click(screen.getByRole('button', { name: '体检' }))
    const dialog = within(screen.getByRole('dialog', { name: '知识库体检' }))
    expect(b.callbacks.scanHealth).toHaveBeenCalledWith({})
    expect(dialog.getByRole<HTMLSelectElement>('combobox', { name: '体检范围' }).value).toBe('')
    await dialog.findByText('资料文件缺失')
    fireEvent.click(dialog.getByRole('button', { name: '可清理 2 项' }))
    expect(b.callbacks.scanHealth).toHaveBeenLastCalledWith({ mode: 'repairable', revision: report.revision })
    fireEvent.click(await dialog.findByRole('checkbox', { name: /missing\.md/u }))
    expect(dialog.getByRole('button', { name: '可清理 2 项' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(dialog.getByRole('button', { name: '下一页' }))
    expect(b.callbacks.scanHealth).toHaveBeenLastCalledWith({ mode: 'repairable', offset: 1, revision: report.revision })
    fireEvent.click(await dialog.findByRole('checkbox', { name: /old-preview\.md/u }))
    fireEvent.click(dialog.getByRole('button', { name: '需人工处理 1 项' }))
    expect(b.callbacks.scanHealth).toHaveBeenLastCalledWith({ mode: 'review', revision: report.revision })
    expect(await dialog.findByText('资料文件缺失')).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '查看清理方案' }))
    fireEvent.click(dialog.getByRole('button', { name: '确认清理' }))
    expect(b.callbacks.repairHealth).toHaveBeenCalledWith({ revision: report.revision, findingIds: [brokenLink.id, orphanFile.id] })
    await dialog.findByText('已清理 2 项。')
    expect(dialog.getByText('health-quarantine/batch')).toBeTruthy()
  })

  it('shows partial cleanup and preserves the receipt when the report needs another scan', async () => {
    const b = bench()
    b.callbacks.scanHealth.mockResolvedValueOnce({ ...healthy, totalFindings: 2, repairableFindings: 2,
      filteredFindings: 2, findings: [brokenLink, orphanFile] })
    b.callbacks.repairHealth.mockResolvedValueOnce({
      cleanedLinks: 1, quarantinedFiles: 0, notCleaned: 1, indexUpdated: false, report: null,
    })
    fireEvent.click(screen.getByRole('button', { name: '体检' }))
    const dialog = within(screen.getByRole('dialog', { name: '知识库体检' }))
    fireEvent.click(await dialog.findByRole('checkbox', { name: '选择清单中所有可清理项' }))
    fireEvent.click(dialog.getByRole('button', { name: '查看清理方案' }))
    fireEvent.click(dialog.getByRole('button', { name: '确认清理' }))
    expect(await dialog.findByText('已清理 1 项。')).toBeTruthy()
    expect(dialog.getByText(/有 1 项未清理/u)).toBeTruthy()
    expect(dialog.getByText(/检索目录更新失败/u)).toBeTruthy()
    expect(dialog.getByText(/请重新体检以获取最新报告/u)).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '重新体检' }))
    await dialog.findByText('本次体检未发现问题。')
    expect(dialog.getByText('已清理 1 项。')).toBeTruthy()
    expect(dialog.queryByText(/请重新体检以获取最新报告/u)).toBeNull()
  })

  it('clears selection when a filter finds a newer revision and scans immediately on a scope change', async () => {
    const b = bench()
    const report = { ...healthy, totalFindings: 2, repairableFindings: 1 }
    b.callbacks.scanHealth.mockResolvedValueOnce({ ...report, filteredFindings: 2, findings: [brokenLink], nextOffset: 1 })
      .mockResolvedValueOnce({ ...report, revision: 'newer-report' as KnowledgeHealthReport['revision'],
        filteredFindings: 1, findings: [brokenLink] })
      .mockResolvedValueOnce({ ...healthy, collectionId })
    fireEvent.click(screen.getByRole('button', { name: '体检' }))
    const dialog = within(screen.getByRole('dialog', { name: '知识库体检' }))
    const scope = dialog.getByRole('combobox', { name: '体检范围' })
    const checkbox = await dialog.findByRole<HTMLInputElement>('checkbox', { name: /missing\.md/u })
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(true)
    fireEvent.click(dialog.getByRole('button', { name: '可清理 1 项' }))
    await dialog.findByText('体检结果已更新，之前的选择已清空。')
    await waitFor(() => { expect(dialog.getByRole<HTMLInputElement>('checkbox', { name: /missing\.md/u }).checked).toBe(false) })
    expect(dialog.queryByText('资料文件缺失')).toBeNull()
    fireEvent.change(scope, { target: { value: collectionId } })
    expect(b.callbacks.scanHealth).toHaveBeenLastCalledWith({ collectionId })
    await dialog.findByText('本次体检未发现问题。')
    expect(b.callbacks.repairHealth).not.toHaveBeenCalled()
  })

  it('returns from a finding’s document with the report and selected finding intact', async () => {
    const b = bench()
    b.callbacks.scanHealth.mockResolvedValueOnce({ ...healthy, totalFindings: 1, repairableFindings: 1,
      filteredFindings: 1, findings: [brokenLink] })
    fireEvent.click(screen.getByRole('button', { name: '体检' }))
    const dialog = within(screen.getByRole('dialog', { name: '知识库体检' }))
    fireEvent.click(await dialog.findByRole('checkbox', { name: /missing\.md/u }))
    fireEvent.click(dialog.getByRole('button', { name: `查看资料：${wiki.title}` }))
    expect(b.callbacks.select).toHaveBeenCalledWith(otherId, { line: 3 })
    expect(screen.queryByRole('dialog', { name: '知识库体检' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '返回体检' }))
    const restored = within(screen.getByRole('dialog', { name: '知识库体检' }))
    expect(restored.getByRole<HTMLInputElement>('checkbox', { name: /missing\.md/u }).checked).toBe(true)
    expect(b.callbacks.scanHealth).toHaveBeenCalledOnce()
  })

  it('defaults to needed work and switches to completed organization without carrying an expanded card', async () => {
    const b = bench()
    fireEvent.click(screen.getByRole('button', { name: '整编中心' }))
    await waitFor(() => { expect(b.callbacks.organizationTasks).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'needed' })) })
    fireEvent.click(screen.getByRole('button', { name: '整编结果' }))
    expect(screen.getByRole('button', { name: '收起「支出标准」' })).toBeTruthy()
    b.callbacks.organizationTasks.mockResolvedValueOnce({ items: [{ document: { ...document, id: otherId, title: '已完成资料' },
      phase: 'organized', state: 'organized' }], total: 1, nextOffset: null,
    summary: { total: 2, pending: 1, organized: 1, queued: 0, running: 0, failed: 0, unavailable: 0, draft: 0, imported: 0 } })
    fireEvent.click(screen.getByRole('tab', { name: /^已完成整编/ }))
    await waitFor(() => { expect(screen.getByText('已完成资料')).toBeTruthy() })
    expect(b.callbacks.organizationTasks).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'completed', offset: 0 }))
    expect(screen.queryByRole('button', { name: '收起「支出标准」' })).toBeNull()
    expect(screen.queryByLabelText('整编状态')).toBeNull()
  })

  it('collapses repeated card actions and closes loading cards without reopening on late responses', async () => {
    const b = bench()
    const pending = Promise.withResolvers<KnowledgeCuration>()
    b.callbacks.loadCuration.mockReturnValueOnce(pending.promise)
    fireEvent.click(screen.getByRole('button', { name: '整编中心' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '整编结果' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '整编结果' }))
    fireEvent.click(screen.getByRole('button', { name: '收起「支出标准」' }))
    await act(async () => { pending.resolve({ id: documentId, state: 'unorganized', record: null, issues: [], calculations: [], duplicateCandidates: [] }); await pending.promise })
    expect(screen.queryByRole('heading', { name: '整编结果' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '整编结果' }))
    fireEvent.click(screen.getAllByRole('button', { name: '整编结果' })[0]!)
    expect(screen.queryByRole('heading', { name: '整编结果' })).toBeNull()
    expect(screen.queryByRole('button', { name: '收起「支出标准」' })).toBeNull()
  })

  it('opens every file result, revision and execution log directly in the home-page organization center', async () => {
    const b = bench()
    await waitFor(() => { expect(screen.getByText('已整编 0 / 1 份资料')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '整编中心' }))
    const center = await screen.findByRole('heading', { name: '整编中心' })
    expect(center).toBeTruthy()
    await waitFor(() => { expect(screen.getByRole('button', { name: '查看任务记录' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '查看任务记录' }))
    await waitFor(() => { expect(screen.getByText('后台读取原文完成')).toBeTruthy() })
    expect(b.callbacks.openCollection).not.toHaveBeenCalled()
    expect(b.callbacks.loadCuration).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(b.callbacks.select).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: '查看整编记录' })[0]!)
    await waitFor(() => { expect(screen.getByText('整编历史备注')).toBeTruthy() })
    fireEvent.change(screen.getByLabelText('整编状态'), { target: { value: 'failed' } })
    await waitFor(() => { expect(b.callbacks.organizationTasks).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'failed', offset: 0 })) })
  })

  it('filters tasks from metric buttons and closes the document inspector with Escape', async () => {
    const b = bench({ selectedId: documentId, detail })
    fireEvent.keyDown(screen.getByLabelText('资料详情'), { key: 'Escape' })
    expect(b.callbacks.closeDetail).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '整编中心' }))
    await screen.findByRole('button', { name: /^失败待处理/ })
    fireEvent.click(screen.getByRole('button', { name: /^失败待处理/ }))
    await waitFor(() => { expect(b.callbacks.organizationTasks).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'needed', phase: 'failed' })) })
    fireEvent.click(screen.getByRole('button', { name: /^失败待处理/ }))
    await waitFor(() => { expect(b.callbacks.organizationTasks).toHaveBeenLastCalledWith({ query: '', offset: 0, tab: 'needed' }) })
  })

  it('reports skipped duplicates with their existing collection and keeps the upload result visible', async () => {
    const b = bench()
    b.callbacks.uploadDocument.mockResolvedValueOnce({ ...document, disposition: 'duplicate' })
    fireEvent.click(screen.getByRole('button', { name: '上传资料' }))
    const dialog = screen.getByRole('dialog', { name: '上传原始资料' })
    fireEvent.change(within(dialog).getByLabelText('选择文件'), { target: { files: [new File(['same'], '重命名.txt')] } })
    fireEvent.click(within(dialog).getByRole('button', { name: '上传并解析' }))
    await waitFor(() => { expect(within(dialog).getByText('已跳过「重命名.txt」：政策库 已有「支出标准」，未重复收录。')).toBeTruthy() })
    expect(screen.getByRole('dialog', { name: '上传原始资料' })).toBeTruthy()
  })

  it('fixes a question to the displayed result IDs and shows the configured limit before submission', async () => {
    const b = bench({ catalog: { ...catalog, maxWikiSources: 1 }, request: { query: '预算', collectionId } })
    expect(b.callbacks.organizationTasks).toHaveBeenCalledWith({ collectionId, limit: 1 })
    fireEvent.click(screen.getByRole('button', { name: '问本页前 1 份' }))
    expect(screen.getByText('「政策库」共 2 份检索结果，本次仅使用以下 1 份')).toBeTruthy()
    expect(screen.getByText(zh.askEvidenceWarning)).toBeTruthy()
    act(() => { b.state.set({ ...b.state.getSnapshot(), result: { items: [wiki], total: 1 } }) })
    fireEvent.change(screen.getByLabelText('你的问题'), { target: { value: '依据何在？' } })
    fireEvent.click(screen.getByRole('button', { name: '开始提问' }))
    expect(b.callbacks.askKnowledge).toHaveBeenCalledWith({ question: '依据何在？', collectionId, documentIds: [documentId] })
    await waitFor(() => { expect(screen.queryByRole('button', { name: '开始提问' })).toBeNull() })
    fireEvent.click(screen.getByRole('button', { name: '问本次结果' }))
    expect(screen.getByText('「政策库」共 1 份检索结果，本次仅使用以下 1 份')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 预算编制' }))
    act(() => { b.state.set({ ...b.state.getSnapshot(), result: { items: [document], total: 1 } }) })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 支出标准' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '问所选资料' }).disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('最多使用 1 份')
  })

  it('uses the issued continuation, goes back by the previous request and restarts an expired search', () => {
    const cursor = 'page-two' as KnowledgeCursor
    const first = { query: '绩效', collectionId, offset: 0, passageLimit: 3 }
    const second = { query: '绩效', collectionId, cursor, passageLimit: 3 }
    const b = bench({ request: first, result: { items: [document], total: 2, nextCursor: cursor, nextOffset: 1 } })
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith(second)
    act(() => { b.state.set({ ...b.state.getSnapshot(), request: second, previousPages: [first],
      result: { items: [], total: 0 }, searchFailure: 'expired' }) })
    fireEvent.click(screen.getByRole('button', { name: '上一页' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith(first)
    fireEvent.click(screen.getByRole('button', { name: '从首页重新检索' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith(first)
  })

  it('restarts sorted searches at the first page while retaining the active query and filters', () => {
    const b = bench({ request: { query: '预算', collectionId, kind: 'wiki', offset: 80, limit: 40, cursor: 'old-sort' as KnowledgeCursor } })
    const sort = screen.getByLabelText('排序方式')
    expect(within(sort).getAllByRole('option')).toHaveLength(8)
    fireEvent.change(sort, { target: { value: 'size_desc' } })
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '预算', collectionId, kind: 'wiki', offset: 0, limit: 40, sort: 'size_desc' })
    act(() => { b.state.set({ ...b.state.getSnapshot(), request: { query: '预算', collectionId, kind: 'wiki', offset: 0, sort: 'size_desc' },
      result: { items: [document], total: 81, nextOffset: 40 } }) })
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '预算', collectionId, kind: 'wiki', offset: 40, sort: 'size_desc' })
  })

  it('requires a shared-deletion acknowledgement and exact collection name before deleting a library', async () => {
    const b = bench()
    fireEvent.click(screen.getByRole('button', { name: '管理知识库「政策库」' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '删除知识库「政策库」' }))
    const dialog = screen.getByRole('dialog', { name: '删除知识库' })
    const submit = within(dialog).getByRole<HTMLButtonElement>('button', { name: '确认移入回收站' })
    expect(submit.disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('checkbox'))
    expect(submit.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('输入知识库完整名称以确认'), { target: { value: '政策' } })
    expect(submit.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('输入知识库完整名称以确认'), { target: { value: '政策库' } })
    fireEvent.click(submit)
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(b.callbacks.deleteCollection).toHaveBeenCalledWith(collectionId)
  })

  it('lists selected filenames before deletion and offers restoration from the recycle bin', async () => {
    const b = bench({ trash: { documents: [document], collections: [], purging: [] } })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 支出标准' }))
    fireEvent.click(screen.getByRole('button', { name: '删除所选资料（1）' }))
    const dialog = screen.getByRole('dialog', { name: '删除资料' })
    expect(within(dialog).getByText('支出标准.pdf')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: '确认移入回收站' }))
    await waitFor(() => { expect(b.callbacks.deleteDocuments).toHaveBeenCalledWith([documentId]) })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    fireEvent.click(screen.getByRole('button', { name: '回收站' }))
    expect(b.callbacks.loadTrash).toHaveBeenCalledOnce()
    fireEvent.click(within(screen.getByRole('dialog', { name: '回收站' })).getByRole('button', { name: '恢复「支出标准.pdf」' }))
    expect(b.callbacks.restoreDocuments).toHaveBeenCalledWith([documentId])
  })

  it('creates a collection from the directory and keeps invalid or failed names in the dialog', async () => {
    const b = bench()
    fireEvent.click(screen.getByRole('button', { name: '新建知识库' }))
    const dialog = screen.getByRole('dialog', { name: '新建知识库' })
    const input = within(dialog).getByLabelText('知识库名称')
    const submit = within(dialog).getByRole<HTMLButtonElement>('button', { name: /^创建$/ })
    expect(submit.disabled).toBe(true)
    fireEvent.change(input, { target: { value: '政策库' } })
    expect(within(dialog).getByRole('alert').textContent).toContain('已存在同名')
    expect(submit.disabled).toBe(true)
    b.callbacks.createCollection.mockResolvedValueOnce(null)
    fireEvent.change(input, { target: { value: ' 政府采购库 ' } })
    fireEvent.click(submit)
    await waitFor(() => { expect(b.callbacks.createCollection).toHaveBeenCalledWith({ name: '政府采购库', purpose: '' }) })
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(submit)
    await waitFor(() => { expect(screen.getByRole('dialog', { name: '库规程与用途' })).toBeTruthy() })
  })

  it('shows truthful collection and extraction counts, full search filters and pagination', () => {
    const b = bench({ result: { items: [document, wiki], total: 81 } })
    expect(screen.getByText('2 份资料 · 1 份可检索正文 · 1 份正文未就绪')).toBeTruthy()
    expect(screen.getByText('待解析')).toBeTruthy()
    expect(b.callbacks.ensure).toHaveBeenCalledOnce()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '绩效' } })
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '绩效', offset: 0, limit: 40, passageLimit: 3 })
    fireEvent.change(screen.getByLabelText('财政领域'), { target: { value: '部门预算' } })
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '', offset: 0, limit: 40, category: '部门预算' })
    fireEvent.change(screen.getByLabelText('文件格式'), { target: { value: 'pdf' } })
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '', offset: 0, limit: 40, extension: 'pdf' })
    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '', offset: 40, limit: 40 })
    fireEvent.click(screen.getByRole('button', { name: '查看 支出标准' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(documentId)
  })

  it('keeps a scoped search reversible and never steals slash from an editor', () => {
    const request = { query: '补助', collectionId, kind: 'source' as const, category: '预算', extension: 'pdf',
      mode: 'phrase' as const, quality: 'readable' as const }
    const b = bench({ request, result: { items: [], total: 0 } })
    const input = screen.getByRole<HTMLInputElement>('searchbox')
    fireEvent.keyDown(globalThis.document, { key: '/' })
    expect(globalThis.document.activeElement).toBe(input)
    expect(fireEvent.keyDown(input, { key: '/' })).toBe(true)
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true })
    expect(b.callbacks.search).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(b.callbacks.search).toHaveBeenCalledWith({ ...request, query: '', offset: 0 })
    const filters = screen.getByRole('button', { name: '筛选条件（已用 5 项）' })
    fireEvent.click(filters)
    expect(filters.getAttribute('aria-expanded')).toBe('true')
    const category = screen.getByLabelText(zh.category)
    fireEvent.keyDown(category, { key: 'Tab' })
    fireEvent.keyDown(category, { key: 'Escape' })
    expect(globalThis.document.activeElement).toBe(filters)
    expect(filters.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '移除筛选「PDF」' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ ...request, extension: undefined, offset: 0 })
    fireEvent.click(screen.getByRole('button', { name: '移除筛选「完整短语」' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ ...request, mode: 'all', offset: 0 })
    fireEvent.click(screen.getByRole('button', { name: zh.searchClearFilters }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ collectionId, query: '补助', offset: 0 })
    fireEvent.click(screen.getByRole('button', { name: zh.resetResults }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ collectionId, query: '', offset: 0 })
  })

  it('leaves slash to open documents and clears a single status without changing the current library', () => {
    const request = { collectionId, query: '', quality: 'review' as const }
    const b = bench({ request, detail, result: { total: 1, items: [{ ...wiki, excerpt: wiki.title }] } })
    const input = screen.getByRole<HTMLInputElement>('searchbox')
    fireEvent.keyDown(globalThis.document, { key: '/' })
    expect(globalThis.document.activeElement).not.toBe(input)
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: null }) })
    fireEvent.keyDown(globalThis.document, { key: '/' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(globalThis.document.activeElement).not.toBe(input)
    fireEvent.click(screen.getByRole('button', { name: '筛选条件（已用 1 项）' }))
    fireEvent.change(screen.getByLabelText(zh.kind), { target: { value: 'wiki' } })
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ ...request, kind: 'wiki', offset: 0 })
    fireEvent.change(screen.getByLabelText(zh.queryMode), { target: { value: 'any' } })
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ ...request, mode: 'any', offset: 0 })
    fireEvent.click(within(screen.getByRole('group', { name: zh.qualityGroup })).getByRole('button', { name: zh.qualityAll }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ collectionId, query: '', offset: 0 })
  })

  it('selects the visible page without losing earlier selections and keeps citations in compact mode', () => {
    const match = { line: 1, endLine: 1, column: 1, excerpt: '报销上限', excerptColumn: 1, highlights: [] }
    const first = { ...document, match }
    const second = { ...wiki, excerpt: '预算编制 ## Page 1 见[原件](../raw/file.pdf) 和 [[附件]]' }
    const b = bench({ result: { items: [first, second], total: 2 } })
    expect(screen.getByText('见原件 和 附件')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh.compactRows }))
    expect(screen.queryByText('见原件 和 附件')).toBeNull()
    expect(screen.getByText('报销上限')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh.showPreviews }))
    const all = screen.getByRole<HTMLInputElement>('checkbox', { name: zh.selectPage })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 支出标准' }))
    expect(all.indeterminate).toBe(true)
    act(() => { b.state.set({ ...b.state.getSnapshot(), result: { items: [second], total: 2 } }) })
    expect(all.indeterminate).toBe(false)
    fireEvent.click(all)
    expect(screen.getByText('已选择 2 份资料')).toBeTruthy()
    fireEvent.click(all)
    fireEvent.click(screen.getByText('已选择 1 份资料'))
    expect(screen.getByRole('button', { name: '核对 支出标准' })).toBeTruthy()
  })

  it('switches task tabs by key and opens a library directly from the librarian', async () => {
    const b = bench()
    fireEvent.click(screen.getByRole('button', { name: zh.organizationCenter }))
    const needed = await screen.findByRole('tab', { name: /需要整编/u })
    const completed = screen.getByRole('tab', { name: /已完成整编/u })
    fireEvent.keyDown(needed, { key: 'ArrowRight' })
    expect(completed.getAttribute('aria-selected')).toBe('true')
    expect(globalThis.document.activeElement).toBe(completed)
    fireEvent.keyDown(completed, { key: 'ArrowLeft' })
    expect(needed.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: zh.librarian }))
    const picker = within(screen.getByRole('region', { name: zh.librarian }))
    fireEvent.click(picker.getByRole('button', { name: /^政策库/u }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ collectionId, query: '', offset: 0, limit: 40 })
  })

  it('restores the submitted query when the panel remounts', () => {
    bench({ request: { query: '绩效目标', offset: 40, limit: 40 } })
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('绩效目标')
  })

  it('uploads multiple originals in order and blocks oversized files before sending data', async () => {
    const b = bench()
    fireEvent.click(screen.getByRole('button', { name: '上传资料' }))
    const dialog = screen.getByRole('dialog', { name: '上传原始资料' })
    fireEvent.change(within(dialog).getByLabelText('选择文件'), { target: { files: [new File(['a'.repeat(2048)], 'huge.pdf')] } })
    fireEvent.click(within(dialog).getByRole('button', { name: '上传并解析' }))
    expect(within(dialog).getByRole('alert').textContent).toBe('文件「huge.pdf」超过每个文件的上传限制。')
    expect(b.callbacks.uploadDocument).not.toHaveBeenCalled()
    fireEvent.change(within(dialog).getByLabelText('选择文件'), { target: { files: [new File(['hello'], 'one.txt'), new File(['world'], 'two.md')] } })
    fireEvent.click(within(dialog).getByRole('button', { name: '上传并解析' }))
    await waitFor(() => { expect(screen.getByRole('heading', { name: '整编中心' })).toBeTruthy() })
    expect(b.callbacks.createUploadBatch).toHaveBeenCalledWith({ collectionId, totalFiles: 2, parallel: true })
    expect(b.callbacks.finishUploadBatch).toHaveBeenCalledWith(batchId)
    expect(b.callbacks.uploadDocument.mock.calls).toEqual([
      [{ collectionId, name: 'one.txt', data: 'aGVsbG8=', batchId, batchItemId: '1' }],
      [{ collectionId, name: 'two.md', data: 'd29ybGQ=', batchId, batchItemId: '2' }],
    ])
  })

  it('skips oversize files, continues after a failed upload and retries only its original batch slot', async () => {
    const b = bench()
    b.callbacks.uploadDocument.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
      ...document, disposition: 'added', status: 'ready', error: 'Partial text',
    })
    fireEvent.click(screen.getByRole('button', { name: '上传资料' }))
    const dialog = within(screen.getByRole('dialog', { name: '上传原始资料' }))
    fireEvent.change(dialog.getByLabelText('选择文件'), { target: { files: [
      new File(['a'.repeat(2048)], 'huge.pdf'), new File(['one'], 'one.txt'), new File(['two'], 'two.txt'),
    ] } })
    fireEvent.click(dialog.getByRole('button', { name: '上传并解析' }))
    await dialog.findByText(/Partial text/u)
    expect(dialog.getByRole('alert').textContent).toContain('huge.pdf')
    expect(dialog.getByRole('alert').textContent).toContain('Offline')
    expect(b.callbacks.createUploadBatch).toHaveBeenCalledWith({ collectionId, totalFiles: 2, parallel: true })
    expect(b.callbacks.finishUploadBatch).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: '上传并解析' }))
    await waitFor(() => { expect(b.callbacks.finishUploadBatch).toHaveBeenCalledWith(batchId) })
    expect(b.callbacks.uploadDocument.mock.calls).toEqual([
      [{ collectionId, name: 'one.txt', data: 'b25l', batchId, batchItemId: '2' }],
      [{ collectionId, name: 'two.txt', data: 'dHdv', batchId, batchItemId: '3' }],
      [{ collectionId, name: 'one.txt', data: 'b25l', batchId, batchItemId: '2' }],
    ])
  })

  it('explains a batch retry that queued no documents', async () => {
    const b = bench()
    b.callbacks.listBatches.mockResolvedValue({ items: [{
      id: batchId, collectionId, totalFiles: 1, uploadedFiles: 1, skippedFiles: 0, parallel: false, sealed: true,
      createdAt: document.updatedAt, completed: 0, running: 0, queued: 0, failed: 1, pending: 0, unfinishedUploads: 0,
      failures: [], failuresTruncated: true,
    }], nextOffset: null })
    fireEvent.click(screen.getByRole('button', { name: '整编中心' }))
    fireEvent.click(await screen.findByText('上传批次与进度'))
    fireEvent.click(await screen.findByRole('button', { name: '处理未完成项' }))
    expect(await screen.findByText(zh.batchNotRetried)).toBeTruthy()
    expect(b.callbacks.retryBatch).toHaveBeenCalledWith(batchId)
  })

  it('opens source and backlink actions, edits classification and starts a selected Wiki chat', async () => {
    const b = bench({ selectedId: documentId, detail })
    const pane = screen.getByLabelText('资料详情')
    expect(within(pane).getByText('原文件已收录。解析后可检索正文，并据此构建 Wiki。')).toBeTruthy()
    expect(within(pane).getByRole('link', { name: '下载原文件' }).getAttribute('href')).toBe('/api/knowledge/source?id=policy-a')
    fireEvent.click(within(pane).getByRole('button', { name: '解析正文' }))
    expect(b.callbacks.parse).toHaveBeenCalledWith(documentId)
    fireEvent.click(within(pane).getByRole('button', { name: '预算编制' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(otherId)
    fireEvent.click(within(pane).getByRole('button', { name: '编辑分类' }))
    const classify = screen.getByRole('dialog', { name: '编辑分类' })
    fireEvent.change(within(classify).getByLabelText('财政领域'), { target: { value: '专项资金' } })
    fireEvent.change(within(classify).getByLabelText('标签'), { target: { value: '申报，绩效,申报' } })
    fireEvent.click(within(classify).getByRole('button', { name: '保存分类' }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(b.callbacks.classify).toHaveBeenCalledWith({ id: documentId, category: '专项资金', tags: ['申报', '绩效'] })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 支出标准' }))
    fireEvent.click(screen.getByRole('button', { name: '用所选资料构建 Wiki（1）' }))
    const wikiDialog = screen.getByRole('dialog', { name: '让智能体构建 Wiki' })
    fireEvent.change(within(wikiDialog).getByLabelText('整理要求（可选）'), { target: { value: '提取申报流程' } })
    fireEvent.click(within(wikiDialog).getByRole('button', { name: '开始整理' }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(b.callbacks.buildWiki).toHaveBeenCalledWith({ documentIds: [documentId], instruction: '提取申报流程' })
  })

  it('expands OCR evidence and highlights uncertain text at its original position', async () => {
    const original = { ...document, status: 'ready', ocr: { engine: 'paddle', pages: 1, reviewPages: 1, vision: true, unscored: false } } as const
    bench({ detail: { ...detail, document: original, content: '350元', ocrPages: [
      { page: 1, width: 900, height: 400, issue: 'uncertain', tableRows: 0,
        blocks: [{ start: 0, end: 4, x: 2, y: 3, width: 40, height: 15, confidence: 0.62, suspect: true }] },
    ] }, result: { total: 1, items: [original] } })
    fireEvent.click(screen.getByText(/PaddleOCR 识别了 1 页/u))
    fireEvent.click(await screen.findByText(/第 1 页 · 1 个文本框/u))
    expect((await screen.findByText(/置信度 62%/u)).textContent).toContain('(2, 3)')
    expect(screen.getByText('350元', { selector: 'mark' })).toBeTruthy()
  })

  it('keeps unscored OCR table cells attached to their page while paging through results', async () => {
    const ocr = { engine: 'windows', pages: 2, reviewPages: 1, vision: false, unscored: true } as const
    const original = { ...document, status: 'ready', ocr } as const
    const blocks = Array.from({ length: 41 }, (_, index) => ({ start: index * 5, end: index * 5 + 4, x: 4, y: index * 20,
      width: 30, height: 16, tableRow: index + 1, tableColumn: 2 }))
    const source = { ...detail, document: original, content: '350元\n'.repeat(blocks.length),
      ocrPages: [{ page: 1, width: 900, height: 900, tableRows: 41, blocks },
        { page: 2, width: 900, height: 900, tableRows: 0, issue: 'empty' as const, blocks: [] }] }
    const b = bench({ detail: source })
    fireEvent.click(screen.getByText(/Windows OCR 识别了 2 页/u))
    expect(screen.getByText(zh.ocrNoScore)).toBeTruthy()
    const first = await screen.findByText(/第 1 页 · 41 个文本框/u)
    fireEvent.click(first)
    fireEvent.click(await screen.findByRole('button', { name: zh.ocrMore }))
    expect(screen.getByText(/第 41 行第 2 列/u)).toBeTruthy()
    fireEvent.click(screen.getByText(/第 2 页 · 0 个文本框/u))
    expect(await screen.findByText(zh.ocrEmpty)).toBeTruthy()
    await waitFor(() => { expect(screen.queryByText(/第 41 行第 2 列/u)).toBeNull() })
    fireEvent.click(first)
    expect(await screen.findByRole('button', { name: zh.ocrMore })).toBeTruthy()
    fireEvent.click(first)
    await waitFor(() => { expect(screen.queryByRole('button', { name: zh.ocrMore })).toBeNull() })
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { ...source,
      document: { ...original, ocr: { ...ocr, unscored: false, engine: 'rapid' } } } }) })
    expect(screen.getByText(/RapidOCR 识别了 2 页/u)).toBeTruthy()
    expect(screen.queryByText(zh.ocrNoScore)).toBeNull()
  })

  it('looks up exact recorded numbers independently of keyword modes and offers full-text recovery', () => {
    const b = bench({ request: { query: '示财〔2099〕17号', mode: 'any', collectionId } })
    fireEvent.change(screen.getByLabelText(zh.searchField), { target: { value: 'number' } })
    const request = { query: '示财〔2099〕17号', field: 'number' as const, collectionId, offset: 0 }
    expect(b.callbacks.search).toHaveBeenLastCalledWith(request)
    act(() => { b.state.set({ ...b.state.getSnapshot(), request, result: { items: [], total: 0 } }) })
    expect(screen.getByText(zh.numberHelp)).toBeTruthy()
    expect(screen.queryByLabelText(zh.queryMode)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh.searchAllFields }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ ...request, field: 'all' })
  })

  it('shows global text status counts, restarts filtered results and offers direct ways out of incomplete searches', () => {
    const b = bench({ request: { query: '年度 评审', collectionId, cursor: 'old' as KnowledgeCursor, field: 'title', category: '申报' },
      result: { items: [], total: 0, outcome: 'incomplete', qualityCounts: { readable: 32, review: 4, unavailable: 8 },
        coverage: { documents: 90, ready: 81, warned: 4, unparsed: 8, unsupported: 0, failed: 1 } } })
    const groups = within(screen.getByRole('group', { name: zh.qualityGroup }))
    expect(groups.getByRole('button', { name: '全部 44' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(groups.getByRole('button', { name: '需核对 4' }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '年度 评审', collectionId, field: 'title', category: '申报', quality: 'review', offset: 0 })
    fireEvent.click(screen.getByRole('button', { name: zh.searchAllFields }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '年度 评审', collectionId, field: 'all', category: '申报', offset: 0 })
    fireEvent.click(screen.getByRole('button', { name: zh.searchAnyWords }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '年度 评审', collectionId, field: 'title', category: '申报', mode: 'any', offset: 0 })
    fireEvent.click(screen.getByRole('button', { name: zh.showUnavailable }))
    expect(b.callbacks.search).toHaveBeenLastCalledWith({ query: '', collectionId, field: 'title', category: '申报', quality: 'unavailable', offset: 0 })
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('')
  })

  it('compares selected sources from different pages and sends only the retained documents', () => {
    const b = bench({ request: { query: '支出', collectionId },
      result: { items: [{ ...document, matchedBy: 'title', excerpt: '无关首页内容' }], total: 2 } })
    expect(screen.getByText(zh.matchedTitle)).toBeTruthy()
    expect(screen.queryByText('无关首页内容')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 支出标准' }))
    act(() => { b.state.set({ ...b.state.getSnapshot(), result: { items: [wiki], total: 2 } }) })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 预算编制' }))
    fireEvent.click(screen.getByText('已选择 2 份资料'))
    const selected = within(screen.getByRole('region', { name: zh.selectionReview }))
    expect(selected.getByText(/raw\/支出标准\.pdf/u)).toBeTruthy()
    fireEvent.click(selected.getByRole('button', { name: '核对 支出标准' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(documentId)
    fireEvent.click(selected.getByRole('button', { name: '从已选资料移除 支出标准' }))
    expect(selected.queryByText('支出标准')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh.askSelection }))
    fireEvent.change(screen.getByLabelText(zh.askQuestion), { target: { value: '请比较条件' } })
    fireEvent.click(screen.getByRole('button', { name: zh.askSubmit }))
    expect(b.callbacks.askKnowledge).toHaveBeenCalledWith({ question: '请比较条件', collectionId, documentIds: [otherId] })
  })

  it('shows recorded numbers and metadata matches without treating them as evidence in the body', () => {
    const policy = { documentNumber: '示财〔2099〕17号', issueDate: '2099年3月1日', issuer: '示例机关', validity: '试行' }
    const b = bench({ result: { items: [{ ...document, policy, matchedBy: 'policy' }, { ...wiki, matchedBy: 'metadata' }], total: 2 } })
    expect(screen.getByText(zh.matchedPolicy)).toBeTruthy()
    expect(screen.getByText(zh.matchedMetadata)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 支出标准' }))
    fireEvent.click(screen.getByText('已选择 1 份资料'))
    expect(screen.getByText(/示例机关 · 2099年3月1日 · 试行/u)).toBeTruthy()
    const match = { heading: '例外', line: 2, endLine: 2, column: 1, excerpt: '另行规定', highlights: [], excerptColumn: 1 }
    act(() => { b.state.set({ ...b.state.getSnapshot(), result: { items: [{ ...wiki, match }], total: 1 } }) })
    expect(screen.getByText('例外')).toBeTruthy()
  })

  it('refuses shifted, missing and partial numeric excerpts, and returns to the preceding source', () => {
    const source = { ...detail, content: '总额 12.5 元。\n## 说明\n仅作示例。' }
    const b = bench({ detail: source, location: { line: 1, excerpt: '12' },
      previousDocuments: [{ id: otherId, title: wiki.title, location: { line: 6 } }] })
    const evidence = within(screen.getByRole('region', { name: zh.sourceEvidence }))
    expect(evidence.queryByRole('button', { name: zh.copyCitation })).toBeNull()
    for (const location of [{ line: 1, excerpt: '100元' }, { line: 4 }, { line: 1, excerpt: '总额', excerptColumn: 1 },
      { line: 1, excerpt: '12', excerptColumn: 2, clipped: true as const },
      { line: 1, excerpt: '2.5 元。', excerptColumn: 5, clipped: true as const },
      { line: 1, excerpt: '总额 12', excerptColumn: 1, clipped: true as const }]) {
      act(() => { b.state.set({ ...b.state.getSnapshot(), location }) })
      expect(screen.getByText(zh.evidenceUnavailable)).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: zh.readFullText }))
    expect(globalThis.document.activeElement).toBe(screen.getByRole('region', { name: zh.readFullText }))
    act(() => { b.state.set({ ...b.state.getSnapshot(), location: { line: 1, heading: document.title } }) })
    expect(screen.getByText('第 1 行')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh.readFullText }))
    expect(globalThis.document.activeElement?.textContent).toBe('总额 12.5 元。')
    fireEvent.click(screen.getByRole('button', { name: zh.backToPassage }))
    fireEvent.click(screen.getByRole('button', { name: '返回「预算编制」' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(otherId, { line: 6 })
    act(() => { b.state.set({ ...b.state.getSnapshot(), previousDocuments: [{ id: otherId, title: wiki.title, location: null }] }) })
    fireEvent.click(screen.getByRole('button', { name: '返回「预算编制」' }))
    expect(b.callbacks.select).toHaveBeenLastCalledWith(otherId, undefined)
  })

  it('checks and copies only the selected passage, and disables copying after a document revision', async () => {
    const file = { ...document, status: 'ready' } as const
    const match = { page: 1, line: 2, endLine: 2, column: 1, excerpt: '甲条款', excerptColumn: 1,
      highlights: [{ start: 0, end: 1 }], partial: true } as const
    const next = { ...match, page: 5, line: 6, endLine: 6, excerpt: '乙条款', clipped: true, column: 3, excerptColumn: 3 } as const
    const location = { ...match, sourceUpdatedAt: file.updatedAt, additionalMatches: [next] }
    const revised = { ...detail, document: file, content: '## Page 1\n甲条款\n补充说明\n## Page 5\n例外条件\n附录乙条款后文\n表尾' }
    const b = bench({ result: { items: [{ ...file, match, additionalMatches: [next] }], total: 1 } })
    expect(b.view.container.querySelector('mark')?.textContent).toBe('甲')
    fireEvent.click(screen.getByRole('button', { name: '查看 支出标准' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(documentId, location)
    act(() => { b.state.set({ ...b.state.getSnapshot(), location, detail: revised }) })
    const evidence = within(screen.getByRole('region', { name: zh.sourceEvidence }))
    expect(evidence.getByText(zh.partialHint)).toBeTruthy()
    expect(evidence.queryByText('例外条件')).toBeNull()
    fireEvent.click(evidence.getByRole('button', { name: zh.nextMatch }))
    expect(evidence.getByText(zh.clippedHint)).toBeTruthy()
    expect(evidence.getByText('第 5 页 · 第 6 行 · 第 3 列')).toBeTruthy()
    fireEvent.click(evidence.getByRole('button', { name: zh.showContext }))
    expect(evidence.getByText(/例外条件/u)).toBeTruthy()
    fireEvent.click(evidence.getByRole('button', { name: zh.hideContext }))
    expect(evidence.queryByText(/例外条件/u)).toBeNull()
    fireEvent.click(evidence.getByRole('button', { name: zh.readFullText }))
    expect(globalThis.document.activeElement?.textContent).toBe('乙条款')
    fireEvent.click(screen.getByRole('button', { name: zh.backToPassage }))
    expect(evidence.getByText('第 5 页 · 第 6 行 · 第 3 列')).toBeTruthy()
    fireEvent.click(evidence.getByRole('button', { name: zh.copyCitation }))
    expect((await evidence.findByRole<HTMLTextAreaElement>('textbox')).value)
      .toBe('支出标准 · 第 5 页 · 第 6 行 · 第 3 列\nraw/支出标准.pdf\n\n乙条款')
    fireEvent.click(evidence.getByRole('button', { name: zh.previousMatch }))
    expect(evidence.queryByRole('textbox')).toBeNull()
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { ...revised, document: { ...file, updatedAt: '2099-01-01' } } }) })
    expect(evidence.queryByRole('button', { name: zh.copyCitation })).toBeNull()
    expect(evidence.getByText(zh.evidenceUnavailable)).toBeTruthy()
  })

  it('opens a search match at the extracted passage and gives a selectable citation when clipboard access fails', async () => {
    const file = { ...document, status: 'ready' } as const
    const content = '# 附件\n## Page 5\n示例条款一。\n示例条款二。\n附注。'
    const match = { page: 5, heading: 'Page 5', line: 3, endLine: 4, column: 1, excerptColumn: 1,
      highlights: [], excerpt: '示例条款一。\n示例条款二。' }
    const revised = { ...detail, document: file, content, policy: { documentNumber: '示财〔2099〕12号', issuer: '示例财政局' } }
    const b = bench({ result: { items: [{ ...file, match }], total: 1 } })
    fireEvent.click(screen.getByRole('button', { name: '查看 支出标准' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(documentId, { ...match, sourceUpdatedAt: file.updatedAt })
    act(() => { b.state.set({ ...b.state.getSnapshot(), selectedId: documentId, location: match, detail: revised }) })

    const evidence = within(screen.getByRole('region', { name: '原文定位' }))
    expect(evidence.getByText('第 5 页 · 第 3–4 行')).toBeTruthy()
    expect(evidence.getByText(/示例条款一/u).textContent).toBe('示例条款一。\n示例条款二。')
    expect(globalThis.document.activeElement).toBe(evidence.getByRole('heading'))
    expect(screen.getByText('示例财政局')).toBeTruthy()
    expect(screen.getByText('未提取或原文未载明')).toBeTruthy()

    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'))
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const expected = '支出标准 · 示财〔2099〕12号 · 第 5 页 · 第 3–4 行\nraw/支出标准.pdf\n\n示例条款一。\n示例条款二。'
    try {
      fireEvent.click(evidence.getByRole('button', { name: '复制引用' }))
      expect((await evidence.findByRole('status')).textContent).toBe('已复制')
      expect(writeText).toHaveBeenCalledWith(expected)
      fireEvent.click(evidence.getByRole('button', { name: '复制引用' }))
      const manual = await evidence.findByRole<HTMLTextAreaElement>('textbox')
      expect(manual.value).toBe(expected)
      expect(manual.selectionEnd).toBe(expected.length)
      fireEvent.click(evidence.getByRole('button', { name: '阅读全文' }))
      const full = screen.getByRole('region', { name: '阅读全文' })
      expect(full.textContent).toBe(content)
      expect(globalThis.document.activeElement).toBe(full.querySelector('mark'))
      expect(globalThis.document.activeElement?.textContent).toBe(match.excerpt)
      fireEvent.click(screen.getByRole('button', { name: zh.backToPassage }))
      expect(globalThis.document.activeElement).toBe(evidence.getByRole('heading'))

      act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { ...revised, content: content.replace('示例条款一', '修改后的条款') } }) })
      expect(evidence.queryByRole('button', { name: '复制引用' })).toBeNull()
      expect(evidence.getByText('这个位置在当前正文中已不可用。请重新检索或体检。')).toBeTruthy()
    } finally {
      if (original === undefined) Reflect.deleteProperty(navigator, 'clipboard')
      else Object.defineProperty(navigator, 'clipboard', original)
    }
  })

  it('flags stale Wiki text and opens only resolved originals with a matching excerpt', async () => {
    const original = { ...document, status: 'ready', quality: 'review', error: 'truncated' } as const
    const stale = { ...wiki, quality: 'review', wikiNeedsReview: true } as const
    const b = bench({ detail: { document: stale, links: [original], backlinks: [],
      content: '# 测试\n\n## 原文证据\n\n〔1〕 [[policy-a]] 第 2 行\n\n    350 元\n\n〔2〕 [[unknown]] 第 1 行\n\n    500 元' },
    result: { total: 2, items: [stale, original] } })
    expect(screen.getByText(zh.wikiNeedsReview)).toBeTruthy()
    expect(screen.getByText(zh.parseWarning)).toBeTruthy()
    expect(screen.getByText(zh.wikiReviewHint)).toBeTruthy()
    const location = { line: 2, endLine: 2, excerpt: '350 元' }
    fireEvent.click(screen.getByRole('button', { name: '核对「支出标准」第 2 行' }))
    expect(b.callbacks.select).toHaveBeenCalledWith(documentId, location)
    act(() => { b.state.set({ ...b.state.getSnapshot(), location, detail: { ...detail, document: original, content: '说明\n限额 1350 元' } }) })
    expect(screen.getByText(zh.evidenceUnavailable)).toBeTruthy()
    expect(screen.queryByRole('button', { name: zh.copyCitation })).toBeNull()
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { ...detail, document: original, content: '说明\n限额 350 元，另有 350 元' } }) })
    expect(screen.queryByRole('button', { name: zh.copyCitation })).toBeNull()
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { ...detail, document: original, content: '说明\n限额 350 元，其他费用另计' } }) })
    fireEvent.click(screen.getByRole('button', { name: zh.copyCitation }))
    const evidence = within(screen.getByRole('region', { name: zh.sourceEvidence }))
    expect((await evidence.findByRole<HTMLTextAreaElement>('textbox')).value)
      .toBe('支出标准 · 第 2 行 · 第 4 列\nraw/支出标准.pdf\n\n350 元')
  })

  it('opens multi-line Wiki citations and distinguishes unresolved reference reasons from verified sources', () => {
    const original = { ...document, status: 'ready' as const }
    const b = bench({ detail: { document: wiki, content: '# 条款\n[[支出标准]]', links: [original], backlinks: [],
      unresolvedLinks: ['旧版', '附件', '路径', '语法'], referenceIssues: [
        { target: '旧版', reason: 'missing', line: 7 }, { target: '附件', reason: 'ambiguous' },
        { target: '路径', reason: 'outside' }, { target: '语法', reason: 'invalid' },
      ] } })
    expect(screen.queryByText(zh.locatedEvidence)).toBeNull()
    expect(screen.getByText('旧版 · 目标尚未收录 · 第 7 行')).toBeTruthy()
    expect(screen.getByText('附件 · ' + zh.referenceAmbiguous)).toBeTruthy()
    expect(screen.getByText('路径 · ' + zh.referenceOutside)).toBeTruthy()
    expect(screen.getByText('语法 · ' + zh.referenceInvalid)).toBeTruthy()
    const content = '# 示例\n## 原文证据\n\n〔1〕 [[policy-a]] 第 2–3 行，PDF 第 3 页\n\n    住宿费\n    每晚 350 元'
      + '\n\n〔2〕 [[policy-a]] 第 4–5 行\n\n    缺少一行'
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { document: wiki, content, links: [original], backlinks: [] } }) })
    fireEvent.click(screen.getByRole('button', { name: '核对「支出标准」第 2–3 行' }))
    const location = { page: 3, line: 2, endLine: 3, excerpt: '住宿费\n每晚 350 元' }
    expect(b.callbacks.select).toHaveBeenCalledWith(documentId, location)
    expect(screen.queryByRole('button', { name: /核对.*第 4–5 行/u })).toBeNull()
    const source = { ...detail, document: original, content: '## Page 3\n住宿费\n每晚 350 元' }
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: source, location }) })
    expect(screen.getByText('第 3 页 · 第 2–3 行')).toBeTruthy()
    expect(screen.getByRole('button', { name: zh.copyCitation })).toBeTruthy()
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { ...source, content: '## Page 4\n住宿费\n每晚 350 元' } }) })
    expect(screen.queryByRole('button', { name: zh.copyCitation })).toBeNull()
    act(() => { b.state.set({ ...b.state.getSnapshot(), location: null,
      detail: { ...detail, document: { ...document, status: 'unsupported' } } }) })
    expect(screen.getByText(zh.unsupportedHint)).toBeTruthy()
  })

  it('renders safe Markdown and presents extraction failures without hiding the original', () => {
    const b = bench({ detail: {
      document: wiki, content: '# 标准\n\n<script>alert(1)</script>\n\n[坏链接](javascript:alert(1))',
      links: [], backlinks: [], unresolvedLinks: ['missing-policy'],
    } })
    expect(screen.getByRole('heading', { name: '标准' })).toBeTruthy()
    expect(b.view.container.querySelector('script')).toBeNull()
    expect(b.view.container.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(screen.getByRole('heading', { name: '未解析的引用' })).toBeTruthy()
    expect(screen.getByText('missing-policy')).toBeTruthy()
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { ...detail, document: { ...document, status: 'failed', error: 'PDF extraction failed' } } }) })
    expect(screen.getByText('PDF extraction failed')).toBeTruthy()
    expect(screen.getByRole('link', { name: '下载原文件' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看此资料的关联图谱' }))
    expect(b.callbacks.setView).toHaveBeenCalledWith('graph', documentId)
  })

  it('distinguishes visual review from completed curation when a mixed PDF also has text', async () => {
    const ingestion = { id: documentId, phase: 'completed', visual: true, updatedAt: document.updatedAt } as const
    const mixed = { ...document, status: 'ready', quality: 'review', error: 'Partial text' } as const
    const b = bench({ selectedId: documentId, detail: { ...detail, document: mixed, ingestion },
      result: { total: 1, items: [{ ...mixed, ingestion, curationState: 'unorganized' }] } })
    expect(screen.getByText(zh.visualReview)).toBeTruthy()
    expect(screen.getByText(zh.visualWikiHint)).toBeTruthy()
    b.callbacks.organizationTasks.mockResolvedValue({ total: 1, nextOffset: null,
      items: [{ document: mixed, ingestion, phase: 'pending', state: 'unorganized' }],
      summary: { total: 1, pending: 1, organized: 0, queued: 0, running: 0, failed: 0, unavailable: 0, draft: 0, imported: 0 } })
    fireEvent.click(screen.getByRole('button', { name: '整编中心' }))
    expect(await screen.findByText(zh.visualReview)).toBeTruthy()
  })

  it('shows the recognized-content Wiki for a visually organized source', () => {
    const image = { ...document, status: 'unsupported', curationState: 'unavailable',
      ingestion: { id: documentId, phase: 'completed', updatedAt: document.updatedAt } } as const
    bench({ catalog: { ...catalog, autoOrganizeUploads: true }, selectedId: documentId,
      detail: { ...detail, document: image, ingestion: image.ingestion },
      result: { items: [image, wiki], total: 2 } })
    expect(screen.getByText('图像识别待复核')).toBeTruthy()
    expect(screen.getByText(zh.visualWikiHint)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '上传资料' }))
    const dialog = within(screen.getByRole('dialog', { name: '上传原始资料' }))
    expect(dialog.getByRole('button', { name: '上传并整编' })).toBeTruthy()
    expect(dialog.getByText(/识别支持的图片和扫描页/)).toBeTruthy()
  })

  it('renders the sidebar icon at the requested size', () => {
    const view = render(<KnowledgePanelIcon size={20} />)
    expect(view.container.querySelector('svg')?.getAttribute('width')).toBe('20')
  })

  it('preserves Markdown frontmatter as collapsible properties beside the rendered body', () => {
    const header = '---\r\ntitle: 支出标准\r\ncategory: 部门预算\r\nissuer: 浙江省财政厅\r\n---\r\n'
    const b = bench({ detail: { document: wiki, content: `${header}# 标准正文\n\n适用范围。`, links: [], backlinks: [] } })
    expect(screen.getByRole('heading', { level: 1, name: '标准正文' })).toBeTruthy()
    const properties = screen.getByText('文档属性').closest('details')
    expect(properties?.open).toBe(false)
    expect(properties?.querySelector('pre')?.textContent).toBe(header)
    expect(b.view.container.querySelector('h2')?.textContent).not.toContain('category:')
    act(() => { b.state.set({ ...b.state.getSnapshot(), detail: { document: wiki, content: '---\n未闭合属性\n\n# 保留正文', links: [], backlinks: [] } }) })
    expect(screen.queryByText('文档属性')).toBeNull()
    expect(screen.getByText('未闭合属性')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: '保留正文' })).toBeTruthy()
  })
})
