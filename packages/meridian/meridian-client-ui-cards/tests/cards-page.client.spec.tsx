// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { CardDef, CardSummary, RunRecord } from '@deepseek-ai/dsh-meridian-cards/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CardsPage, type CardsPageProps } from '../src/client/CardsPage.tsx'
import { CardsPanelIcon } from '../src/client/CardsPanelIcon.tsx'
import { createCardsStore, type CardsState } from '../src/client/cards-store.ts'
import { readFileDrafts } from '../src/client/form.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh) as CardsPageProps['t']

const summary: CardSummary = {
  id: 'gongwen', title: '公文写作', description: '写公文', icon: '📝', kind: 'form', fields: [], hasContract: true,
  recommendedTier: 'V4',
}

const plain: CardSummary = { id: 'plain', title: '素卡', description: '', icon: '□', kind: 'form', fields: [], hasContract: false }

const card: CardDef = {
  id: 'gongwen',
  title: '公文写作',
  description: '写公文',
  icon: '📝',
  kind: 'form',
  fields: [
    { key: 'doc_type', label: '文种', type: 'select', required: true, options: ['通知', '请示'] },
    { key: 'subject', label: '主题', type: 'text', required: true, placeholder: '一句话' },
    { key: 'points', label: '要点', type: 'textarea', required: false },
    { key: 'workdir', label: '目录', type: 'dir', required: false },
    { key: 'extra', label: '补充', type: 'text', required: false },
    { key: 'mode', label: '模式', type: 'select', required: false },
    { key: 'materials', label: '材料', type: 'files', required: true },
    { key: 'cover', label: '封面', type: 'file', required: false },
  ],
  promptTemplate: 'x',
}

const NOW = Date.parse('2026-09-18T12:00:00.000Z')
const MIN = 60_000
const DAY = 86_400_000

function runAt(runId: string, offset: number, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId, cardId: 'gongwen', cardTitle: '公文写作', sessionId: `meridian-${runId}` as SessionId, cwd: `/runs/${runId}`,
    status: 'running', attempts: 0, createdAt: new Date(NOW - offset).toISOString(), ...overrides,
  }
}

function renderPage(state: Partial<CardsState> = {}) {
  const store = createCardsStore().create()
  store.store.update((draft) => { Object.assign(draft, state) })
  const face = {
    ensure: vi.fn(), refresh: vi.fn(), select: vi.fn(), submit: vi.fn(), refreshRuns: vi.fn(), openRun: vi.fn(),
  }
  const props = {
    t, ...face, useStore: bindSnapshotSelector(store), actions: store.actions,
  } as unknown as CardsPageProps
  const view = render(<CardsPage {...props} />)
  return { store, face, view }
}

describe('CardsPage list', () => {
  it('asks for the cards once and renders loading, empty, failure, and card tiles', () => {
    const { face, store } = renderPage({ status: 'loading' })
    expect(face.ensure).toHaveBeenCalledOnce()
    expect(screen.getByText('正在读取卡片…')).toBeTruthy()
    act(() => { store.actions.loaded([]) })
    expect(screen.getByText('还没有可用的卡片。')).toBeTruthy()
    act(() => { store.actions.loadFailed('断线') })
    expect(screen.getByRole('alert').textContent).toContain('无法读取卡片：断线')
    fireEvent.click(screen.getByText('重试'))
    fireEvent.click(screen.getByLabelText('刷新'))
    expect(face.refresh).toHaveBeenCalledTimes(2)
    act(() => { store.actions.loaded([summary, plain]) })
    expect(screen.getByText('推荐模型：V4')).toBeTruthy()
    expect(screen.getAllByText('有输出契约')).toHaveLength(1)
    fireEvent.click(screen.getByLabelText('打开 公文写作'))
    expect(face.select).toHaveBeenCalledWith('gongwen')
  })
})

