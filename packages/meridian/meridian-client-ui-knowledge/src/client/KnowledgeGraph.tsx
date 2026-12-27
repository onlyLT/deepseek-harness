/** Document graph workspace with keyboard exploration and an adjacent relationship panel. */
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  KnowledgeGraph as Graph, KnowledgeGraphEdge, KnowledgeGraphQuery, KnowledgeId,
} from '@deepseek-ai/dsh-meridian-knowledge/types'
import { useKnowledgeGraphCanvas } from './graph-canvas.ts'
import css from './KnowledgeGraph.module.css'

/** Graph-only filters. Collection and document search come from the current knowledge view. */
type GraphOptions = Pick<KnowledgeGraphQuery, 'depth' | 'relation' | 'direction' | 'connectedOnly'>

/** Graph snapshot, scope and actions supplied by the knowledge page. */
interface GraphProps extends PropsLocale<'meridianKnowledge'> {
  readonly graph: Graph | null
  readonly loading: boolean
  readonly failure: string | null
  readonly focus: KnowledgeId | null
  readonly options: GraphOptions
  readonly setOptions: (options: GraphOptions) => void
  readonly focusGraph: (id: KnowledgeId | null) => void
  readonly openDocument: (id: KnowledgeId) => void
  readonly retry: () => void
}

const pageSize = 8
const zoomStep = 1.3
const panStep = 56
const emptyGraph: Graph = { nodes: [], edges: [], truncated: false }

function foldedName(value: string): string {
  return value.normalize('NFKC').toLowerCase()
}

function incidentEdges(edges: readonly KnowledgeGraphEdge[]): ReadonlyMap<KnowledgeId, readonly KnowledgeGraphEdge[]> {
  const byId = new Map<KnowledgeId, KnowledgeGraphEdge[]>()
  for (const edge of edges) {
    for (const id of [edge.source, edge.target]) {
      const incident = byId.get(id)
      if (incident === undefined) byId.set(id, [edge])
      else incident.push(edge)
    }
  }
  return byId
}

interface PagerProps extends PropsLocale<'meridianKnowledge'> {
  readonly offset: number
  readonly total: number
  readonly change: (offset: number) => void
}

function Pager({ offset, total, change, t }: PagerProps): ReactNode {
  if (total <= pageSize) return null
  return <div className={css.pager}>
    <Button size="sm" disabled={offset === 0} onClick={() => { change(offset - pageSize) }}>{t('previous')}</Button>
    <span>{t('graphPageRange', { first: String(offset + 1), last: String(Math.min(offset + pageSize, total)), total: String(total) })}</span>
    <Button size="sm" disabled={offset + pageSize >= total} onClick={() => { change(offset + pageSize) }}>{t('next')}</Button>
  </div>
}

function validOffset(offset: number, length: number): number {
  return Math.min(offset, Math.max(0, Math.floor((length - 1) / pageSize) * pageSize))
}

/**
 * Browse references, progressively focus on a document, and open its source on demand.
 * @param props - current graph, request status, focus, filters and knowledge page actions.
 * @returns the canvas, graph controls and accessible document explorer.
 */
