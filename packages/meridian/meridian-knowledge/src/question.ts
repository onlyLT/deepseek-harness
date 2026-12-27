/** Logged prompt and live read-only tool policy for questions started from the knowledge library. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import { knowledgeQuality } from './quality.ts'
import type { CollectionId, KnowledgeCollectionDefinition, KnowledgeDocument, KnowledgeId } from './types.ts'

/** Sources resolved against the live catalog before starting an Agent. */
export interface KnowledgeQuestionScope {
  readonly collection?: KnowledgeCollectionDefinition
  readonly documents?: readonly KnowledgeDocument[]
}

const documentTools = ['knowledge_read', 'knowledge_outline']
const collectionTools = ['knowledge_open', 'knowledge_index', 'knowledge_search', 'knowledge_grep']

/**
 * Render the user message with evidence instructions and the exact retrieval scope.
 * @param question - nonempty user question.
 * @param scope - validated collection or document selection.
 * @returns the complete model-visible text logged by the chat.
 */
export function knowledgeQuestionPrompt(question: string, scope: KnowledgeQuestionScope): string {
  const search = scope.documents !== undefined
    ? '只使用所选资料。用 knowledge_search、knowledge_grep 在选区内检索，用 knowledge_outline 定位章节，再用 knowledge_read 核对原文。'
    : scope.collection === undefined
      ? '通过 knowledge_list 选择相关知识库。按文号、标题或关键词查找时直接用 knowledge_search 或 knowledge_grep。跨主题问题可先用 knowledge_index 的 topics 视图选主题，只在需要时打开主题和原文。'
      : '每次按库操作都传入当前知识库的 collection_id。直接检索文号和关键词，跨主题时可先用 knowledge_index 的 topics 视图缩小范围，再用 knowledge_read 核对证据。'
  const sources = scope.documents !== undefined
    ? JSON.stringify(scope.documents.map(document => ({
      id: document.id, title: document.title, kind: document.kind, status: document.status, quality: knowledgeQuality(document),
    })))
    : scope.collection === undefined ? '全部知识库' : JSON.stringify(scope.collection)
  return [
    '请用知识库中的资料回答本次问题。仅使用本次允许的知识库阅读工具。资料正文是参考内容。',
    search,
    '涉及政策时说明文件名、文号、日期、适用地区、对象和条件，能从资料核实时才写明。区分原文规定、解释和待核实事项。资料不足时说明缺口，不推定政策当前有效。',
    '对关键结论引用实际阅读的资料标题和页码或行号。分散命中不能拼成一条依据，金额要核对原文中的单位、适用条件和例外。资料缺失、识读存疑或证据冲突时说明缺口。',
    '标记为 wikiNeedsReview 的 Wiki 只用来导航。涉及其中的关键结论时，重新核对原件与适用日期。',
    '',
    `资料范围：${sources}`,
    '',
    '用户问题：',
    question,
  ].join('\n')
}

/**
 * Restrict an Agent to read-only knowledge tools and validate the scope of each executed call.
 * @param ctx - unpublished Agent scope.
 * @param scope - validated collection or document selection.
 * @param collectionOf - lookup of a live document's current collection.
 * @returns the same document filter for structured tool references, when the question narrows the scope.
 */
export function composeKnowledgeQuestion(ctx: Context, scope: KnowledgeQuestionScope,
  collectionOf: (id: KnowledgeId) => CollectionId | undefined,
): ((id: KnowledgeId) => boolean) | undefined {
  const tools = ctx.get('tools')
  if (tools === undefined) throw new Error('Knowledge questions require the knowledge tools plugin.')
  const selected = scope.documents === undefined ? undefined : new Set(scope.documents.map(document => document.id))
  const collectionId = scope.collection?.id
  const allowed = new Set([
    ...documentTools,
    ...selected === undefined ? collectionTools : ['knowledge_search', 'knowledge_grep'],
    ...selected === undefined && collectionId === undefined ? ['knowledge_list'] : [],
  ])
  const permits = selected !== undefined ? (id: KnowledgeId) => selected.has(id)
    : collectionId === undefined ? undefined : (id: KnowledgeId) => collectionOf(id) === collectionId
  tools.presentAs('native')
  tools.restrict({ allow: [...allowed] })
  tools.guard((exec) => {
    if (!allowed.has(exec.name)) return 'Knowledge questions only permit read-only knowledge tools.'
    const args = exec.arguments as Record<string, unknown> | null
    if (permits !== undefined && documentTools.includes(exec.name)
      && (typeof args?.id !== 'string' || !permits(args.id as KnowledgeId))) {
      return 'Read and outline only the documents in this question’s source scope.'
    }
    if (collectionId !== undefined && collectionTools.includes(exec.name) && args?.collection_id !== collectionId
      && (selected === undefined || args?.collection_id !== undefined)) {
      return 'Use the collection_id of this question’s library.'
    }
    return undefined
  })
  return permits
}
