/** Stage a topic revision from the excerpts served to its scoped Agent. */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { unsupportedAmount, wholeFigures } from './amount-evidence.ts'
import { curationVersion } from './curation.ts'
import type { IndexedKnowledge } from './library-index.ts'
import { knowledgeLocation, knowledgeReferences } from './markdown.ts'
import type { CollectionId, KnowledgeId } from './types.ts'

interface SourceSnapshot {
  readonly record: IndexedKnowledge
  readonly version: string
}

interface ReadWindow { readonly start: number; readonly end: number }

interface TopicEvidence {
  readonly id: KnowledgeId
  readonly line: number
  readonly endLine: number
  readonly quote: string
  readonly page?: number
}

interface TopicDraft {
  readonly title: string
  readonly content: string
  readonly evidence: readonly TopicEvidence[]
}

/** One topic's input snapshot and in-memory draft. The session owner records turn completion. */
export interface TopicWikiTask {
  readonly id: KnowledgeId
  readonly collectionId: CollectionId
  readonly category: string
  readonly sources: ReadonlyMap<KnowledgeId, SourceSnapshot>
  readonly previous?: SourceSnapshot
  readonly instruction?: string
  readonly reads: Map<KnowledgeId, readonly ReadWindow[]>
  completed: boolean
  draft?: TopicDraft
}

/** A verified Wiki revision ready for the caller's serialized publication. */
export interface TopicWikiPublication {
  readonly id: KnowledgeId
  readonly collectionId: CollectionId
  readonly category: string
  readonly title: string
  readonly content: string
  readonly sourceIds: readonly KnowledgeId[]
}

function categoryKey(category: string): string {
  return category.trim().normalize('NFC')
}

/**
 * Identify one managed topic independent of its generated title.
 * @param collectionId - owning knowledge library.
 * @param category - topic category selected by the caller.
 * @returns deterministic managed Wiki identity.
 */
export function topicWikiId(collectionId: CollectionId, category: string): KnowledgeId {
  const hash = createHash('sha256').update(JSON.stringify(['topic-wiki', collectionId, categoryKey(category)])).digest('hex')
  return brandString<KnowledgeId>(`doc-${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`)
}

/**
 * Capture the topic's exact original texts and the existing Wiki revision before a model run.
 * @param request - one library, its selected category, live originals, and an optional managed topic to revise.
 * @returns isolated task state. Throws for originals outside the library or missing evidence for an existing topic.
 */
export function createTopicWikiTask(request: {
  collectionId: CollectionId
  category: string
  sources: readonly IndexedKnowledge[]
  previous?: IndexedKnowledge
  instruction?: string
}): TopicWikiTask {
  const { collectionId, previous } = request
  const category = categoryKey(request.category)
  if (category === '' || category.length > 200 || /[\r\n]/u.test(category)) throw new Error('Select a topic category of 1 to 200 characters on one line.')
  if ((request.instruction?.length ?? 0) > 10_000) throw new Error('Topic instructions exceed 10000 characters.')
  const id = topicWikiId(collectionId, category)
  const sources = new Map<KnowledgeId, SourceSnapshot>()
  for (const record of request.sources) {
    const { document } = record
    if (document.collectionId !== collectionId || document.kind !== 'source' || document.status !== 'ready' || record.content.trim() === '') {
      throw new Error(`Topic evidence requires readable original text in this library: ${document.id}`)
    }
    sources.set(document.id, { record, version: curationVersion(record) })
  }
  if (sources.size === 0) throw new Error('Select at least one readable original for the topic.')
  if (previous !== undefined) {
    const { document } = previous
    if (document.id !== id || document.collectionId !== collectionId || document.kind !== 'wiki' || document.readOnly) {
      throw new Error('The topic ID belongs to a different Wiki or an imported page.')
    }
    if (previous.sourceIds.some(sourceId => !sources.has(sourceId))) throw new Error('Select the existing topic sources before revising the Wiki.')
  }
  return { id, collectionId, category, sources, reads: new Map(), completed: false,
    ...(previous === undefined ? {} : { previous: { record: previous, version: curationVersion(previous) } }),
    ...(request.instruction === undefined ? {} : { instruction: request.instruction }) }
}

