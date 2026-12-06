// @vitest-environment jsdom
/** Keyboard-accessible graph explorer behavior with its canvas transport substituted. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { CollectionId, KnowledgeGraph as Graph, KnowledgeId } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { KnowledgeGraph } from '../src/client/KnowledgeGraph.tsx'
import { zh } from '../src/client/locales.ts'

const commands = vi.hoisted(() => ({
  container: vi.fn(), failed: false, fit: vi.fn(), zoom: vi.fn(), center: vi.fn(), pan: vi.fn(),
}))
const canvasInput = vi.hoisted(() => vi.fn())
vi.mock('../src/client/graph-canvas.ts', () => ({
  useKnowledgeGraphCanvas: (input: unknown) => { canvasInput(input); return commands },
}))

const collectionId = 'example' as CollectionId
const documents = Array.from({ length: 18 }, (_, index) => ({
  id: String(index + 1) as KnowledgeId,
  title: '样本 ' + String(index + 1).padStart(2, '0'),
  collectionId, kind: index === 0 ? 'wiki' as const : 'source' as const, category: index === 17 ? '决算' : '预算',
}))
const graph: Graph = { nodes: documents, edges: [
  { source: documents[0]!.id, target: documents[1]!.id, kind: 'source' },
  { source: documents[2]!.id, target: documents[0]!.id, kind: 'link' },
], truncated: false }

function explorer(overrides: Partial<ComponentProps<typeof KnowledgeGraph>> = {}) {
  const props = {
    graph, loading: false, failure: null, focus: null, options: {},
    setOptions: vi.fn(), focusGraph: vi.fn(), openDocument: vi.fn(), retry: vi.fn(),
    t: makeTranslate(zh) as ComponentProps<typeof KnowledgeGraph>['t'],
    ...overrides,
  }
  return { ...render(<KnowledgeGraph {...props} />), props }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('graph workspace', () => {
  it('mounts only one list page and resets paging when finding a node', () => {
    explorer()
    const list = within(screen.getByRole('region', { name: '图谱中的资料' }))
    expect(list.getAllByRole('listitem')).toHaveLength(8)
    expect(list.getByText('1–8 / 18')).toBeTruthy()
    fireEvent.click(list.getByRole('button', { name: '下一页' }))
    expect(list.getByText('9–16 / 18')).toBeTruthy()
    expect(list.queryByRole('button', { name: /样本 01/u })).toBeNull()
    fireEvent.change(list.getByRole('searchbox'), { target: { value: '决算' } })
    expect(list.getAllByRole('listitem')).toHaveLength(1)
    expect(list.getByRole('button', { name: /样本 18/u })).toBeTruthy()
    fireEvent.change(list.getByRole('searchbox'), { target: { value: '不存在' } })
    expect(list.getByText('当前图谱中没有匹配资料。')).toBeTruthy()
    fireEvent.change(list.getByRole('searchbox'), { target: { value: '' } })
    expect(list.getByText('1–8 / 18')).toBeTruthy()
  })

  it('inspects directional relationships without opening the document, then exposes explicit focus and open actions', () => {
    const focusGraph = vi.fn()
    const openDocument = vi.fn()
    const view = explorer({ focusGraph, openDocument })
    fireEvent.click(screen.getByRole('button', { name: /样本 01/u }))
    const inspector = within(screen.getByRole('region', { name: '关系详情' }))
    expect(inspector.getByText('此资料引用 · 来源引用')).toBeTruthy()
    expect(inspector.getByText('引用此资料 · Wiki 链接')).toBeTruthy()
    expect(openDocument).not.toHaveBeenCalled()
    expect(commands.center).toHaveBeenCalledWith(documents[0]!.id)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '关系详情' }))
    fireEvent.click(inspector.getByRole('button', { name: '打开资料' }))
    expect(openDocument).toHaveBeenCalledWith(documents[0]!.id)
    fireEvent.click(inspector.getByRole('button', { name: '聚焦关联' }))
    expect(focusGraph).toHaveBeenCalledWith(documents[0]!.id)

    view.rerender(<KnowledgeGraph {...view.props} focus={documents[0]!.id} />)
    fireEvent.change(screen.getByRole('combobox', { name: '关联深度' }), { target: { value: '2' } })
    expect(view.props.setOptions).toHaveBeenCalledWith({ depth: 2 })
    fireEvent.change(screen.getByRole('combobox', { name: '关系方向' }), { target: { value: 'incoming' } })
    expect(view.props.setOptions).toHaveBeenCalledWith({ direction: 'incoming' })
    fireEvent.click(screen.getByRole('button', { name: '查看整个范围' }))
    expect(focusGraph).toHaveBeenLastCalledWith(null)
  })

  it('keeps the previous canvas until the focused response arrives and clears a reset scope', () => {
    const view = explorer()
    const focus = documents[0]!.id
    view.rerender(<KnowledgeGraph {...view.props} focus={focus} loading />)
    expect(canvasInput).toHaveBeenLastCalledWith(expect.objectContaining({ graph: null, focus }))
    view.rerender(<KnowledgeGraph {...view.props} focus={focus} failure="offline" />)
    expect(canvasInput).toHaveBeenLastCalledWith(expect.objectContaining({ graph: null, focus }))
    view.rerender(<KnowledgeGraph {...view.props} focus={focus} />)
    expect(canvasInput).toHaveBeenLastCalledWith(expect.objectContaining({ graph, focus }))
    view.rerender(<KnowledgeGraph {...view.props} graph={null} loading />)
    expect(canvasInput).toHaveBeenLastCalledWith(expect.objectContaining({
      graph: { nodes: [], edges: [], truncated: false }, focus: null,
    }))
  })
})