describe('CardsPage form', () => {
  it('shows the definition read state and its failure', () => {
    const { store } = renderPage({ selectedCardId: 'gongwen' })
    expect(screen.getByText('正在读取卡片定义…')).toBeTruthy()
    act(() => { store.actions.cardLoadFailed('gongwen', '没了') })
    expect(screen.getByRole('alert').textContent).toContain('无法读取卡片定义：没了')
    fireEvent.click(screen.getByText('返回卡片列表'))
    expect(store.getSnapshot().selectedCardId).toBeNull()
  })

  it('edits every field kind, blocks a submit with missing fields, then submits the draft', async () => {
    const { store, face } = renderPage({ selectedCardId: 'gongwen' })
    act(() => { store.actions.cardLoaded(card) })
    expect(screen.getAllByText('必填')).toHaveLength(3)
    fireEvent.submit(screen.getByText('开始运行').closest('form')!)
    expect(face.submit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('请填写必填项：主题, 材料')

    const select = screen.getByLabelText<HTMLSelectElement>(/文种/u)
    fireEvent.change(select, { target: { value: '请示' } })
    fireEvent.change(screen.getByLabelText(/主题/u), { target: { value: '年度总结' } })
    fireEvent.change(screen.getByLabelText(/要点/u), { target: { value: '一二三' } })
    expect(screen.getByLabelText<HTMLInputElement>(/目录/u).placeholder).toBe('目录的绝对路径')
    fireEvent.change(screen.getByLabelText(/目录/u), { target: { value: 'D:/work' } })
    expect(screen.getByLabelText<HTMLInputElement>(/补充/u).placeholder).toBe('')
    expect(screen.getByLabelText<HTMLSelectElement>(/模式/u).options).toHaveLength(1)
    expect(store.getSnapshot().values).toEqual({ doc_type: '请示', subject: '年度总结', points: '一二三', workdir: 'D:/work', extra: '', mode: '' })

    expect(screen.getAllByText('未选择文件')).toHaveLength(2)
    const files = screen.getByLabelText(/材料/u) as HTMLInputElement
    expect(files.multiple).toBe(true)
    expect(screen.getByLabelText<HTMLInputElement>(/封面/u).multiple).toBe(false)
    fireEvent.change(files, { target: { files: [new File(['AB'], 'a.docx'), new File([], 'empty.txt')] } })
    await waitFor(() => { expect(store.getSnapshot().files['materials']).toHaveLength(2) })
    expect(store.getSnapshot().files['materials']).toEqual([{ name: 'a.docx', data: 'QUI=' }, { name: 'empty.txt', data: '' }])
    expect(screen.getByText('a.docx, empty.txt')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/封面/u), { target: { files: null } })

    fireEvent.submit(screen.getByText('开始运行').closest('form')!)
    expect(face.submit).toHaveBeenCalledWith('gongwen', store.getSnapshot().values, store.getSnapshot().files)
    act(() => { store.actions.submitting() })
    expect(screen.getByText('正在开始…').closest('button')?.disabled).toBe(true)
    act(() => { store.actions.submitFailed('拒绝') })
    expect(screen.getByRole('alert').textContent).toContain('无法开始运行：拒绝')
  })

  it('renders array values joined and keeps a chosen select value', () => {
    const { store } = renderPage({ selectedCardId: 'gongwen' })
    act(() => { store.actions.cardLoaded(card) })
    act(() => { store.actions.setValue('subject', ['a', 'b']) })
    expect(screen.getByLabelText<HTMLInputElement>(/主题/u).value).toBe('a, b')
    expect(screen.queryAllByText('请选择')).toHaveLength(1)
    act(() => { store.actions.setValue('doc_type', '') })
    expect(screen.queryAllByText('请选择')).toHaveLength(2)
    act(() => { store.store.update((draft) => { draft.values = {} }) })
    expect(screen.getByLabelText<HTMLTextAreaElement>(/要点/u).value).toBe('')
  })

  it('renders the sidebar glyph at the requested size', () => {
    const { container } = render(<CardsPanelIcon {...({ size: 20 } as unknown as Parameters<typeof CardsPanelIcon>[0])} />)
    expect(container.querySelector('svg')).toBeTruthy()
  })
})

describe('CardsPage run history', () => {
  it('renders every status, relative time unit, correction count, error, and the open action', () => {
    const runs: RunRecord[] = [
      runAt('a', 10_000),
      runAt('b', 5 * MIN, { status: 'succeeded', attempts: 1 }),
      runAt('c', 3 * 3_600_000, { status: 'failed', error: '炸了' }),
      runAt('d', 2 * DAY, { status: 'cancelled' }),
      runAt('e', 45 * DAY, { status: 'interrupted' }),
      runAt('f', 800 * DAY, { status: 'incomplete-output' }),
    ]
    const { face } = renderPage({ runs, runsAt: NOW })
    for (const label of ['运行中', '已完成', '失败', '已取消', '已中断', '输出不完整']) expect(screen.getByText(label)).toBeTruthy()
    for (const label of ['刚刚', '5 分钟前', '3 小时前', '2 天前', '1 个月前', '2 年前']) expect(screen.getByText(label)).toBeTruthy()
    expect(screen.getByText('已纠正 1 次')).toBeTruthy()
    expect(screen.getByText('错误：炸了')).toBeTruthy()
    fireEvent.click(screen.getAllByText('打开会话')[2]!)
    expect(face.openRun).toHaveBeenCalledWith('meridian-c')
    fireEvent.click(screen.getAllByText('刷新').at(-1)!)
    expect(face.refreshRuns).toHaveBeenCalledOnce()
  })

  it('shows the empty state and the read failure', () => {
    const { store } = renderPage()
    expect(screen.getByText('还没有运行记录。')).toBeTruthy()
    act(() => { store.actions.runsFailed('断线') })
    expect(screen.getByRole('alert').textContent).toContain('无法读取运行记录：断线')
    expect(screen.queryByText('还没有运行记录。')).toBeNull()
  })
})

describe('readFileDrafts', () => {
  it('yields an empty payload when the data URL carries no comma', async () => {
    const spy = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function readAsDataURL(this: FileReader) {
      Object.defineProperty(this, 'result', { value: 'data:' })
      this.dispatchEvent(new Event('load'))
    })
    try {
      await expect(readFileDrafts([new File(['x'], 'x.txt')])).resolves.toEqual([{ name: 'x.txt', data: '' }])
    } finally {
      spy.mockRestore()
    }
  })

  it('rejects with the reader error when one is set', async () => {
    const spy = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function readAsDataURL(this: FileReader) {
      Object.defineProperty(this, 'error', { value: new Error('disk gone') })
      this.dispatchEvent(new Event('error'))
    })
    try {
      await expect(readFileDrafts([new File(['x'], 'x.txt')])).rejects.toThrow('disk gone')
    } finally {
      spy.mockRestore()
    }
  })

  it('rejects when the reader fails', async () => {
    const spy = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function readAsDataURL(this: FileReader) {
      this.dispatchEvent(new Event('error'))
    })
    try {
      await expect(readFileDrafts([new File(['x'], 'x.txt')])).rejects.toThrow('could not read x.txt')
    } finally {
      spy.mockRestore()
    }
  })
})