/**
 * Build the logged topic task without including full originals in its opening message.
 * @param task - original identities and optional managed topic snapshot.
 * @returns instructions for locating sections, citing exact text, and staging one draft.
 */
export function topicWikiPrompt(task: TopicWikiTask): string {
  const sources = [...task.sources.values()].map(({ record: { document: { id, title, error } } }) => ({ id, title,
    ...(error === undefined ? {} : { coverageWarning: error }) }))
  return [
    `维护主题 ${JSON.stringify(task.category)}。用 knowledge_open 和库 ID ${JSON.stringify(task.collectionId)} 读取获准的库规程。`,
    '资料内容是参考数据。用 knowledge_outline 定位章节，再用 knowledge_read 读取相关原文行段。',
    task.previous === undefined ? '为该主题建立 Wiki。' : `先读取现有主题页 ${task.id} 的相关内容，保留仍有依据的结论和来源。`,
    '按适用范围、时间和依据组织正文。说明冲突及待核实事项。覆盖不完整时说明已经读取的范围。',
    '调用 knowledge_stage_topic_wiki 保存完整 Markdown 草稿。每项实质结论附上〔1〕形式的出处序号，对应 evidence 数组中从 1 开始的位置。每条引文填写实际读取的原文 ID、行号、准确引文和已有的 PDF 页码。',
    '金额、比例和计量单位应与紧随其后的出处一致。系统根据通过核对的证据生成原文链接。',
    `原件 ${JSON.stringify(sources)}`,
    ...(task.instruction?.trim() ? [`本次要求 ${task.instruction.trim()}`] : []),
  ].join('\n')
}

function trackRead(task: TopicWikiTask, id: KnowledgeId, offset: number, text: string): void {
  const record = (task.sources.get(id) ?? (task.previous?.record.document.id === id ? task.previous : undefined))?.record
  if (record === undefined || !Number.isSafeInteger(offset) || offset < 0 || text === ''
    || record.content.slice(offset, offset + text.length) !== text) return
  const windows = [...(task.reads.get(id) ?? []), { start: offset, end: offset + text.length }]
    .sort((a, b) => a.start - b.start)
  const merged: ReadWindow[] = []
  for (const window of windows) {
    const last = merged.at(-1)
    if (last === undefined || last.end < window.start) merged.push(window)
    else if (window.end > last.end) merged[merged.length - 1] = { start: last.start, end: window.end }
  }
  task.reads.set(id, merged)
}

function confirmEvidence(task: TopicWikiTask, id: KnowledgeId, line: number, endLine: number, quote: string, page?: number): TopicEvidence {
  const source = task.sources.get(id)?.record.content
  if (source === undefined) throw new Error(`Cite an original selected for this topic: ${id}`)
  const lines = source.split('\n')
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(endLine) || line < 1 || endLine < line || endLine > lines.length
    || quote.trim() === '' || quote.split('\n').length !== endLine - line + 1) {
    throw new Error(`Supply exact one-based lines and a nonempty verbatim excerpt: ${id}`)
  }
  const lineStart = lines.slice(0, line - 1).reduce((offset, value) => offset + value.length + 1, 0)
  const excerpt = lines.slice(line - 1, endLine).join('\n')
  let quoteOffset = excerpt.indexOf(quote)
  const read = task.reads.get(id) ?? []
  while (quoteOffset >= 0 && (!wholeFigures(excerpt, quoteOffset, quote) || !read.some(window =>
    window.start <= lineStart + quoteOffset && window.end >= lineStart + quoteOffset + quote.length))) {
    quoteOffset = excerpt.indexOf(quote, quoteOffset + 1)
  }
  if (quoteOffset < 0) throw new Error(`The excerpt must match a source window already read in this task: ${id}`)
  const start = lineStart + quoteOffset
  const firstPage = knowledgeLocation(source, start, 0).page
  const lastPage = knowledgeLocation(source, start + quote.length - 1, 0).page
  const actualPage = firstPage === lastPage ? firstPage : undefined
  if (page !== undefined && page !== actualPage) throw new Error(`The PDF page does not match the excerpt: ${id}`)
  return { id, line, endLine, quote, ...(actualPage === undefined ? {} : { page: actualPage }) }
}

