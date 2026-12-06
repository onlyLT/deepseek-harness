/** Deterministic positions for overview and document-reference graphs. */
import type { KnowledgeGraph, KnowledgeId } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { Position } from 'cytoscape'

type Direction = -1 | 1
type Neighbor = { readonly id: KnowledgeId; readonly direction: Direction }

const columnGap = 176
const rowGap = 92

function positionKey({ x, y }: Position): string {
  return `${x},${y}`
}

function layoutGrid(ids: readonly KnowledgeId[], positions: Map<KnowledgeId, Position>, originY: number): void {
  const columns = Math.ceil(Math.sqrt(ids.length))
  for (const [offset, id] of ids.entries()) {
    const row = Math.floor(offset / columns)
    const col = offset % columns
    const column = row % 2 === 0 ? col : columns - col - 1
    positions.set(id, { x: (column - (columns - 1) / 2) * columnGap, y: originY + row * rowGap })
  }
}

function overviewOrder(neighbors: ReadonlyMap<KnowledgeId, readonly Neighbor[]>): KnowledgeId[] {
  const order: KnowledgeId[] = []
  const seen = new Set<KnowledgeId>()
  for (const id of neighbors.keys()) {
    if (seen.has(id)) continue
    seen.add(id)
    const queue = [id]
    for (const current of queue) {
      order.push(current)
      for (const { id: related } of neighbors.get(current) ?? []) {
        if (seen.has(related)) continue
        seen.add(related)
        queue.push(related)
      }
    }
  }
  return order
}

function localLayout(focus: KnowledgeId, neighbors: ReadonlyMap<KnowledgeId, readonly Neighbor[]>,
  positions: Map<KnowledgeId, Position>): void {
  const seen = new Set([focus])
  const queue: { readonly id: KnowledgeId; readonly direction: Direction; readonly depth: number }[] = [
    { id: focus, direction: 1, depth: 0 },
  ]
  const layers: { readonly incoming: KnowledgeId[]; readonly outgoing: KnowledgeId[] }[] = []
  for (const current of queue) {
    for (const next of neighbors.get(current.id) ?? []) {
      if (seen.has(next.id)) continue
      seen.add(next.id)
      const direction = current.depth === 0 ? next.direction : current.direction
      const layer = layers[current.depth] ??= { incoming: [], outgoing: [] }
      const side = direction === -1 ? layer.incoming : layer.outgoing
      side.push(next.id)
      queue.push({ id: next.id, direction, depth: current.depth + 1 })
    }
  }
  positions.set(focus, { x: 0, y: 0 })
  let radius = columnGap
  let maxY = 0
  for (const { incoming, outgoing } of layers) {
    const max = Math.max(incoming.length, outgoing.length)
    const rows = Math.ceil(Math.sqrt(max))
    for (const [ids, direction] of [[incoming, -1], [outgoing, 1]] as const) {
      for (const [offset, id] of ids.entries()) {
        const column = Math.floor(offset / rows)
        const columnRows = Math.min(rows, ids.length - column * rows)
        const y = (offset % rows - (columnRows - 1) / 2) * rowGap
        positions.set(id, { x: direction * (radius + column * columnGap), y })
        maxY = Math.max(maxY, y)
      }
    }
    radius += Math.ceil(max / rows) * columnGap
  }
  const disconnected = [...neighbors.keys()].filter(id => !seen.has(id))
  layoutGrid(disconnected, positions, maxY + 2 * rowGap)
}

/**
 * Place connected overview documents together and arrange focused links by hop and direction.
 * @param graph - the bounded reference graph in its display order.
 * @param focus - document placed at the local graph's origin.
 * @param retained - positions of documents already visible in the same view.
 * @returns one position per document, in model coordinates.
 */
export function knowledgeGraphPositions(graph: KnowledgeGraph, focus: KnowledgeId | null,
  retained?: ReadonlyMap<KnowledgeId, Position>): ReadonlyMap<KnowledgeId, Position> {
  const neighbors = new Map(graph.nodes.map(({ id }) => [id, [] as Neighbor[]]))
  for (const { source, target } of graph.edges) {
    neighbors.get(source)?.push({ id: target, direction: 1 })
    neighbors.get(target)?.push({ id: source, direction: -1 })
  }
  const positions = new Map<KnowledgeId, Position>()
  if (focus !== null && neighbors.has(focus)) localLayout(focus, neighbors, positions)
  else layoutGrid(overviewOrder(neighbors), positions, 0)
  if (retained !== undefined) {
    const occupied = new Set([...retained.values()].map(positionKey))
    for (const [id, position] of positions) {
      const existing = retained.get(id)
      if (existing !== undefined) { positions.set(id, existing); continue }
      const next = { ...position }
      while (occupied.has(positionKey(next))) next.y += rowGap
      occupied.add(positionKey(next))
      positions.set(id, next)
    }
  }
  return positions
}
