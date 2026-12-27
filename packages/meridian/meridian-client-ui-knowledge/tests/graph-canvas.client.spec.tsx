// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Core, CytoscapeOptions } from 'cytoscape'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CollectionId, KnowledgeGraph, KnowledgeGraphNode, KnowledgeId } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { useKnowledgeGraphCanvas } from '../src/client/graph-canvas.ts'
import * as layout from '../src/client/graph-layout.ts'

const engine = vi.hoisted(() => ({ instances: [] as Core[], unavailable: false }))
vi.mock('cytoscape', async (base) => {
  const { default: create } = await base<{ default: typeof import('cytoscape') }>()
  return { default: (options: CytoscapeOptions): Core => {
    if (engine.unavailable) throw new Error('Canvas is unavailable')
    const { container: _container, ...scene } = options
    const core = create({ ...scene, headless: true, styleEnabled: false })
    vi.spyOn(core, 'width').mockReturnValue(1000)
    vi.spyOn(core, 'height').mockReturnValue(700)
    engine.instances.push(core)
    return core
  } }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  engine.instances.length = 0
  engine.unavailable = false
})

function node(id: string): KnowledgeGraphNode {
  return { id: id as KnowledgeId, title: id, collectionId: 'fixture' as CollectionId, category: '', kind: 'source' }
}

const book = node('book')
const source = node('source')
const amendment = node('amendment')
const graph: KnowledgeGraph = { nodes: [book, source], edges: [{ source: book.id, target: source.id, kind: 'source' }], truncated: false }
const expanded: KnowledgeGraph = { nodes: [book, amendment, source], edges: [
  ...graph.edges, { source: amendment.id, target: book.id, kind: 'link' },
], truncated: false }
const empty: KnowledgeGraph = { nodes: [], edges: [], truncated: false }

function Canvas(props: Parameters<typeof useKnowledgeGraphCanvas>[0]) {
  const { container, failed, zoom, fit, center, pan } = useKnowledgeGraphCanvas(props)
  return <>
    <div ref={container} />
    <span>{failed ? 'Canvas unavailable' : 'Canvas available'}</span>
    <button type="button" onClick={() => { zoom(1.3) }}>Zoom</button>
    <button type="button" onClick={() => { center(book.id) }}>Center</button>
    <button type="button" onClick={fit}>Fit</button>
    <button type="button" onClick={() => { pan(40, 25) }}>Pan</button>
  </>
}

