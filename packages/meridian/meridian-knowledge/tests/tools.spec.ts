/** Knowledge tool behavior through the ordinary validating, rendering tool registry. */

import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import * as knowledgeTools from '../src/tools.ts'
import type {
  CollectionId, KnowledgeClassification, KnowledgeDocument, KnowledgeId, KnowledgeRead, KnowledgeSearch, KnowledgeWikiWrite,
} from '../src/types.ts'

const ID = brandString<KnowledgeId>('policy-one')
const COLLECTION = brandString<CollectionId>('policy')
const DOCUMENT: KnowledgeDocument = {
  id: ID, collectionId: COLLECTION, title: '采购支出标准', name: '采购支出标准.md',
  relativePath: 'wiki/采购支出标准.md', kind: 'wiki', status: 'ready', extension: '.md',
  category: '政府采购', tags: ['支出标准'], bytes: 24, updatedAt: '2026-11-12T00:00:00.000Z',
  readOnly: true, excerpt: '采购项目须核对适用条件。',
}

function stubLibrary() {
  const read = vi.fn(async (_id: KnowledgeId): Promise<KnowledgeRead> => ({
    document: DOCUMENT, content: '第一条财政支出。第二条适用条件。', links: [], backlinks: [], unresolvedLinks: [],
  }))
  return {
    catalog: vi.fn(() => ({
      collections: [{ id: COLLECTION, name: '政策库', documents: 1, sources: 0, wikiPages: 1, ready: 1 }],
      uploadBytes: 1024, documentTextCharacters: 1000,
    })),
    search: vi.fn((_query: KnowledgeSearch) => ({ items: [DOCUMENT], total: 1 })),
    read,
    readForAgent: (id: KnowledgeId) => read(id),
    parse: vi.fn(async (_id: KnowledgeId) => DOCUMENT),
    classify: vi.fn(async (request: KnowledgeClassification) => ({
      ...DOCUMENT, category: request.category, tags: request.tags,
    })),
    writeWiki: vi.fn(async (request: KnowledgeWikiWrite) => ({
      ...DOCUMENT, title: request.title, readOnly: false,
    })),
  }
}

async function fixture(config: knowledgeTools.Config = {}) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const library = stubLibrary()
  ctx.provide('meridianKnowledge', library)
  const fiber = ctx.plugin(knowledgeTools, config)
  await fiber
  let sequence = 0
  const call = (name: string, args: unknown, signal = new AbortController().signal) => ctx.tools.execute({
    name, arguments: args, signal, callId: ToolCallId(`knowledge-test-${String(++sequence)}`),
  })
  return { ctx, fiber, library, call }
}

