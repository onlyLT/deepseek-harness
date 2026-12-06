/** Retained Cytoscape canvas for document-reference graphs. */
import { useEffect, useRef, useState, type RefCallback } from 'react'
import cytoscape, { type Core, type ElementDefinition, type NodeSingular } from 'cytoscape'
import type { KnowledgeGraph, KnowledgeGraphEdge, KnowledgeId } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { knowledgeGraphPositions } from './graph-layout.ts'

type Props = {
  readonly graph: KnowledgeGraph | null
  readonly selected: KnowledgeId | null
  readonly focus: KnowledgeId | null
  readonly onSelect: (id: KnowledgeId) => void
  readonly onOpen?: (id: KnowledgeId) => void
}

type CanvasControls = {
  readonly container: RefCallback<HTMLDivElement>
  readonly failed: boolean
  readonly zoom: (factor: number) => void
  readonly fit: () => void
  readonly pan: (x: number, y: number) => void
  readonly center: (id: KnowledgeId) => void
}

/** Cytoscape binding expression for the current document title. */
const nodeTextMapping = 'data(label)'
const labelLimit = 30
const padding = 40
const comfortableZoom = 1.15

function fitGraph(cy: Core): void {
  const nodes = cy.nodes()
  if (nodes.empty()) return
  cy.fit(nodes, padding)
  if (cy.zoom() > comfortableZoom) cy.zoom(comfortableZoom).center(nodes)
}

function edgeId({ source, target, kind }: KnowledgeGraphEdge): string {
  return `edge:${JSON.stringify([source, target, kind])}`
}

function containsVisibleNode(cy: Core, focus?: KnowledgeId): boolean {
  const width = cy.width()
  const height = cy.height()
  const nodes = focus === undefined ? cy.nodes() : cy.getElementById(focus).nodes()
  for (const node of nodes) {
    const point = node.renderedPosition()
    if (point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height) return true
  }
  return false
}

function updateGraph(cy: Core, graph: KnowledgeGraph, focus: KnowledgeId | null, previousFocus: KnowledgeId | null): void {
  const retained = focus === previousFocus && graph.nodes.some(({ id }) => cy.getElementById(id).nonempty())
  const ids = new Set<string>(graph.nodes.map(({ id }) => id))
  const edges = graph.edges.map(edge => ({ ...edge, id: edgeId(edge) }))
  for (const edge of edges) ids.add(edge.id)
  const hasNewNodes = graph.nodes.some(({ id }) => cy.getElementById(id).empty())
  const positioned = !retained || hasNewNodes
  const saved = positioned && retained
    ? new Map(cy.nodes().toArray().filter(node => ids.has(node.id())).map(node => [node.id() as KnowledgeId, node.position()]))
    : undefined
  const positions = positioned ? knowledgeGraphPositions(graph, focus, saved) : undefined
  const small = graph.nodes.length <= labelLimit
  cy.batch(() => {
    cy.elements().filter(element => !ids.has(element.id())).remove()
    const additions: ElementDefinition[] = []
    for (const { id, title, kind } of graph.nodes) {
      const node = cy.getElementById(id)
      const text = title.length > 48 ? `${title.slice(0, 48)}…` : title
      if (node.empty()) {
        const layoutPosition = positions?.get(id)
        if (layoutPosition === undefined) throw new Error('The graph layout has no position for a new document.')
        additions.push({ data: { id, label: text, kind }, position: layoutPosition })
      } else {
        if (node.data('label') !== text) node.data('label', text)
        const position = positions?.get(id)
        if (!retained && position !== undefined) node.position(position)
      }
    }
    for (const edge of edges) {
      if (cy.getElementById(edge.id).empty()) additions.push({ data: edge })
    }
    cy.add(additions)
    cy.nodes().toggleClass('overview-label', small)
    cy.nodes('.focus').removeClass('focus')
    if (focus !== null) cy.getElementById(focus).addClass('focus')
  })
  if (!retained || (focus !== null && hasNewNodes) || !containsVisibleNode(cy)) fitGraph(cy)
}

