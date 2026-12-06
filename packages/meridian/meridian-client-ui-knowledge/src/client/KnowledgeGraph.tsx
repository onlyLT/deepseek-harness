/** Interactive document-reference graph with an equivalent keyboard-accessible node list. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import cytoscape, { type Core, type NodeSingular } from 'cytoscape'
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { KnowledgeGraph as Graph, KnowledgeId } from '@deepseek-ai/dsh-meridian-knowledge/types'
import css from './KnowledgePage.module.css'

/** Cytoscape binding expression; the displayed text comes from each document's title. */
const nodeTextMapping = 'data(label)'

/** Data and callbacks owned by the knowledge page. */
interface GraphProps extends PropsLocale<'meridianKnowledge'> {
  readonly graph: Graph
  readonly selected: KnowledgeId | null
  readonly select: (id: KnowledgeId) => void
}

/**
 * Render the bounded graph returned by the Host and release its canvas on unmount.
 * @param props - current nodes, references, selection and localized controls.
 * @returns the interactive graph and its document list.
 */
export function KnowledgeGraph({ graph, selected, select, t }: GraphProps): ReactNode {
  const container = useRef<HTMLDivElement>(null)
  const instance = useRef<Core | null>(null)
  const selectRef = useRef(select)
  const [failed, setFailed] = useState(false)
  selectRef.current = select
  useEffect(() => {
    const host = container.current
    if (host === null || graph.nodes.length === 0) return
    setFailed(false)
    let cy: Core
    try {
      const tokens = getComputedStyle(host)
      const dense = graph.nodes.length > 60
      const source = tokens.getPropertyValue('--knowledge-source').trim() || tokens.color
      const wiki = tokens.getPropertyValue('--knowledge-wiki').trim() || tokens.color
      const edge = tokens.getPropertyValue('--knowledge-edge').trim() || tokens.color
      const background = tokens.getPropertyValue('--knowledge-background').trim()
      cy = cytoscape({
        container: host,
        elements: [
          ...graph.nodes.map(node => ({ data: { ...node, label: node.title.length > 48 ? `${node.title.slice(0, 48)}…` : node.title } })),
          ...graph.edges.map((link, index) => ({ data: { ...link, id: `edge-${index}` } })),
        ],
        layout: { name: 'cose', animate: false, randomize: true, padding: 40, idealEdgeLength: 100, nodeRepulsion: 6000, componentSpacing: 60 },
        minZoom: 0.03, maxZoom: 4,
        style: [
          { selector: 'node', style: { 'background-color': source, label: dense ? '' : nodeTextMapping, color: tokens.color, 'font-size': 11, 'text-valign': 'bottom', 'text-margin-y': 6, 'text-wrap': 'wrap', 'text-max-width': '160px', 'text-background-color': background, 'text-background-opacity': 0.9, 'text-background-padding': '2px', width: 8, height: 8 } },
          { selector: 'node[kind = "wiki"]', style: { 'background-color': wiki, width: 10, height: 10 } },
          { selector: 'edge', style: { width: 0.75, 'line-color': edge, 'target-arrow-color': edge, 'target-arrow-shape': dense ? 'none' : 'triangle', 'arrow-scale': 0.6, 'curve-style': 'bezier', opacity: 0.45 } },
          { selector: 'edge[kind = "source"]', style: { 'line-style': 'dashed' } },
          { selector: 'node.show-title, node.hovered, node:selected', style: { label: nodeTextMapping, 'z-index': 10 } },
          { selector: 'node.hovered, node:selected', style: { 'border-width': 2, 'border-color': tokens.color } },
        ],
      })
      if (cy.zoom() > 1) { cy.zoom(1); cy.center() }
      if (dense) cy.on('zoom', () => { cy.nodes().toggleClass('show-title', cy.zoom() >= 1.25) })
    } catch (_error) {
      // A failed Web canvas must leave the accessible document list usable.
      setFailed(true)
      return
    }
    instance.current = cy
    cy.on('tap', 'node', (event) => {
      const node = event.target as NodeSingular
      selectRef.current(node.id() as KnowledgeId)
    })
    cy.on('mouseover', 'node', (event) => { (event.target as NodeSingular).addClass('hovered') })
    cy.on('mouseout', 'node', (event) => { (event.target as NodeSingular).removeClass('hovered') })
    const observer = new ResizeObserver(() => { cy.resize() })
    observer.observe(host)
    return () => { observer.disconnect(); cy.destroy(); instance.current = null }
  }, [graph])

  useEffect(() => {
    const cy = instance.current
    if (cy === null) return
    cy.nodes().unselect()
    if (selected !== null) cy.getElementById(selected).select()
  }, [graph, selected])

  function zoom(factor: number): void {
    const cy = instance.current
    if (cy !== null) cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } })
  }

  function fit(): void {
    const cy = instance.current
    if (cy === null) return
    cy.fit(undefined, 40)
    if (cy.zoom() > 1) { cy.zoom(1); cy.center() }
  }

  return <section data-knowledge-graph className={css.graphPanel}>
    <div className={css.toolbar}>
      <span className={css.muted}>{t('graphCounts', { nodes: String(graph.nodes.length), edges: String(graph.edges.length) })}</span>
      <div className={css.actions}>
        <Button size="sm" onClick={() => { zoom(1.3) }}>{t('graphZoomIn')}</Button>
        <Button size="sm" onClick={() => { zoom(1 / 1.3) }}>{t('graphZoomOut')}</Button>
        <Button size="sm" onClick={fit}>{t('graphFit')}</Button>
      </div>
    </div>
    <p className={css.muted}>{t('graphHint')}</p>
    <div className={css.actions}><Tag>{t('source')}</Tag><Tag tone="info">{t('wiki')}</Tag></div>
    {graph.truncated && <p className={css.notice} role="status">{t('graphTruncated')}</p>}
    {graph.nodes.length === 0 ? <p className={css.empty}>{t('graphEmpty')}</p> : <>
      {failed && <p className={css.notice}>{t('graphFailed')}</p>}
      <div ref={container} className={css.graphCanvas} aria-label={t('graphCanvas')} role="img" />
      <details className={css.graphList} open={failed}>
        <summary>{t('graphNodes')}</summary>
        <ul>{graph.nodes.map(node => <li key={node.id}>
          <button className={css.textButton} type="button" onClick={() => { select(node.id) }}>{node.title}</button>
        </li>)}</ul>
      </details>
    </>}
  </section>
}
