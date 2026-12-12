/** Topic publication depends on the source windows delivered by the scoped tool runtime. */
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import type { IndexedKnowledge } from '../src/library-index.ts'
import { composeTopicWiki, createTopicWikiTask, finishTopicWiki, topicWikiId, topicWikiPrompt, type TopicWikiTask } from '../src/topic-wiki.ts'
import type { CollectionId, KnowledgeId } from '../src/types.ts'

const collectionId = 'fiscal-test' as CollectionId
const category = '试点申报'
const topicId = topicWikiId(collectionId, category)

class TopicToolFixture extends ToolRuntime {
  // Production owns an Agent scope. The fixture uses the real global guard and tool result pipeline.
  override presentAs(): () => void { return () => {} }
  override restrict(): () => void { return () => {} }
}

function original(id: string, content: string, library = collectionId): IndexedKnowledge {
  return { document: { id: id as KnowledgeId, collectionId: library, title: '虚构政策', name: 'fictional.pdf',
    relativePath: 'sources/fictional.pdf', category, kind: 'source', status: 'ready', extension: 'pdf',
    tags: [], updatedAt: '2026-01-01T00:00:00Z', readOnly: true, excerpt: '', bytes: Buffer.byteLength(content) },
  path: '/fictional/source.pdf', content, sourceIds: [] }
}

function topic(content: string, sourceIds: readonly KnowledgeId[]): IndexedKnowledge {
  const base = original(topicId, content)
  return { ...base, document: { ...base.document, kind: 'wiki', readOnly: false, name: 'page.md', extension: 'md' }, sourceIds }
}

async function toolFixture(task: TopicWikiTask, documents: readonly IndexedKnowledge[]) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(TopicToolFixture)
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'knowledge_read', description: 'Read the requested excerpt in the synthetic library.',
    parameters: { id: { type: 'string', required: true }, offset: { type: 'integer' }, limit: { type: 'integer' } },
    output: {
      schema: { type: 'object', additionalProperties: false,
        properties: { offset: { type: 'integer', required: true }, content: { type: 'string', required: true } } },
      render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }],
    },
    execute({ id, offset = 0, limit }) {
      const record = documents.find(value => value.document.id === id)
      if (record === undefined) throw new Error('No such synthetic document.')
      return Promise.resolve({ offset, content: record.content.slice(offset, limit === undefined ? undefined : offset + limit) })
    },
  })))
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'unrelated_topic_tool', description: 'A tool outside this task.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, result) => [{ type: 'text', text: result }] },
    execute: () => Promise.resolve('unrelated'),
  })))
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'knowledge_open', description: 'Open synthetic library guidance.',
    parameters: { collection_id: { type: 'string', required: true } },
    output: { schema: { type: 'string' }, render: (_args, result) => [{ type: 'text', text: result }] },
    execute: ({ collection_id }) => Promise.resolve(collection_id),
  })))
  const fiber = await ctx.plugin(Object.assign((agentCtx: Context) => {
    composeTopicWiki(agentCtx, task, { maxCharacters: 5_000, maxEvidence: 10 })
  }, { inject: ['tools'] }))
  let number = 0
  return (name: string, args: unknown) => fiber.ctx.tools.execute({ name, arguments: args,
    signal: new AbortController().signal, callId: ToolCallId(`topic-${++number}`) })
}

const page = '## Page 7\n\n试点仅限在册项目。\n年度批次另行通知。\n\n## Page 8\n后续附件。'
const quote = '试点仅限在册项目。'

function draft(id: KnowledgeId, evidence: Partial<{ line: number; end_line: number; quote: string; page: number }> = {}) {
  return { title: '试点申报依据', content: `## 适用对象\n\n${quote}〔1〕`,
    evidence: [{ id, line: 3, end_line: 3, quote, page: 7, ...evidence }] }
}

