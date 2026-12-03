// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { KnowledgeIngestionLog } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from '../src/client/controller.ts'
import { TaskRecord } from '../src/client/TaskRecord.tsx'
import { zh } from '../src/client/locales.ts'
import { documentId } from './fixtures.client.ts'

afterEach(cleanup)
const t = makeTranslate(zh) as Parameters<typeof TaskRecord>[0]['t']

it('restarts log reading when a retry replaces the current execution while reading more', async () => {
  const ingestion = { id: documentId, phase: 'running' as const, updatedAt: '2026-01-01T00:00:00.000Z' }
  const first = 'run-first' as NonNullable<NonNullable<KnowledgeIngestionLog['ingestion']>['sessionId']>
  const second = 'run-second' as typeof first
  const readTaskLog = vi.fn<KnowledgeFace['readTaskLog']>()
    .mockResolvedValueOnce({ ingestion: { ...ingestion, sessionId: first },
      entries: [{ sequence: 1, time: 0, kind: 'message', text: '旧任务日志', truncated: false }], nextOffset: 2 })
    .mockResolvedValueOnce({ ingestion: { ...ingestion, sessionId: second }, entries: [], nextOffset: null })
    .mockResolvedValueOnce({ ingestion: { ...ingestion, sessionId: second },
      entries: [{ sequence: 1, time: 0, kind: 'message', text: '新任务日志', truncated: false }], nextOffset: null })
  const curationHistory = vi.fn<KnowledgeFace['curationHistory']>()
  render(<TaskRecord id={documentId} mode="log" actions={{ readTaskLog, curationHistory }} t={t} />)
  const more = await screen.findByRole<HTMLButtonElement>('button', { name: '继续读取记录' })
  await waitFor(() => { expect(more.disabled).toBe(false) })
  fireEvent.click(more)
  await screen.findByText('新任务日志')
  expect(screen.queryByText('旧任务日志')).toBeNull()
  expect(readTaskLog.mock.calls).toEqual([[documentId], [documentId, 2], [documentId]])
  expect(curationHistory).not.toHaveBeenCalled()
})

it('paginates revision history in its own view without annotation form controls', async () => {
  const item = { revision: 'revision-one', state: 'organized', note: '首次整编', updatedAt: '2026-01-01T00:00:00.000Z' }
  const curationHistory = vi.fn<KnowledgeFace['curationHistory']>()
    .mockResolvedValueOnce({ records: [item], nextRevision: 'revision-two' })
    .mockResolvedValueOnce({ records: [{ ...item, revision: 'revision-two', note: '更早整编' }], nextRevision: null })
  const readTaskLog = vi.fn<KnowledgeFace['readTaskLog']>()
  render(<TaskRecord id={documentId} mode="history" actions={{ readTaskLog, curationHistory }} t={t} />)
  const more = await screen.findByRole<HTMLButtonElement>('button', { name: '读取更早的整编记录' })
  await waitFor(() => { expect(more.disabled).toBe(false) })
  fireEvent.click(more)
  await screen.findByText('更早整编')
  expect(screen.getByText('首次整编')).toBeTruthy()
  expect(curationHistory).toHaveBeenLastCalledWith(documentId, 'revision-two')
  expect(readTaskLog).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox')).toBeNull()
})