export function KnowledgeGraph({
  graph, loading, failure, focus, options, setOptions, focusGraph, openDocument, retry, t,
}: GraphProps): ReactNode {
  const hint = useId()
  const { nodes, edges, truncated, omittedNodes } = graph ?? emptyGraph
  const indexedNodes = useMemo(() => nodes.map(node => ({
    node, title: foldedName(node.title), category: foldedName(node.category),
  })), [nodes])
  const nodeById = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes])
  const references = useMemo(() => incidentEdges(edges), [edges])
  const [selection, setSelection] = useState<{ readonly focus: KnowledgeId | null; readonly id: KnowledgeId } | null>(null)
  const [panel, setPanel] = useState<'nodes' | 'relations' | null>(null)
  const [query, setQuery] = useState('')
  const [documentPage, setDocumentPage] = useState(0)
  const [relationPage, setRelationPage] = useState(0)
  const documentTab = useRef<HTMLButtonElement>(null)
  const relationshipTab = useRef<HTMLButtonElement>(null)

  const selectedId = selection !== null && selection.focus === focus && nodeById.has(selection.id) ? selection.id : focus
  const selected = selectedId === null ? undefined : nodeById.get(selectedId)
  const focalNode = focus === null ? undefined : nodeById.get(focus)
  const nodeLinks = selected === undefined ? [] : references.get(selected.id) ?? []
  const normalizedQuery = foldedName(query.trim())
  const matches = useMemo(() => normalizedQuery === '' ? indexedNodes : indexedNodes.filter(({ title, category }) =>
    title.includes(normalizedQuery) || category.includes(normalizedQuery)), [indexedNodes, normalizedQuery])
  const nodeOffset = validOffset(documentPage, matches.length)
  const linkOffset = validOffset(relationPage, nodeLinks.length)
  const activePanel = panel ?? (selected === undefined ? 'nodes' : 'relations')
  const disabled = loading || graph === null
  // Lay out only the response for the current focus. A cleared scope also clears the canvas.
  const canvasGraph = graph === null ? emptyGraph : loading || failure !== null ? null : graph
  const canvas = useKnowledgeGraphCanvas({ graph: canvasGraph, selected: selectedId, focus, onSelect: pick,
    onOpen: (id) => { if (!disabled) openDocument(id) },
  })

  function pick(id: KnowledgeId): void {
    setSelection({ focus, id })
    setRelationPage(0)
    setPanel('relations')
  }

  function locate(id: KnowledgeId): void {
    pick(id)
    canvas.center(id)
    relationshipTab.current?.focus()
  }

  function showFocus(id: KnowledgeId | null): void {
    setPanel(id === null ? 'nodes' : 'relations')
    setRelationPage(0)
    const target = id === null ? documentTab : relationshipTab
    target.current?.focus()
    focusGraph(id)
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>): void {
    const action = ({
      ArrowLeft: () => { canvas.pan(panStep, 0) },
      ArrowRight: () => { canvas.pan(-panStep, 0) },
      ArrowUp: () => { canvas.pan(0, panStep) },
      ArrowDown: () => { canvas.pan(0, -panStep) },
      '+': () => { canvas.zoom(zoomStep) },
      '=': () => { canvas.zoom(zoomStep) },
      '-': () => { canvas.zoom(1 / zoomStep) },
      Home: canvas.fit,
      Enter: () => { if (!disabled && selected !== undefined) openDocument(selected.id) },
    } as Record<string, (() => void) | undefined>)[event.key]
    if (action === undefined || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    action()
  }

  return <section data-knowledge-graph className={css.panel} aria-label={t('graph')}>
    <div className={css.controls}>
      <div className={css.header}>
        <div className={css.heading}>
          <h3>{focalNode === undefined ? t('graphOverview') : t('graphFocused', { title: focalNode.title })}</h3>
          {graph !== null && <span>{t('graphCounts', { nodes: String(nodes.length), edges: String(edges.length) })}</span>}
        </div>
        {focus !== null && <Button size="sm" onClick={() => { showFocus(null) }}>{t('graphClearFocus')}</Button>}
      </div>

      <div className={css.filters}>
        <label>
          <span>{t('graphRelationType')}</span>
          <select value={options.relation ?? ''} onChange={(event) => {
            const { relation: _relation, ...rest } = options
            const relation = event.currentTarget.value as NonNullable<GraphOptions['relation']> | ''
            setOptions(relation === '' ? rest : { ...rest, relation })
          }}>
            <option value="">{t('graphAllRelations')}</option>
            <option value="link">{t('graphWikiLink')}</option>
            <option value="source">{t('graphSourceCitation')}</option>
          </select>
        </label>
        {focus === null
          ? <label className={css.connected}>
            <input type="checkbox" checked={options.connectedOnly ?? false} onChange={(event) => {
              setOptions({ ...options, connectedOnly: event.currentTarget.checked })
            }} />
            {t('graphConnectedOnly')}
          </label>
          : <>
            <label>
              <span>{t('graphDirection')}</span>
              <select value={options.direction ?? ''} onChange={(event) => {
                const { direction: _direction, ...rest } = options
                const direction = event.currentTarget.value as NonNullable<GraphOptions['direction']> | ''
                setOptions(direction === '' ? rest : { ...rest, direction })
              }}>
                <option value="">{t('graphBothDirections')}</option>
                <option value="incoming">{t('graphIncoming')}</option>
                <option value="outgoing">{t('graphOutgoing')}</option>
              </select>
            </label>
            <label>
              <span>{t('graphDepth')}</span>
              <select value={options.depth ?? 1} onChange={(event) => {
                setOptions({ ...options, depth: event.currentTarget.value === '2' ? 2 : 1 })
              }}>
                <option value="1">{t('graphOneHop')}</option>
                <option value="2">{t('graphTwoHops')}</option>
              </select>
            </label>
          </>}
      </div>
    </div>

    {failure !== null && <div className={css.feedback} role="alert">
      <span>{t('graphLoadFailed', { message: failure })}</span>
      <Button size="sm" onClick={retry}>{t('retry')}</Button>
    </div>}
    {loading && <p className={css.state} role="status">{t('loading')}</p>}
    {truncated && <p className={css.state}>{omittedNodes === undefined ? t('graphTruncated')
      : t('graphOmitted', { count: String(omittedNodes) })}</p>}

    <div className={css.workspace} aria-busy={loading}>
      <div className={css.viewport}>
        <div className={css.stage}>
          <div ref={canvas.container} className={css.canvas} aria-label={t('graphCanvas')}
            aria-describedby={hint} tabIndex={nodes.length === 0 || canvas.failed ? -1 : 0} role="region" onKeyDown={navigate} />
          {graph !== null && nodes.length === 0 && !loading && <p className={css.canvasMessage}>{t('graphEmpty')}</p>}
          {canvas.failed && nodes.length > 0 && <p className={css.canvasMessage}>{t('graphFailed')}</p>}
          {graph !== null && nodes.length > 0 && !canvas.failed && <div className={css.camera}>
            <Button size="sm" onClick={() => { canvas.zoom(1 / zoomStep) }}>{t('graphZoomOut')}</Button>
            <Button size="sm" onClick={() => { canvas.zoom(zoomStep) }}>{t('graphZoomIn')}</Button>
            <Button size="sm" onClick={canvas.fit}>{t('graphFit')}</Button>
          </div>}
        </div>
        <ul className={css.legend} aria-label={t('graphLegend')}>
          <li><i className={css.sourceMarker} aria-hidden="true" />{t('source')}</li>
          <li><i className={css.wikiMarker} aria-hidden="true" />{t('wiki')}</li>
          <li><i className={css.wikiLine} aria-hidden="true" />{t('graphWikiLink')}</li>
          <li><i className={css.sourceLine} aria-hidden="true" />{t('graphSourceCitation')}</li>
        </ul>
        <p id={hint} className={css.hint}>{t('graphHint')}</p>
      </div>

      <aside className={css.inspector} aria-label={t('graphInspector')}>
        <nav className={css.inspectorNav} aria-label={t('graphInspector')}>
          <button ref={documentTab} type="button" aria-pressed={activePanel === 'nodes'} onClick={() => { setPanel('nodes') }}>{t('graphNodes')}</button>
          <button ref={relationshipTab} type="button" aria-pressed={activePanel === 'relations'} onClick={() => { setPanel('relations') }}>{t('graphRelations')}</button>
        </nav>
        {activePanel === 'nodes' ? <section className={css.inspectorBody} aria-label={t('graphNodes')}>
          <Input type="search" aria-label={t('graphFindNode')} placeholder={t('graphFindNode')} value={query} disabled={nodes.length === 0} onChange={(event) => {
            setQuery(event.currentTarget.value)
            setDocumentPage(0)
          }} />
          {matches.length === 0 ? (nodes.length === 0 ? null : <p className={css.state}>{t('graphNoMatchingNodes')}</p>)
            : <ul className={css.items}>{matches.slice(nodeOffset, nodeOffset + pageSize).map(({ node }) =>
              <li key={node.id}>
                <button type="button" aria-pressed={selected?.id === node.id} className={css.nodeRow} onClick={() => { locate(node.id) }}>
                  <span className={css.nodeName}>{node.title}</span><span className={css.nodeKind}>{t(node.kind)}</span>
                </button>
              </li>)}</ul>}
          <Pager offset={nodeOffset} total={matches.length} change={setDocumentPage} t={t} />
        </section> : <section className={css.inspectorBody} aria-label={t('graphRelations')}>
          {selected === undefined
            ? <p className={css.state}>{t('graphSelectNode')}</p>
            : <>
              <div className={css.selected}>
                <Tag tone={selected.kind === 'wiki' ? 'info' : 'neutral'}>{t(selected.kind)}</Tag>
                <h4>{selected.title}</h4>
                {selected.category !== '' && <p>{selected.category}</p>}
                <div className={css.nodeActions}>
                  <Button size="sm" variant="primary" disabled={disabled} onClick={() => { openDocument(selected.id) }}>{t('graphOpenDocument')}</Button>
                  {focus !== selected.id && <Button size="sm" disabled={disabled} onClick={() => { showFocus(selected.id) }}>{t('graphFocusSelection')}</Button>}
                </div>
              </div>
              {nodeLinks.length === 0
                ? <p className={css.state}>{t('graphNoRelations')}</p>
                : <>
                  <h4 className={css.edgesHeading}>{t('graphVisibleRelations', { count: String(nodeLinks.length) })}</h4>
                  <ul className={css.items}>{nodeLinks.slice(linkOffset, linkOffset + pageSize).map((edge) => {
                    const outgoing = edge.source === selected.id
                    const neighbor = nodeById.get(outgoing ? edge.target : edge.source)
                    return neighbor === undefined ? null : <li key={edge.source + '>' + edge.target + ':' + edge.kind}>
                      <button type="button" className={css.relationRow} onClick={() => { locate(neighbor.id) }}>
                        <span className={css.nodeName}>{neighbor.title}</span>
                        <span className={css.relationMeta}>{t(outgoing ? 'graphOutgoing' : 'graphIncoming')} · {t(edge.kind === 'source' ? 'graphSourceCitation' : 'graphWikiLink')}</span>
                      </button>
                    </li>
                  })}</ul>
                  <Pager offset={linkOffset} total={nodeLinks.length} change={setRelationPage} t={t} />
                </>}
            </>}
        </section>}
      </aside>
    </div>
  </section>
}