it('stages evidence from selected original windows and validates the active PDF page', async () => {
  const source = original('selected', page)
  const outside = original('outside', page)
  const task = createTopicWikiTask({ collectionId, category, sources: [source] })
  const call = await toolFixture(task, [source, outside])
  const id = source.document.id
  expect(topicWikiPrompt(task)).not.toContain(quote)
  expect(topicWikiPrompt(task)).toContain(id)
  expect((await call('knowledge_open', { collection_id: 'outside' })).isError).toBe(true)
  expect((await call('knowledge_open', { collection_id: collectionId })).value).toEqual(collectionId)
  expect((await call('knowledge_read', { id: outside.document.id })).isError).toBe(true)
  expect((await call('unrelated_topic_tool', {})).isError).toBe(true)
  expect((await call('knowledge_stage_topic_wiki', draft(id))).isError).toBe(true)
  const partial = await call('knowledge_read', { id, offset: page.indexOf(quote), limit: 3 })
  expect(partial.isError).toBe(false)
  expect((await call('knowledge_stage_topic_wiki', draft(id))).isError).toBe(true)
  const rest = await call('knowledge_read', { id, offset: page.indexOf(quote) + 3, limit: quote.length - 3 })
  expect(rest.isError).toBe(false)
  expect((await call('knowledge_stage_topic_wiki', draft(id, { page: 8 }))).isError).toBe(true)
  expect((await call('knowledge_stage_topic_wiki', draft(id, { quote: '误引的文字' }))).isError).toBe(true)
  expect((await call('knowledge_stage_topic_wiki', draft(id))).value).toEqual({ staged: true })
  const lookup = (document: KnowledgeId) => document === id ? source : undefined
  expect(() => finishTopicWiki(task, lookup)).toThrow('complete successfully')
  task.completed = true
  expect(finishTopicWiki(task, lookup)).toEqual({ id: topicId, collectionId, category, title: '试点申报依据',
    content: `## 适用对象\n\n${quote}〔1〕\n\n## 原文证据\n\n〔1〕 [[${id}]] 第 3 行，PDF 第 7 页\n\n    ${quote}`, sourceIds: [id] })
  expect(() => finishTopicWiki(task, document => document === id ? { ...source, content: `${page}\n已变更` } : undefined))
    .toThrow('source changed before publication')
  expect(() => finishTopicWiki(task, document => document === id ? source : topic('Concurrent topic', [id])))
    .toThrow('Wiki changed before publication')
})

it('distinguishes document years from citations and checks amounts against their own cited excerpts', async () => {
  const lines = ['住宿限额350元/人天。', '餐费限额800元/人天。', '另一档1350元/人天。']
  const source = original('standards', lines.join('\n'))
  const id = source.document.id
  const task = createTopicWikiTask({ collectionId, category, sources: [source] })
  const call = await toolFixture(task, [source])
  await call('knowledge_read', { id })
  const evidence = lines.slice(0, 2).map((quote, index) => ({ id, line: index + 1, end_line: index + 1, quote }))
  const stage = (content: string) => call('knowledge_stage_topic_wiki', { title: '试点标准', content, evidence })
  expect((await stage('住宿800元〔1〕，餐费350元〔2〕。')).isError).toBe(true)
  expect((await stage('住宿350元/间夜〔1〕，餐费800元〔2〕。')).isError).toBe(true)
  expect((await stage('住宿350元〔1〕，餐费800元〔2〕，补贴75元。')).isError).toBe(true)
  expect((await stage('未注明的出处〔2026〕，住宿350元〔1〕，餐费800元〔2〕。')).isError).toBe(true)
  expect((await call('knowledge_stage_topic_wiki', { title: '标准', content: '住宿350元〔1〕。',
    evidence: [{ id, line: 3, end_line: 3, quote: '350元/人天。' }] })).isError).toBe(true)
  expect(task.draft).toBeUndefined()
  expect((await stage('甲财〔2026〕8号、乙财〔2025〕 ９ 号规定，住宿0.035万元/人日〔1〕，餐费800元〔2〕。')).value)
    .toEqual({ staged: true })
  expect((await stage('住宿350元、餐费800元。〔1〕〔2〕')).value).toEqual({ staged: true })
})

it('retains the existing topic sources and requires the Agent to inspect that topic before replacing it', async () => {
  const source = original('selected', page)
  const id = source.document.id
  const previous = topic('## 现行主题\n旧版需要复核。', [id])
  const task = createTopicWikiTask({ collectionId, category, sources: [source], previous })
  const call = await toolFixture(task, [source, previous])
  await call('knowledge_read', { id })
  expect((await call('knowledge_stage_topic_wiki', draft(id))).isError).toBe(true)
  await call('knowledge_read', { id: topicId })
  expect((await call('knowledge_stage_topic_wiki', { ...draft(id), content: 'No evidence markers' })).isError).toBe(true)
  expect((await call('knowledge_stage_topic_wiki', draft(id))).value).toEqual({ staged: true })
  task.completed = true
  expect(finishTopicWiki(task, document => document === id ? source : previous)).toMatchObject({ id: topicId, sourceIds: [id] })
  expect(() => finishTopicWiki(task, document => document === id ? source : { ...previous, content: 'New revision' }))
    .toThrow('Wiki changed before publication')
  const substitute = original('other', page)
  expect(() => createTopicWikiTask({ collectionId, category, sources: [substitute], previous })).toThrow('existing topic sources')
  expect(() => createTopicWikiTask({ collectionId, category, sources: [original('foreign', page, 'elsewhere' as CollectionId)] }))
    .toThrow('original text in this library')
  expect(topicWikiId(collectionId, ` ${category} `)).toEqual(topicId)
  expect(topicWikiId('elsewhere' as CollectionId, category)).not.toEqual(topicId)
})