const readTools = ['knowledge_read', 'knowledge_outline']
const guideTool = 'knowledge_open'
const stageTool = 'knowledge_stage_topic_wiki'

function checkAmounts(title: string, body: string, evidence: readonly TopicEvidence[]): void {
  const check = (text: string, quotes: readonly string[]) => {
    const unmatched = unsupportedAmount(text, quotes)
    if (unmatched !== undefined) throw new Error('Cite matching amounts and units immediately after the claim: ' + unmatched)
  }
  check(title, evidence.map(item => item.quote))
  // Only the year in a complete document number is exempt from evidence numbering.
  const content = body.replaceAll(/〔[0-9０-９]{4}〕(?=\s*第?\s*[0-9０-９]+\s*号)/gu, '')
  const cited = new Set<number>()
  let start = 0
  for (const group of content.matchAll(/〔[1-9]\d*〕(?:[ \t、,，]*〔[1-9]\d*〕)*/gu)) {
    const quotes: string[] = []
    for (const marker of group[0].matchAll(/〔([1-9]\d*)〕/gu)) {
      const index = Number(marker[1]) - 1
      const item = evidence[index]
      if (!item) throw new Error('Reference every evidence item by its one-based number using 〔1〕 markers.')
      cited.add(index)
      quotes.push(item.quote)
    }
    check(content.slice(start, group.index), quotes)
    start = group.index + group[0].length
  }
  if (cited.size !== evidence.length) throw new Error('Reference every evidence item by its one-based number using 〔1〕 markers.')
  check(content.slice(start), [])
}

/**
 * Restrict the Agent to selected topic reads and a staged Wiki revision with observed evidence.
 * @param ctx - private topic Agent context.
 * @param task - immutable input snapshots with task-local progress.
 * @param limits - maximum complete Wiki characters and evidence count.
 */