describe('shared knowledge tools', () => {
  it('reads imported and stale records with policy fields and advances over blank lines', async () => {
    const { call, library } = await fixture()
    const document = { ...DOCUMENT, importedStatus: '原件已变更', wikiNeedsReview: true as const }
    library.read.mockResolvedValue({ document, policy: { documentNumber: '示例〔2026〕1号' },
      content: '开头\n\n末尾', links: [], backlinks: [] })
    const first = await call('knowledge_read', { id: ID, start_line: 2, line_limit: 1 })
    expect(first.value).toMatchObject({ document, policy: { documentNumber: '示例〔2026〕1号' },
      offset: 3, content: '\n', nextOffset: 4, truncated: true })
    expect((await call('knowledge_read', { id: ID, offset: 1, line_limit: 1 })).value)
      .toMatchObject({ content: '头', nextOffset: 2 })
  })

  it('accepts recorded upload times through the validating read, parse and classification tools', async () => {
    const { library, call } = await fixture()
    const uploadedAt = '2026-01-02T03:04:05.000Z'
    const document = { ...DOCUMENT, uploadedAt }
    library.read.mockResolvedValueOnce({ document, content: '原文', links: [], backlinks: [] })
    library.parse.mockResolvedValueOnce(document)
    library.classify.mockResolvedValueOnce(document)
    const read = await call('knowledge_read', { id: ID })
    expect(read.isError).not.toBe(true)
    expect(read.value).toMatchObject({ document: { uploadedAt } })
    for (const [name, args] of [['knowledge_parse', { id: ID }],
      ['knowledge_classify', { id: ID, category: DOCUMENT.category, tags: DOCUMENT.tags }]] as const) {
      const result = await call(name, args)
      expect(result.isError).not.toBe(true)
      expect(result.value).toMatchObject({ uploadedAt })
    }
  })

  it('publishes model descriptions and removes every tool with its plugin fiber', async () => {
    const { ctx, fiber } = await fixture()
    const schemas = ctx.tools.schemas()
    expect(schemas.map(schema => schema.name)).toEqual([
      'knowledge_list', 'knowledge_search', 'knowledge_read', 'knowledge_parse', 'knowledge_classify', 'knowledge_write_wiki',
      'knowledge_index', 'knowledge_rules_draft', 'knowledge_open', 'knowledge_grep', 'knowledge_outline', 'knowledge_curate',
    ])
    await expect(`${JSON.stringify(schemas, null, 2)}\n`).toMatchFileSnapshot('./expected/knowledge-tools.json')
    await fiber.dispose()
    expect(ctx.tools.schemas()).toEqual([])
  })

  it('returns collection counts and search citations without server absolute paths', async () => {
    const { library, call } = await fixture()
    const listed = await call('knowledge_list', {})
    expect(listed.isError).not.toBe(true)
    expect(listed.value).toEqual({ collections: library.catalog().collections })
    const result = await call('knowledge_search', {
      query: '采购', collection_id: COLLECTION, kind: 'wiki', sort: 'updated_desc', limit: 5, offset: 0,
      field: 'all', quality: 'review', passage_limit: 3,
    })
    expect(result.isError).not.toBe(true)
    expect(result.value).toEqual({ items: [DOCUMENT], total: 1 })
    expect(library.search).toHaveBeenCalledWith({
      query: '采购', collectionId: COLLECTION, kind: 'wiki', sort: 'updated_desc', limit: 5, offset: 0, maxBytes: 65_536,
      field: 'all', quality: 'review', passageLimit: 3,
    })
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.value) }])
  })

  it('keeps field matches and excerpts separate from the generic document preview', async () => {
    const { library, call } = await fixture()
    const hit = { ...DOCUMENT, quality: 'readable', matchedBy: 'title' }
    library.search.mockReturnValueOnce({ items: [hit], total: 1 })
    const result = await call('knowledge_search', { query: '采购', field: 'title' })
    expect(result.value).toMatchObject({ items: [{ id: ID, matchedBy: 'title' }] })
    expect(JSON.stringify(result.content)).not.toContain(DOCUMENT.excerpt)
  })

  it('paginates read text with explicit continuation and full source identity', async () => {
    const { call } = await fixture({ readCharacters: 8 })
    const first = await call('knowledge_read', { id: ID, limit: 999 })
    expect(first.isError).not.toBe(true)
    expect(first.value).toEqual({
      document: DOCUMENT, content: '第一条财政支出。', offset: 0, nextOffset: 8, totalCharacters: 16,
      truncated: true, startLine: 1, endLine: 1, totalLines: 1,
      links: { items: [], offset: 0, nextOffset: 0, total: 0, truncated: false },
      backlinks: { items: [], offset: 0, nextOffset: 0, total: 0, truncated: false },
      unresolvedLinks: { items: [], offset: 0, nextOffset: 0, total: 0, truncated: false },
      referenceIssues: { items: [], offset: 0, nextOffset: 0, total: 0, truncated: false },
    })
    const second = await call('knowledge_read', { id: ID, offset: 8 })
    expect(second.value).toMatchObject({ content: '第二条适用条件。', nextOffset: 16, truncated: false })
  })

  it('reads index pages with thousands of references through independent bounded pages', async () => {
    const { library, call } = await fixture()
    const links = Array.from({ length: 1920 }, (_, index): KnowledgeDocument => ({
      ...DOCUMENT, id: brandString<KnowledgeId>(`source-${String(index)}`),
      title: `财政政策依据文件 ${String(index)}`, relativePath: `wiki/财政政策依据文件-${String(index)}.md`,
    }))
    library.read.mockResolvedValue({
      document: DOCUMENT, content: '财政项目索引', links, backlinks: links.slice(0, 64),
      unresolvedLinks: Array.from({ length: 121 }, (_, index) => `原文库/未找到的政策-${String(index)}.pdf`),
    })
    const first = await call('knowledge_read', { id: ID, reference_limit: 999 })
    expect(first.isError).not.toBe(true)
    expect(first.value).toMatchObject({
      content: '财政项目索引', truncated: false,
      links: { offset: 0, nextOffset: 20, total: 1920, truncated: true },
      backlinks: { offset: 0, nextOffset: 20, total: 64, truncated: true },
      unresolvedLinks: { offset: 0, nextOffset: 20, total: 121, truncated: true },
    })
    expect(Buffer.byteLength(JSON.stringify(first.value), 'utf8')).toBeLessThanOrEqual(65_536)
    const last = await call('knowledge_read', {
      id: ID, links_offset: 1900, backlinks_offset: 60, unresolved_offset: 120, reference_limit: 20,
    })
    expect(last.isError).not.toBe(true)
    expect(last.value).toMatchObject({
      links: { offset: 1900, nextOffset: 1920, total: 1920, truncated: false },
      backlinks: { offset: 60, nextOffset: 64, total: 64, truncated: false },
      unresolvedLinks: {
        items: ['原文库/未找到的政策-120.pdf'], offset: 120, nextOffset: 121, total: 121, truncated: false,
      },
    })
  })

  it('keeps unsupported parsing status and diagnostic visible to the model', async () => {
    const { library, call } = await fixture()
    const unsupported: KnowledgeDocument = {
      ...DOCUMENT, kind: 'source', status: 'unsupported', extension: '.pdf',
      error: 'This PDF has no extractable text; OCR is required.', excerpt: '',
    }
    library.parse.mockResolvedValue(unsupported)
    const result = await call('knowledge_parse', { id: ID })
    expect(result.isError).not.toBe(true)
    expect(result.value).toEqual(unsupported)
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(unsupported) }])
  })

  it('passes exact classification and source citations to shared writes', async () => {
    const { library, call } = await fixture()
    const classified = await call('knowledge_classify', { id: ID, category: '预算编制', tags: ['定额'] })
    expect(classified.value).toMatchObject({ category: '预算编制', tags: ['定额'] })
    const written = await call('knowledge_write_wiki', {
      collection_id: COLLECTION, title: '预算与采购', content: '依据 [[采购支出标准]]。',
      source_ids: [ID], tags: ['预算'], category: '预算编制', id: 'managed-page',
    })
    expect(written.isError).not.toBe(true)
    expect(library.writeWiki).toHaveBeenCalledWith({
      collectionId: COLLECTION, title: '预算与采购', content: '依据 [[采购支出标准]]。',
      sourceIds: [ID], tags: ['预算'], category: '预算编制', id: 'managed-page',
    })
  })

  it('rejects malformed model arguments before they can reach the library', async () => {
    const { library, call } = await fixture()
    for (const [name, args] of [
      ['knowledge_read', { id: '' }],
      ['knowledge_read', { id: ID, offset: -1 }],
      ['knowledge_read', { id: ID, limit: 0 }],
      ['knowledge_read', { id: ID, reference_limit: 0 }],
      ['knowledge_read', { id: ID, links_offset: -1 }],
      ['knowledge_read', { id: ID, backlinks_offset: -1 }],
      ['knowledge_read', { id: ID, unresolved_offset: -1 }],
      ['knowledge_search', { query: '', limit: 1.5 }],
      ['knowledge_search', { query: '', sort: 'unknown' }],
      ['knowledge_search', { query: '示例', quality: 'approved' }],
      ['knowledge_search', { query: '示例', passage_limit: 0 }],
      ['knowledge_classify', { id: ID, category: '  ', tags: [] }],
      ['knowledge_write_wiki', { collection_id: COLLECTION, title: 'x', content: '', source_ids: [] }],
    ] as const) {
      expect((await call(name, args)).isError).toBe(true)
    }
    expect(library.read).not.toHaveBeenCalled()
    expect(library.search).not.toHaveBeenCalled()
    expect(library.classify).not.toHaveBeenCalled()
    expect(library.writeWiki).not.toHaveBeenCalled()
  })

  it('bounds complete UTF-8 results including metadata, at the exact byte limit', async () => {
    const catalog = { collections: stubLibrary().catalog().collections }
    const bytes = Buffer.byteLength(JSON.stringify(catalog), 'utf8')
    const exact = await fixture({ maxResultBytes: bytes })
    expect((await exact.call('knowledge_list', {})).isError).not.toBe(true)
    const short = await fixture({ maxResultBytes: bytes - 1 })
    const overflow = await short.call('knowledge_list', {})
    expect(overflow.isError).toBe(true)
    expect(JSON.stringify(overflow.content)).toContain('maxResultBytes')
    const tiny = await fixture({ maxResultBytes: 1 })
    expect((await tiny.call('knowledge_search', { query: '' })).isError).toBe(true)
  })

  it('refuses pre-aborted writes without changing the library', async () => {
    const { library, call } = await fixture()
    const controller = new AbortController()
    controller.abort()
    const result = await call('knowledge_classify', { id: ID, category: '预算', tags: [] }, controller.signal)
    expect(result.isError).toBe(true)
    expect(library.classify).not.toHaveBeenCalled()
  })
})
