/** Logged navigation and draft tools against a real temporary knowledge store. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { expect, it, onTestFinished } from 'vitest'
import MeridianKnowledge from '../src/index.ts'
import * as KnowledgeTools from '../src/tools.ts'
import type { CollectionId } from '../src/types.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-navigation-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(root, { recursive: true, force: true }) }
  })
  const source = join(root, 'sources')
  await mkdir(source)
  await writeFile(join(source, 'CLAUDE.md'), '# 库级规程\n核对原文适用条件。\n')
  await writeFile(join(source, 'index.md'), '# 标准目录\n\n## 劳务费\n\n劳务费每日300元。\n')
  ctx.provide('agents', {})
  ctx.provide('agentDefaultModel', {})
  ctx.provide('workspaceRegistry', {})
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  ctx.tools.setRoot(new NativeToolRegistry())
  await ctx.plugin(MeridianKnowledge, {
    roots: [{ id: 'fiscal', name: '财政测试库', path: source }], dataDir: join(root, 'managed'),
  })
  await ctx.plugin(KnowledgeTools, { readCharacters: 8 })
  let sequence = 0
  const call = (name: string, args: unknown) => executeModelToolFixture(ctx, { name, arguments: args,
    signal: new AbortController().signal, callId: ToolCallId(`navigation-${String(++sequence)}`) })
  return { ctx, call, source, collection: 'fiscal' as CollectionId }
}

it('logs only approved root instructions and exposes located live text without filesystem paths', async () => {
  const { ctx, call, source, collection } = await fixture()
  const unapproved = await call('knowledge_open', { collection_id: collection })
  expect(unapproved.value).toMatchObject({ rules: [{ trusted: false, content: '' }] })
  expect(unapproved.value).toMatchObject({ capabilities: {
    officeToPdf: false, ocr: false, sourceWrites: false, review: 'automatic_validation', queryModes: ['all', 'any', 'phrase'],
  } })
  const guide = await ctx.meridianKnowledge.openCollection(collection)
  await ctx.meridianKnowledge.saveCollectionSettings({ ...guide.settings,
    rules: guide.rules.map(({ name, sha256 }) => ({ name, sha256 })) })
  const approved = await call('knowledge_open', { collection_id: collection })
  expect(approved.value).toMatchObject({ rules: [{ trusted: true, content: '# 库级规程\n核', truncated: true, nextOffset: 8 }] })
  const id = ctx.meridianKnowledge.search({ query: '标准目录' }).items[0]!.id
  const outline = await call('knowledge_outline', { id })
  expect(outline.value).toMatchObject({ sections: [{ line: 1 }, { line: 3 }] })
  const found = await call('knowledge_grep', { pattern: '每日\\d+元', regex: true, collection_id: collection, context_lines: 1 })
  expect(found.value).toMatchObject({ items: [{ id, location: { line: 5, heading: '劳务费' } }], nextCursor: null })
  expect(JSON.stringify(found.value)).not.toContain(source)
  expect((await call('knowledge_read', { id, start_line: 5, line_limit: 1 })).value)
    .toMatchObject({ startLine: 5, content: '劳务费每日300' })
  await writeFile(join(source, 'CLAUDE.md'), '# 新规程\n内容已变更。\n')
  expect((await call('knowledge_open', { collection_id: collection })).value)
    .toMatchObject({ rules: [{ status: 'changed', trusted: false, content: '' }] })
})

it('saves source-located drafts and completes automatically without exposing an approval tool', async () => {
  const { ctx, call } = await fixture()
  const id = ctx.meridianKnowledge.search({ query: '标准目录' }).items[0]!.id
  const draft = await call('knowledge_curate', { id, action: 'draft',
    fields: [{ key: 'summary', value: '劳务费标准' }, { key: 'scope', value: '财政预算审核' }, { key: 'sourceLocation', value: '第5行' }],
    evidence: [{ id, line: 5, end_line: 5, quote: '劳务费每日300元。' }], note: '核对劳务费。' })
  expect(draft.isError).not.toBe(true)
  expect(draft.value).toMatchObject({ state: 'draft', issues: { items: [], nextOffset: null } })
  const revision = ctx.meridianKnowledge.curation(id).record!.revision
  expect((await call('knowledge_curate', { id, action: 'complete', revision })).value).toMatchObject({ state: 'organized' })
  expect((await call('knowledge_curate', { id, action: 'approve', revision })).isError).toBe(true)
  expect((await call('knowledge_curate', { id, action: 'read', text_offset: 8 })).value)
    .toMatchObject({ evidence: { items: [{ quote: { offset: 8, content: '元。' } }] } })
  expect((await call('knowledge_curate', { id, action: 'read', offset: -1 })).isError).toBe(true)
})