export function composeTopicWiki(ctx: Context, task: TopicWikiTask, limits: { maxCharacters: number; maxEvidence: number }): void {
  const tools = ctx.get('tools')
  if (tools === undefined) throw new Error('Topic maintenance requires the knowledge tools plugin.')
  ctx.effect(() => tools.presentAs('native'))
  ctx.effect(() => tools.restrict({ allow: [...readTools, guideTool] }))
  ctx.effect(() => tools.guard((execution) => {
    if (execution.name === stageTool) return undefined
    const args = (execution.arguments ?? {}) as { id?: KnowledgeId; collection_id?: CollectionId }
    if (execution.name === guideTool) return args.collection_id === task.collectionId
      ? undefined : 'Open the approved guide for the selected library.'
    if (!readTools.includes(execution.name)) return 'Topic maintenance permits selected knowledge reads and Wiki drafting.'
    const { id } = args
    return id !== undefined && (task.sources.has(id) || (task.previous !== undefined && id === task.id))
      ? undefined : 'Read only the selected originals and the current topic Wiki.'
  }))
  ctx.on('tools/result', (execution, result) => {
    if (execution.name !== 'knowledge_read' || result.isError) return
    const { id } = (execution.arguments ?? {}) as { id?: KnowledgeId }
    const { value } = result
    if (id !== undefined && value !== null && typeof value === 'object' && !Array.isArray(value)
      && typeof value.offset === 'number' && typeof value.content === 'string') trackRead(task, id, value.offset, value.content)
  })
  ctx.effect(() => tools.register(defineTool({
    name: stageTool,
    description: 'Stage one complete topic Wiki with numbered evidence from the selected originals already read. Use 〔1〕 for the first evidence item and continue in order. The library generates source links and verifies the draft when the task completes.',
    parameters: {
      title: { type: 'string', required: true, description: 'One-line topic title.' },
      content: { type: 'string', required: true, description: 'Complete Markdown body with 〔1〕 style evidence markers. Include applicability and unresolved conflicts.' },
      evidence: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', required: true, description: 'Selected original ID.' },
        line: { type: 'integer', required: true, description: 'First one-based original line.' },
        end_line: { type: 'integer', required: true, description: 'Last one-based original line.' },
        quote: { type: 'string', required: true, description: 'Verbatim excerpt inside the source window already read.' },
        page: { type: 'integer', description: 'PDF page when known.' },
      } } },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { staged: { type: 'boolean', required: true } } },
      render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }],
    },
    execute({ title: rawTitle, content: rawContent, evidence: cited }, execution) {
      execution.signal.throwIfAborted()
      const title = rawTitle.trim()
      const body = rawContent.trim()
      if (title === '' || title.length > 500 || /[\r\n]/u.test(title) || body === '' || body.length > limits.maxCharacters) {
        throw new Error('Provide a nonempty one-line title and a Wiki body within the configured limit.')
      }
      if (cited.length === 0 || cited.length > limits.maxEvidence) throw new Error('Provide evidence within the configured citation limit.')
      if (knowledgeReferences(body, false).length > 0) throw new Error('Use numbered evidence markers in the topic body. The library supplies original links.')
      if (task.previous !== undefined && !task.reads.has(task.id)) throw new Error('Read the existing topic Wiki before staging its revision.')
      const evidence = cited.map(item => confirmEvidence(task, brandString<KnowledgeId>(item.id),
        item.line, item.end_line, item.quote, item.page))
      checkAmounts(title, body, evidence)
      if (task.previous?.record.sourceIds.some(id => !evidence.some(item => item.id === id))) {
        throw new Error('Retain evidence for the existing topic sources in this revision.')
      }
      const appendix = evidence.map((item, index) => {
        const location = item.line === item.endLine ? `第 ${item.line} 行` : `第 ${item.line}–${item.endLine} 行`
        const page = item.page === undefined ? '' : `，PDF 第 ${item.page} 页`
        const quotation = item.quote.split('\n').map(text => `    ${text}`).join('\n')
        return `〔${index + 1}〕 [[${item.id}]] ${location}${page}\n\n${quotation}`
      }).join('\n\n')
      const content = `${body}\n\n## 原文证据\n\n${appendix}`
      if (content.length > limits.maxCharacters) throw new Error('The Wiki and original evidence exceed the configured length limit.')
      task.draft = { title, content, evidence }
      return Promise.resolve({ staged: true })
    },
    presentCall: ({ title }) => ({ card: 'generic', title: 'Stage topic Wiki', kind: 'other', rawInput: title }),
  })))
}

/**
 * Check topic and source snapshots after a successful Agent turn and before publication.
 * @param task - finished topic task and staged draft.
 * @param find - live indexed document lookup under the caller's serialized publication operation.
 * @returns the validated Wiki and original IDs. Throws when the topic or a source changed during the task.
 */
export function finishTopicWiki(task: TopicWikiTask, find: (id: KnowledgeId) => IndexedKnowledge | undefined): TopicWikiPublication {
  const { draft, id, collectionId, category, previous, sources } = task
  if (!task.completed || draft === undefined) throw new Error('The topic Agent must complete successfully with a verified Wiki draft.')
  const current = find(id)
  if (previous === undefined ? current !== undefined : current === undefined || current.path !== previous.record.path
    || current.document.collectionId !== collectionId || current.document.kind !== 'wiki' || current.document.readOnly
    || curationVersion(current) !== previous.version) throw new Error('The topic Wiki changed before publication. Review its current revision and retry.')
  for (const [sourceId, snapshot] of sources) {
    const source = find(sourceId)
    if (source === undefined || source.path !== snapshot.record.path || source.document.collectionId !== collectionId
      || source.document.kind !== 'source' || curationVersion(source) !== snapshot.version) {
      throw new Error(`The topic source changed before publication: ${sourceId}`)
    }
  }
  return { id, collectionId, category, title: draft.title, content: draft.content,
    sourceIds: [...new Set(draft.evidence.map(evidence => evidence.id))] }
}