describe('knowledge graph canvas', () => {
  it('retains the graph and camera while selection and partial results change', () => {
    const select = vi.fn()
    const view = render(<Canvas graph={null} selected={null} focus={null} onSelect={select} />)
    const [core] = engine.instances
    expect(core).toBeDefined()
    view.rerender(<Canvas graph={graph} selected={null} focus={null} onSelect={select} />)
    const existing = core!.getElementById(book.id)
    const position = { ...existing.position() }
    core!.zoom(0.8).pan({ x: 500, y: 350 })
    const camera = { ...core!.pan() }
    view.rerender(<Canvas graph={expanded} selected={book.id} focus={null} onSelect={select} />)
    expect(engine.instances).toEqual([core])
    expect(core!.getElementById(book.id).same(existing)).toBe(true)
    expect(existing.position()).toEqual(position)
    expect(core!.zoom()).toBe(0.8)
    expect(core!.pan()).toEqual(camera)
    expect(core!.edges('.related')).toHaveLength(2)
    expect(existing.hasClass('active')).toBe(true)
    view.rerender(<Canvas graph={expanded} selected={source.id} focus={book.id} onSelect={select} />)
    expect(existing.position()).toEqual({ x: 0, y: 0 })
    expect(existing.hasClass('active')).toBe(false)
    expect(core!.getElementById(source.id).hasClass('active')).toBe(true)
    expect(core!.edges('.related')).toHaveLength(1)
    view.rerender(<Canvas graph={empty} selected={null} focus={null} onSelect={select} />)
    expect(core!.elements()).toHaveLength(0)
    view.unmount()
    expect(core!.destroyed()).toBe(true)
  })

  it('handles pointer and viewport actions through the current canvas', () => {
    const onSelect = vi.fn()
    const onOpen = vi.fn()
    render(<Canvas graph={graph} selected={book.id} focus={null} onSelect={onSelect} onOpen={onOpen} />)
    const core = engine.instances[0]!
    const element = core.getElementById(book.id)
    element.emit('tap')
    expect(onSelect).toHaveBeenCalledWith(book.id)
    element.emit('dbltap')
    expect(onOpen).toHaveBeenCalledWith(book.id)
    element.emit('mouseover')
    expect(element.hasClass('hovered')).toBe(true)
    element.emit('mouseout')
    expect(element.hasClass('hovered')).toBe(false)

    const zoom = core.zoom()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom' }))
    expect(core.zoom()).toBeGreaterThan(zoom)
    const pan = { ...core.pan() }
    fireEvent.click(screen.getByRole('button', { name: 'Pan' }))
    expect(core.pan()).toEqual({ x: pan.x + 40, y: pan.y + 25 })
    const center = vi.spyOn(core, 'center')
    const fit = vi.spyOn(core, 'fit')
    fireEvent.click(screen.getByRole('button', { name: 'Center' }))
    expect(center).toHaveBeenCalledWith(expect.objectContaining({ length: 1 }))
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(fit).toHaveBeenCalled()
  })

  it('fits added neighbors when expanding a focused graph', () => {
    const onSelect = vi.fn()
    const view = render(<Canvas graph={graph} selected={book.id} focus={book.id} onSelect={onSelect} />)
    const core = engine.instances[0]!
    const fit = vi.spyOn(core, 'fit')
    const originalPosition = { ...core.getElementById(book.id).position() }
    view.rerender(<Canvas graph={expanded} selected={book.id} focus={book.id} onSelect={onSelect} />)
    expect(fit).toHaveBeenCalledTimes(1)
    expect(core.getElementById(book.id).position()).toEqual(originalPosition)
  })

  it('reports canvas failures through its status and accepts viewport actions in the fallback', () => {
    engine.unavailable = true
    render(<Canvas graph={graph} selected={book.id} focus={null} onSelect={vi.fn()} />)
    expect(screen.getByText('Canvas unavailable')).toBeTruthy()
    for (const name of ['Zoom', 'Pan', 'Center', 'Fit']) fireEvent.click(screen.getByRole('button', { name }))
  })

  it('shortens crowded overview labels and restores a changed title when the scope narrows', () => {
    const title = '年度预算'.repeat(14)
    const many = { ...graph, nodes: [{ ...book, title }, source, ...Array.from({ length: 30 }, (_, i) => node('exhibit-' + String(i)))] }
    const view = render(<Canvas graph={many} selected={null} focus={null} onSelect={vi.fn()} />)
    const core = engine.instances[0]!
    const first = core.getElementById(book.id)
    expect(first.data('label')).toBe(title.slice(0, 48) + '…')
    expect(first.hasClass('overview-label')).toBe(false)
    view.rerender(<Canvas graph={graph} selected={null} focus={null} onSelect={vi.fn()} />)
    expect(first.data('label')).toBe(book.title)
    expect(first.hasClass('overview-label')).toBe(true)
    vi.spyOn(core, 'fit').mockReturnValue(core)
    core.zoom(0.75)
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(core.zoom()).toBe(0.75)
  })

  it('reports a missing position instead of placing a new document over a different node', () => {
    const positions = vi.spyOn(layout, 'knowledgeGraphPositions').mockReturnValueOnce(new Map())
    try {
      expect(() => render(<Canvas graph={graph} selected={null} focus={null} onSelect={vi.fn()} />))
        .toThrow('The graph layout has no position for a new document.')
    } finally {
      positions.mockRestore()
    }
  })

  it('coalesces canvas resizes, preserves visible focus and fits the overview on resize', () => {
    let notify: (() => void) | undefined
    const disconnect = vi.fn()
    const schedule = vi.fn<(callback: FrameRequestCallback) => number>().mockReturnValue(12)
    const cancel = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { notify = callback }
      observe() {}
      disconnect = disconnect
    })
    vi.stubGlobal('requestAnimationFrame', schedule)
    vi.stubGlobal('cancelAnimationFrame', cancel)
    const view = render(<Canvas graph={graph} selected={null} focus={book.id} onSelect={vi.fn()} />)
    const core = engine.instances[0]!
    const resize = vi.spyOn(core, 'resize')
    const fit = vi.spyOn(core, 'fit')
    core.pan({ x: 2000, y: 350 })
    notify?.()
    notify?.()
    expect(schedule).toHaveBeenCalledTimes(1)
    schedule.mock.calls[0]?.[0](0)
    expect(resize).toHaveBeenCalledTimes(1)
    expect(fit).toHaveBeenCalledTimes(1)
    core.center(core.getElementById(book.id))
    notify?.()
    schedule.mock.calls[1]?.[0](0)
    expect(fit).toHaveBeenCalledOnce()
    view.rerender(<Canvas graph={graph} selected={null} focus={null} onSelect={vi.fn()} />)
    fit.mockClear()
    notify?.()
    schedule.mock.calls[2]?.[0](0)
    expect(fit).toHaveBeenCalledOnce()
    notify?.()
    view.unmount()
    expect(cancel).toHaveBeenCalledWith(12)
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
})
