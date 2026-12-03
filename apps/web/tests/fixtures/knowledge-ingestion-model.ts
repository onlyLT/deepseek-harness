/** Keyless organization adapter exercising the real document tools and scoped write guard. */
import { LlmAdapter, ToolCallId, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'

/** Deterministic model fixture: reject a foreign write, then read, draft and submit the uploaded source. */
export class KnowledgeIngestionModel extends LlmAdapter {
  /** @param foreignId - another document that the Agent must be unable to modify. */
  constructor(private readonly foreignId: string,
    private readonly beforeStart?: (source: { id: string; collectionId: string; title: string }) => Promise<void>,
    private readonly quoteOverride?: (title: string, quote: string) => string) { super() }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, contextWindow: 100_000 })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.tools?.some(tool => ['bash', 'pwsh', 'knowledge_write_wiki'].includes(tool.name))) throw new Error('Organization exposed an unrelated write tool.')
    const text = options.messages.flatMap(message => message.content).filter(block => block.type === 'text')
      .map(block => block.text).find(value => value.includes('当前资料：\n'))
    if (text === undefined) throw new Error('Organization prompt did not identify its source.')
    const source = JSON.parse(text.split('当前资料：\n').at(-1)!) as { id: string; collectionId: string; title: string }
    const calls = options.messages.flatMap(message => message.content).filter(block => block.type === 'tool-call')
    if (calls.length === 0) await this.beforeStart?.(source)
    let call: { name: string; args: object } | undefined
    switch (calls.length) {
      case 0: call = { name: 'knowledge_classify', args: { id: this.foreignId, category: '不可写入', tags: [] } }; break
      case 1: call = { name: 'knowledge_open', args: { collection_id: source.collectionId } }; break
      case 2: call = { name: 'knowledge_read', args: { id: source.id, start_line: 1, line_limit: 1 } }; break
      case 3: call = { name: 'knowledge_curate', args: { id: source.id, action: 'read' } }; break
      case 4: {
        const results = options.messages.flatMap(message => message.content).filter(block => block.type === 'tool-result')
        const result = results.at(-2)
        const body = result?.content.filter(block => block.type === 'text').map(block => block.text).join('')
        const read = JSON.parse(body ?? '') as { content: string }
        const current = JSON.parse(results.at(-1)?.content.filter(block => block.type === 'text').map(block => block.text).join('') ?? '') as { revision: string | null }
        call = { name: 'knowledge_curate', args: { id: source.id, action: 'draft',
          ...(current.revision === null ? {} : { revision: current.revision }),
          fields: [{ key: 'summary', value: '新增项目应填写年度绩效目标。' }, { key: 'sourceLocation', value: '第1行' }],
          evidence: [{ id: source.id, line: 1, end_line: 1, quote: this.quoteOverride?.(source.title, read.content.trimEnd()) ?? read.content.trimEnd() }], note: '已提取原文要求并校验。' } }
        break
      }
      case 5: {
        const result = options.messages.flatMap(message => message.content).filter(block => block.type === 'tool-result').at(-1)
        const body = result?.content.filter(block => block.type === 'text').map(block => block.text).join('')
        const draft = JSON.parse(body ?? '') as { revision: string }
        call = { name: 'knowledge_curate', args: { id: source.id, action: 'complete', revision: draft.revision } }
        break
      }
    }
    if (call !== undefined) {
      const id = ToolCallId(`organization-${String(calls.length)}`)
      const args = JSON.stringify(call.args)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: call.name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: call.name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: '整编结果已保存并通过自动校验，原文依据见第1行。' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '整编结果已保存，原文依据见第1行，等待人工复核。' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Deterministic library manager proposing an inactive draft through the guarded tools. */
export class KnowledgeRulesModel extends LlmAdapter {
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, contextWindow: 100_000 })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    if (options.tools?.some(tool => ['bash', 'pwsh', 'knowledge_write_wiki', 'knowledge_classify'].includes(tool.name))) throw new Error('Rule proposals exposed unrelated write tools.')
    const blocks = options.messages.flatMap(message => message.content)
    const prompt = blocks.filter(block => block.type === 'text').map(block => block.text).find(text => text.includes('知识库 ID：'))
    const id = prompt?.split('知识库 ID：').at(-1)?.trim()
    if (id === undefined) throw new Error('Rule proposal did not identify its library.')
    const calls = blocks.filter(block => block.type === 'tool-call')
    let call: { name: string; args: object } | undefined
    if (calls.length === 0) call = { name: 'knowledge_rules_draft', args: { action: 'save', collection_id: 'policies', purpose: '不允许更改其他库', profile: 'general', tags: [], content: '不允许写入' } }
    if (calls.length === 1) call = { name: 'knowledge_rules_draft', args: { action: 'read', collection_id: id } }
    if (calls.length === 2) call = { name: 'knowledge_index', args: { collection_id: id } }
    if (calls.length === 3) {
      const result = blocks.filter(block => block.type === 'tool-result').at(-2)
      const body = result?.content.filter(block => block.type === 'text').map(block => block.text).join('')
      const { draft } = JSON.parse(body ?? '') as { draft: { revision: string; purpose: string; content: string } }
      call = { name: 'knowledge_rules_draft', args: { action: 'save', collection_id: id, revision: draft.revision,
        purpose: draft.purpose, profile: 'general', tags: [], content: `${draft.content}\n\n## 专项要求\n- 区分年度与地区，保留来源和引用位置。` } }
    }
    if (call !== undefined) {
      const callId = ToolCallId(`rules-${String(calls.length)}`)
      const args = JSON.stringify(call.args)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: callId, name: call.name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name: call.name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: '规程草稿已保存，请在库设置中确认具体版本。' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '规程草稿已保存，请在库设置中确认具体版本。' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
