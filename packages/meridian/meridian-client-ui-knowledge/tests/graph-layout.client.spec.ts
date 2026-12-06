import { describe, expect, it } from 'vitest'
import type { CollectionId, KnowledgeGraph, KnowledgeGraphNode, KnowledgeId } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { knowledgeGraphPositions } from '../src/client/graph-layout.ts'

function document(id: string): KnowledgeGraphNode {
  return { id: id as KnowledgeId, title: id, collectionId: 'fixture' as CollectionId, kind: 'source', category: '' }
}

const focus = document('focus')
const rule = document('rule')
const source = document('source')
const annex = document('annex')
const isolated = document('isolated')
const graph: KnowledgeGraph = {
  nodes: [focus, isolated, rule, source, annex],
  edges: [
    { source: rule.id, target: focus.id, kind: 'link' },
    { source: focus.id, target: source.id, kind: 'source' },
    { source: source.id, target: annex.id, kind: 'link' },
  ],
  truncated: false,
}

describe('knowledge graph positions', () => {
  it('keeps connected overview documents together, with unique deterministic positions', () => {
    const positions = knowledgeGraphPositions(graph, null)
    expect([...positions.keys()]).toEqual([focus.id, rule.id, source.id, annex.id, isolated.id])
    expect(new Set([...positions.values()].map(point => JSON.stringify(point))).size).toBe(graph.nodes.length)
    expect(knowledgeGraphPositions(graph, 'removed' as KnowledgeId)).toEqual(positions)
  })

  it('shows the focal document at the origin with incoming and outgoing paths on opposite sides', () => {
    const positions = knowledgeGraphPositions(graph, focus.id)
    expect(positions.get(focus.id)).toEqual({ x: 0, y: 0 })
    expect(positions.get(rule.id)?.x).toBeLessThan(0)
    expect(positions.get(source.id)?.x).toBeGreaterThan(0)
    expect(positions.get(annex.id)?.x).toBeGreaterThan(positions.get(source.id)!.x)
    expect(positions.get(isolated.id)?.y).toBeGreaterThan(positions.get(focus.id)!.y)
  })

  it('preserves existing positions and prevents an added document from occupying the same position', () => {
    const desired = knowledgeGraphPositions(graph, null).get(focus.id)!
    const retained = new Map([[rule.id, desired]])
    const positions = knowledgeGraphPositions(graph, null, retained)
    expect(positions.get(rule.id)).toEqual(desired)
    expect(positions.get(focus.id)).not.toEqual(desired)
    expect(new Set([...positions.values()].map(point => JSON.stringify(point))).size).toBe(graph.nodes.length)
  })
})
