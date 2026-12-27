/** Exercise upload publication with the real service, validated tools, and a deterministic Agent interval. */
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished, vi } from 'vitest'
import MeridianKnowledge from '../src/index.ts'
import * as tools from '../src/tools.ts'
import type { CollectionId, KnowledgeId } from '../src/types.ts'

const quote = '虚构差旅补贴每人每天350元。'
const text = quote + '\n适用于试点机构。'
const data = Buffer.from(text).toString('base64')
const collectionId = 'examples' as CollectionId

class UploadTools extends ToolRuntime {
  override presentAs(): () => void { return () => {} }
  override restrict(): () => void { return () => {} }
}

async function library(mode: 'valid' | 'missing' | 'invalid' | 'changed' | 'visual') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-upload-publication-')))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await mkdir(join(root, 'sources'))
  if (mode === 'visual') {
    ctx.provide('llm', { resolveModelInfo: async () => ({ inputModalities: ['image'] }) })
    ctx.provide('attachments', { imageLimits: {}, saveImages: async () => [
      { attachmentId: 'test-image', mediaType: 'image/png', bytes: 68, width: 1, height: 1 },
    ] })
  }
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(UploadTools)
  const checks: boolean[] = []
  let sequence = 0
  const call = (name: string, args: unknown) => ctx.tools.execute({ name, arguments: args,
    signal: new AbortController().signal, callId: ToolCallId('ingestion-' + String(++sequence)) })
  const create = vi.fn(async ({ sessionId, setup }: { sessionId: string; setup: (c: Context) => Promise<void> }) => {
    await setup(ctx)
    const session = { id: sessionId } as Session
    return { dispose: async () => {}, agent: { session, followup: vi.fn(), whenIdle: async () => {
      const service = ctx.meridianKnowledge
      const id = service.search({ query: '', kind: 'source' }).items[0]!.id
      const stage = (content: string) => call('knowledge_save_upload_wiki', { title: '差旅摘要', content })
      if (mode === 'visual') {
        checks.push((await stage('图示待核实')).isError)
        checks.push(!(await call('knowledge_read_upload_image', { page: 1 })).isError)
        checks.push(!(await stage('第 1 页图示待核实')).isError)
        ctx.emit('session/event', session, { type: 'turn/end', data: { reason: { kind: 'completed' } } } as SessionEvent)
        return
      }
      checks.push(!(await call('knowledge_read', { id, limit: 1 })).isError)
      checks.push((await stage(quote)).isError)
      checks.push(!(await call('knowledge_read', { id, offset: 1 })).isError)
      checks.push((await stage('每日补贴800元')).isError)
      if (mode !== 'missing') {
        const draft = { id, fields: [{ key: 'summary', value: quote }, { key: 'sourceLocation', value: '第1行' }],
          evidence: [{ id, line: 1, end_line: 1, quote: mode === 'invalid' ? '错误引文' : quote }] }
        checks.push(!(await call('knowledge_curate', { ...draft, action: 'draft' })).isError)
        const revision = service.curation(id).record!.revision
        checks.push((await call('knowledge_curate', { id, action: 'complete', revision })).isError)
        if (mode === 'changed') await service.saveCuration({ id, revision, fields: draft.fields,
          evidence: [{ id, line: 1, endLine: 1, quote }], calculations: [], note: '另一位经办人' })
      }
      checks.push(!(await stage(quote)).isError)
      ctx.emit('session/event', session, { type: 'turn/end', data: { reason: { kind: 'completed' } } } as SessionEvent)
    } } }
  })
  ctx.provide('agents', { create })
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'fixture', model: 'fixture' }) })
  ctx.provide('workspaceRegistry', {})
  await ctx.plugin(MeridianKnowledge, { ocrEngine: 'off', dataDir: join(root, 'data'),
    roots: [{ id: collectionId, name: '样例', path: join(root, 'sources') }] })
  await ctx.plugin(tools)
  const service = ctx.meridianKnowledge
  const phase = (id: KnowledgeId) => service.curation(id).ingestion?.phase
  return { service, create, checks, phase }
}

it.each(['valid', 'missing', 'invalid', 'changed'] as const)('publishes only the validated draft from the current turn (%s)', async (mode) => {
  const { service, checks, phase } = await library(mode)
  const source = await service.upload({ collectionId, data, name: '差旅示例.txt' })
  await vi.waitFor(() => { expect(phase(source.id), service.curation(source.id).ingestion?.error).toBe(mode === 'valid' ? 'completed' : 'failed') })
  expect(checks).toEqual(Array<boolean>(mode === 'missing' ? 5 : 7).fill(true))
  expect(service.search({ kind: 'wiki', query: '' }).total).toBe(mode === 'valid' ? 1 : 0)
  expect(service.organizationTasks({}).summary.organized).toBe(mode === 'valid' ? 1 : 0)
  expect((await service.readCollectionIndex({ id: collectionId })).content.includes('差旅摘要')).toBe(mode === 'valid')
})

it('defers unapproved uploads without calling a model or exposing a Wiki and resumes once approved', async () => {
  const { service, create, phase } = await library('valid')
  const { id } = await service.createCollection({ name: '试点库' })
  const doc = await service.upload({ collectionId: id, data, name: '差旅示例.txt' })
  await vi.waitFor(() => { expect(phase(doc.id)).toBe('blocked') })
  expect(create).not.toHaveBeenCalled()
  expect(service.organizationTasks({}).summary.organized).toBe(0)
  expect(service.search({ kind: 'wiki', query: '' }).total).toBe(0)
  const { revision, sha256 } = (await service.openCollection(id)).ruleDraft!
  await service.approveCollectionRules({ id, revision, sha256 })
  await vi.waitFor(() => { expect(phase(doc.id), service.curation(doc.id).ingestion?.error).toBe('completed') })
  expect(create).toHaveBeenCalledTimes(1)
  expect(service.search({ kind: 'wiki', query: '' }).total).toBe(1)
})

it('requires the visual page and keeps recognized content in review without retrying it as a failure', async () => {
  const { service, checks, phase, create } = await library('visual')
  const batch = await service.createUploadBatch({ collectionId, totalFiles: 1, parallel: false })
  const source = await service.upload({ collectionId, batchId: batch.id, name: '示例.png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' })
  await service.finishUploadBatch(batch.id)
  await vi.waitFor(() => { expect(phase(source.id), service.curation(source.id).ingestion?.error).toBe('completed') })
  expect(checks).toEqual([true, true, true])
  expect(service.curation(source.id).ingestion?.visual).toBe(true)
  expect(service.search({ kind: 'wiki', query: '图示' }).items[0]?.wikiNeedsReview).toBe(true)
  expect(service.organizationTasks({}).summary).toMatchObject({ draft: 1, organized: 0 })
  expect(await service.retryBatch(batch.id)).toBe(0)
  expect(create).toHaveBeenCalledTimes(1)
})
