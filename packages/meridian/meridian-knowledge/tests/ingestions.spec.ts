/** Queue bounds, durable transitions, interruption recovery and quiescent shutdown. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { KnowledgeIngestions, type IngestionRunner } from '../src/ingestions.ts'
import type { KnowledgeBatchId, KnowledgeId, KnowledgeIngestion } from '../src/types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'

const first = 'doc-11111111-1111-4111-8111-111111111111' as KnowledgeId
const second = 'doc-22222222-2222-4222-8222-222222222222' as KnowledgeId

it('runs independent groups concurrently while keeping an explicitly sequential batch serial', async () => {
  const third = 'doc-33333333-3333-4333-8333-333333333333' as KnowledgeId
  const batch = 'batch-11111111-1111-4111-8111-111111111111' as KnowledgeBatchId
  const gates = new Map([first, second, third].map(id => [id, Promise.withResolvers<undefined>()]))
  let stored: readonly KnowledgeIngestion[] = []
  const started: KnowledgeId[] = []
  const queue = new KnowledgeIngestions({ ingestions: async () => [], saveIngestions: async (value) => { stored = value } }, {
    run: async (id) => { started.push(id); await gates.get(id)!.promise },
    report: (error) => { throw error },
    serialGroup: id => id === first || id === second ? batch : undefined,
  }, 3, 60_000)
  onTestFinished(async () => { for (const gate of gates.values()) gate.resolve(undefined); await queue.close() })
  await queue.initialize()
  await queue.schedule(first, batch)
  await queue.schedule(second, batch)
  await queue.schedule(third)
  await vi.waitFor(() => { expect(started).toEqual([first, third]) })
  expect(stored.find(item => item.id === first)?.batchId).toBe(batch)
  gates.get(first)!.resolve(undefined)
  await vi.waitFor(() => { expect(started).toEqual([first, third, second]) })
})

function fixture(run: IngestionRunner['run'], initial: readonly KnowledgeIngestion[] = [], drain: () => void = () => {}) {
  let saved = initial
  const store = { ingestions: vi.fn(async () => saved), saveIngestions: vi.fn(async (items: readonly KnowledgeIngestion[]) => {
    saved = items
  }) }
  const report = vi.fn()
  const queue = new KnowledgeIngestions(store, { run, report }, 1, 60_000)
  onTestFinished(async () => { drain(); await queue.close() })
  return { queue, store, report, saved: () => saved }
}

it('keeps one document interval active and makes duplicate requests idempotent', async () => {
  const gates = new Map([[first, Promise.withResolvers<undefined>()], [second, Promise.withResolvers<undefined>()]])
  const run = vi.fn<IngestionRunner['run']>(async (id, _signal, started) => {
    await started(`knowledge-${id}` as SessionId)
    await gates.get(id)!.promise
  })
  const { queue, saved } = fixture(run, [], () => { for (const gate of gates.values()) gate.resolve(undefined) })
  await queue.initialize()
  await queue.schedule(first)
  await queue.schedule(first)
  await queue.schedule(second)
  await vi.waitFor(() => { expect(queue.get(first)?.sessionId).toBe(`knowledge-${first}`) })
  expect(run).toHaveBeenCalledTimes(1)
  expect(queue.get(second)?.phase).toBe('queued')
  gates.get(first)!.resolve(undefined)
  await vi.waitFor(() => { expect(run).toHaveBeenCalledTimes(2) })
  gates.get(second)!.resolve(undefined)
  await vi.waitFor(() => { expect(saved().every(job => job.phase === 'completed')).toBe(true) })
})

it('retains failed work and interrupts unfinished persisted work without resubmitting a model request', async () => {
  const run = vi.fn<IngestionRunner['run']>(async () => { throw new Error('provider unavailable') })
  const { queue } = fixture(run, [{ id: first, phase: 'running', sessionId: 'old-session' as SessionId,
    updatedAt: '2026-01-01T00:00:00.000Z' }])
  await queue.initialize()
  expect(queue.get(first)).toMatchObject({ phase: 'interrupted', sessionId: 'old-session' })
  expect(run).not.toHaveBeenCalled()
  await queue.schedule(first)
  await vi.waitFor(() => { expect(queue.get(first)).toMatchObject({ phase: 'failed', error: 'provider unavailable' }) })
})

it('waits for aborted workers and never starts another queued document while closing', async () => {
  const entered = Promise.withResolvers<undefined>()
  const canceled = Promise.withResolvers<undefined>()
  const drained = Promise.withResolvers<undefined>()
  const run = vi.fn<IngestionRunner['run']>(async (_id, signal) => {
    entered.resolve(undefined)
    await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { canceled.resolve(undefined); resolve() }, { once: true }) })
    await drained.promise
  })
  const { queue } = fixture(run, [], () => { drained.resolve(undefined) })
  await queue.initialize()
  await queue.schedule(first)
  await entered.promise
  await queue.schedule(second)
  let closed = false
  const closing = queue.close().then(() => { closed = true })
  await canceled.promise
  expect(closed).toBe(false)
  drained.resolve(undefined)
  await closing
  expect(closed).toBe(true)
  expect(run).toHaveBeenCalledTimes(1)
  expect(queue.get(first)?.phase).toBe('interrupted')
})

it('does not start removed queued work and halts after a worker progress write fails', async () => {
  const gate = Promise.withResolvers<undefined>()
  const run = vi.fn<IngestionRunner['run']>(async () => { await gate.promise })
  const { queue, store, report } = fixture(run, [], () => { gate.resolve(undefined) })
  await queue.initialize()
  await queue.schedule(first)
  await vi.waitFor(() => { expect(run).toHaveBeenCalledTimes(1) })
  await queue.schedule(second)
  await queue.cancel([second])
  store.saveIngestions.mockRejectedValue(new Error('disk full'))
  gate.resolve(undefined)
  await vi.waitFor(() => { expect(report).toHaveBeenCalledOnce() })
  expect(run).toHaveBeenCalledTimes(1)
  await expect(queue.schedule(second)).rejects.toThrow('unloaded')
})
