/** Keyless organization adapter exercising the real document tools and scoped write guard. */
import { LlmAdapter, ToolCallId, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'

/** Reads one fictional original and stages a cited revision through the topic Agent's scoped tools. */
export class KnowledgeTopicWikiModel extends LlmAdapter {
  /** Tool names and responses observed by the keyless model. */
  readonly trace: string[] = []
  /**
   * @param sourceId - the original selected in the topic browser.
   * @param evidence - the exact source line permitted for the generated Wiki.
   */
  constructor(private readonly sourceId: string, private readonly evidence: { line: number; quote: string }) { super() }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, contextWindow: 100_000 })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const names = options.tools?.map(tool => tool.name).sort()
    this.trace.push(`tools=${names?.join(',') ?? ''}`)
    if (names?.join(',') !== 'knowledge_open,knowledge_outline,knowledge_read,knowledge_stage_topic_wiki') {
      throw new Error('The topic Agent exposed tools outside its scope.')
    }
    const blocks = options.messages.flatMap(message => message.content)
    const results = blocks.filter(block => block.type === 'tool-result')
    this.trace.push(`results=${JSON.stringify(results.map(block => block.content.map(item => item.type === 'text' ? item.text : item.type)))}`)
    if (results.length === 2) {
      if (results[1]?.isError) throw new Error('The topic draft was refused.')
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    const { line, quote } = this.evidence
    if (results.length === 1 && (results[0]?.isError || !results[0]?.content.some(item => item.type === 'text' && item.text.includes(quote)))) {
      throw new Error('The selected original did not supply its expected evidence.')
    }
    const reading = results.length === 0
    const id = ToolCallId(reading ? 'topic-read' : 'topic-stage')
    const name = reading ? 'knowledge_read' : 'knowledge_stage_topic_wiki'
    const args = JSON.stringify(reading ? { id: this.sourceId, start_line: line, line_limit: 1 }
      : { title: '应急报备主题 Wiki', content: '申报前应填写联络表。〔1〕',
        evidence: [{ id: this.sourceId, line, end_line: line, quote }] })
    yield { type: 'block-start', index: 0, blockType: 'tool-call' }
    yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
  }
}

/** Keyless question fixture that checks selected-source tool access and cites the authorized passage. */
export class KnowledgeQuestionModel extends LlmAdapter {
  /** @param selectedId - the policy selected in the browser.
   * @param otherId - a document outside the selection. */
  constructor(private readonly selectedId: string, private readonly otherId: string) { super() }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, contextWindow: 100_000 })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const names = options.tools?.map(tool => tool.name).sort()
    if (names?.join(',') !== 'knowledge_outline,knowledge_read') throw new Error('Selected-source question exposed tools outside its scope.')
    const blocks = options.messages.flatMap(message => message.content)
    if (!blocks.some(block => block.type === 'text' && block.text.includes('申报要附什么材料？'))) {
      throw new Error('The scoped question is missing from the recorded conversation.')
    }
    const results = blocks.filter(block => block.type === 'tool-result')
      .map(block => block.content.filter(item => item.type === 'text').map(item => item.text).join(''))
    if (results.length < 2) {
      const id = ToolCallId(`question-read-${String(results.length)}`)
      const name = 'knowledge_read'
      const args = JSON.stringify({ id: results.length === 0 ? this.otherId : this.selectedId, start_line: 8, line_limit: 1 })
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (!results[0]?.includes('this question’s source scope') || !results[1]?.includes('项目申报应附绩效目标')) {
      throw new Error('The selected policy was unavailable or a document outside the selection was disclosed.')
    }
    const text = '项目申报应附绩效目标。依据《政策乙》第 8 行。'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Deterministic model fixture for scoped curation and automatic Wiki publication. */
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
      case 6: {
        const result = options.messages.flatMap(message => message.content).filter(block => block.type === 'tool-result').at(-1)
        const body = result?.content.filter(block => block.type === 'text').map(block => block.text).join('')
        if (body?.includes('organized')) {
          call = { name: 'knowledge_save_upload_wiki', args: {
            title: `${source.title} Wiki`, content: '## 整编摘要\n年度绩效目标要随新增项目一并填写。',
          } }
        }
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

/** Deterministic vision route for an uploaded image and its logged Wiki publication. */
export class KnowledgeImageModel extends LlmAdapter {
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, contextWindow: 100_000, inputModalities: ['text', 'image'] })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const blocks = options.messages.flatMap(message => message.content)
    const calls = blocks.filter(block => block.type === 'tool-call')
    if (calls.length >= 2) {
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    const reading = calls.length === 0
    if (!reading && !blocks.some(block => block.type === 'tool-result' && block.content.some(result => result.type === 'image'))) {
      throw new Error('Image upload did not reach the configured vision model.')
    }
    const id = ToolCallId(reading ? 'image-read' : 'image-wiki')
    const name = reading ? 'knowledge_read_upload_image' : 'knowledge_save_upload_wiki'
    const args = JSON.stringify(reading ? { page: 1 } : { title: '图片整编 Wiki', content: '## 图片识读\n图中标明年度绩效目标。' })
    yield { type: 'block-start', index: 0, blockType: 'tool-call' }
    yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
    yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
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