function createGraph(host: HTMLDivElement): Core {
  const tokens = getComputedStyle(host)
  const source = tokens.getPropertyValue('--knowledge-source').trim() || tokens.color
  const wiki = tokens.getPropertyValue('--knowledge-wiki').trim() || tokens.color
  const edge = tokens.getPropertyValue('--knowledge-edge').trim() || tokens.color
  const sourceEdge = tokens.getPropertyValue('--knowledge-source-edge').trim() || wiki
  const background = tokens.getPropertyValue('--knowledge-background').trim() || tokens.backgroundColor
  return cytoscape({
    container: host, layout: { name: 'preset', fit: false },
    minZoom: 0.03, maxZoom: 4, autoungrabify: true, autounselectify: true, boxSelectionEnabled: false,
    style: [
      { selector: 'node', style: { 'background-color': source, label: nodeTextMapping, color: tokens.color, 'font-size': 12,
        'min-zoomed-font-size': 13, 'text-valign': 'bottom', 'text-margin-y': 7, 'text-wrap': 'wrap',
        'text-max-width': '148px', 'text-background-color': background, 'text-background-opacity': 0.9,
        'text-background-padding': '2px', width: 12, height: 12 } },
      { selector: 'node[kind = "wiki"]', style: { 'background-color': wiki, width: 14, height: 14, shape: 'roundrectangle' } },
      { selector: 'node.focus', style: { width: 25, height: 25, 'border-width': 3, 'border-color': wiki, 'z-index': 10 } },
      { selector: 'node.overview-label, node.active, node.hovered, node.focus', style: { 'min-zoomed-font-size': 0 } },
      { selector: 'node.related, node.hovered', style: { 'border-width': 2, 'border-color': tokens.color } },
      { selector: 'node.active', style: { 'border-width': 4, 'border-color': tokens.color, 'z-index': 20 } },
      { selector: 'edge', style: { width: 1, 'line-color': edge, 'curve-style': 'straight', opacity: 0.5 } },
      { selector: 'edge[kind = "source"]', style: { 'line-style': 'dashed', 'line-color': sourceEdge } },
      { selector: 'edge.related', style: { width: 2.5, 'line-color': edge, 'target-arrow-shape': 'triangle',
        'target-arrow-color': edge, opacity: 0.95, 'z-index': 5 } },
      { selector: 'edge.related[kind = "source"]', style: { 'line-color': sourceEdge, 'target-arrow-color': sourceEdge } },
    ],
  })
}

/**
 * Keep one canvas per mounted view and apply document changes in place.
 * @param props - graph snapshot, focus, selection and pointer actions.
 * @returns the canvas target, availability and viewport controls.
 */
export function useKnowledgeGraphCanvas(props: Props): CanvasControls {
  const { graph, selected, focus, onSelect, onOpen } = props
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [failed, setFailed] = useState(false)
  const instance = useRef<Core | null>(null)
  const drawnFocus = useRef<KnowledgeId | null>(null)
  const drawnSelection = useRef<KnowledgeId | null>(null)
  const callbacks = useRef({ onSelect, onOpen })
  callbacks.current = { onSelect, onOpen }

  useEffect(() => {
    if (host === null) return
    setFailed(false)
    let cy: Core
    try {
      cy = createGraph(host)
    } catch (_error) {
      // A failed canvas leaves the keyboard-accessible document list available.
      setFailed(true)
      return
    }
    instance.current = cy
    drawnFocus.current = null
    drawnSelection.current = null
    cy.on('tap dbltap', 'node', (event) => {
      const id = (event.target as NodeSingular).id() as KnowledgeId
      if (event.type === 'tap') callbacks.current.onSelect(id)
      else callbacks.current.onOpen?.(id)
    })
    cy.on('mouseover mouseout', 'node', (event) => {
      (event.target as NodeSingular).toggleClass('hovered', event.type === 'mouseover')
    })
    let frame: number | undefined
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        cy.resize()
        const focus = drawnFocus.current
        if (focus !== null && !containsVisibleNode(cy, focus)) fitGraph(cy)
      })
    })
    observer?.observe(host)
    return () => {
      observer?.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      cy.destroy()
      instance.current = null
    }
  }, [host])

  useEffect(() => {
    const cy = instance.current
    if (cy === null || graph === null) return
    updateGraph(cy, graph, focus, drawnFocus.current)
    drawnFocus.current = focus
  }, [host, graph, focus])

  useEffect(() => {
    const cy = instance.current
    if (cy === null) return
    cy.batch(() => {
      if (drawnSelection.current !== null) {
        cy.getElementById(drawnSelection.current).closedNeighborhood().removeClass('related active')
      }
      if (selected !== null) {
        const node = cy.getElementById(selected)
        node.closedNeighborhood().addClass('related')
        node.addClass('active')
      }
    })
    drawnSelection.current = selected
  }, [host, graph, selected])

  return {
    container: setHost, failed,
    zoom(factor) {
      const cy = instance.current
      if (cy === null) return
      const level = Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * factor))
      cy.zoom({ level, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } })
    },
    fit() {
      const cy = instance.current
      if (cy !== null) fitGraph(cy)
    },
    pan(x, y) { instance.current?.panBy({ x, y }) },
    center(id) {
      const cy = instance.current
      const node = cy?.getElementById(id)
      if (cy !== null && node !== undefined && node.nonempty()) cy.center(node)
    },
  }
}
