/** Bounded background-task excerpts preserve errors, continuations and private reasoning separation. */
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session'
import { createAssistantMessage, createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { expect, it } from 'vitest'
import { ingestionLog } from '../src/ingestion-log.ts'
import type { KnowledgeId, KnowledgeIngestion } from '../src/types.ts'

it('paginates task operations and excerpts large results without exposing reasoning', async () => {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  try {
    const session = ctx.sessions.create()
    const callId = ToolCallId('background-call')
    const events = [
      session.append('tool/call', { turn: 0, step: 0, callId, name: 'knowledge_read', arguments: '{"id":"original"}' }),
      session.append('tool/result', { turn: 0, step: 0, message: createToolResultMessage({ callId,
        content: [{ type: 'text', text: 'Failed to read.' }, { type: 'text', text: 'large result '.repeat(2000) }],
        isError: true }) }, { surfaceOp: 'append' }),
      session.append('assistant/message', { turn: 0, step: 1, stream: [], message: createAssistantMessage({
        content: [{ type: 'reasoning', text: 'private reasoning' }, { type: 'text', text: 'Saved organization result.' }],
        source: { provider: 'test', model: 'test' },
      }) }, { surfaceOp: 'append' }),
    ]
    const progress: KnowledgeIngestion = { id: 'document' as KnowledgeId, phase: 'running', updatedAt: '2026-11-14T00:00:00.000Z' }
    const first = ingestionLog(progress, events, 0, 1, 4096)
    expect(first.entries[0]).toMatchObject({ kind: 'tool', name: 'knowledge_read' })
    expect(first.nextOffset).toBe(1)
    const next = ingestionLog(progress, events.slice(1), 1, 3, 4096)
    expect(next.entries[0]).toMatchObject({ kind: 'error', truncated: true })
    expect(next.entries[0]?.text).toMatch(/^Failed to read\.\nlarge result/u)
    expect(next.entries[1]).toMatchObject({ kind: 'message', text: 'Saved organization result.' })
    expect(next.nextOffset).toBeNull()
    expect(JSON.stringify(next)).not.toContain('private reasoning')
    expect(Buffer.byteLength(JSON.stringify(next))).toBeLessThanOrEqual(4096)
    expect(() => ingestionLog({ ...progress, error: 'x'.repeat(4096) }, [], 0, 1, 4096)).toThrow('maxResponseBytes')
  } finally { await ctx.fiber.dispose() }
})
