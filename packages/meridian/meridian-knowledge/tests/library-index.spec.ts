/** Source import and reference behavior using isolated read-only corpus fixtures. */
import { mkdtemp, mkdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { KnowledgeIndex, scanKnowledgeRoots, type IndexedKnowledge } from '../src/library-index.ts'
import { policyNumberTerm } from '../src/search-terms.ts'
import type { CollectionId, KnowledgeGrepResult, KnowledgeId, KnowledgeSearch, KnowledgeSort } from '../src/types.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function corpus(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'dsh-knowledge-index-'))
  roots.push(path)
  return path
}

const limits = { maxFileBytes: 20_000, maxTextCharacters: 10_000, maxDocuments: 30 }
const collection = 'policy' as CollectionId
const signal = (): AbortSignal => new AbortController().signal

function record(id: string, relativePath: string, content: string, collectionId = collection): IndexedKnowledge {
  return { path: relativePath, content, sourceIds: [], document: {
    id: id as KnowledgeId, collectionId, title: relativePath.split('/').at(-1)?.replace(/\.md$/u, '') ?? id,
    relativePath, name: relativePath.split('/').at(-1) ?? id, extension: relativePath.endsWith('.md') ? 'md' : 'pdf',
    kind: relativePath.endsWith('.md') ? 'wiki' : 'source', status: 'ready', category: '', tags: [], bytes: content.length,
    updatedAt: '2026-01-01T00:00:00.000Z', readOnly: true, excerpt: content,
  } }
}

describe('shared knowledge source index', () => {
  it('sorts the complete filtered result before paging with stable ties and sort-bound cursors', () => {
    const index = new KnowledgeIndex(100, 100)
    const entries = [
      ['a', '标准2', 30, '2026-03-01', 'failed'],
      ['b', '标准10', 10, '2026-01-01', 'unparsed'],
      ['c', '标准2', 30, '2026-03-01', 'ready'],
      ['d', '标准1', 20, '2026-02-01', 'unsupported'],
    ] as const
    const records = entries.map(([id, title, bytes, updatedAt, status]) => {
      const value = record(id, `${title}.md`, '标准正文')
      return { ...value, document: { ...value.document, bytes, updatedAt: `${updatedAt}T00:00:00.000Z`, status } }
    })
    index.replace([...records, record('outside', '标准0.md', '标准正文', 'other' as CollectionId)])
    const orders: Record<KnowledgeSort, readonly string[]> = {
      relevance: ['d', 'a', 'c', 'b'], title_asc: ['d', 'a', 'c', 'b'], title_desc: ['b', 'a', 'c', 'd'],
      updated_desc: ['a', 'c', 'd', 'b'], updated_asc: ['b', 'd', 'a', 'c'],
      size_desc: ['a', 'c', 'd', 'b'], size_asc: ['b', 'd', 'a', 'c'], status: ['c', 'b', 'd', 'a'],
    }
    for (const sort of Object.keys(orders) as KnowledgeSort[]) {
      const request = { query: '标准', collectionId: collection, sort, limit: 1 }
      const first = index.search(request)
      const ids = first.items.map(item => item.id)
      let cursor = first.nextCursor
      while (cursor) {
        const page = index.search({ ...request, cursor })
        ids.push(...page.items.map(item => item.id)); cursor = page.nextCursor
      }
      expect(ids, sort).toEqual(orders[sort])
      expect(index.search({ ...request, offset: 2 }).items[0]?.id).toBe(orders[sort][2])
      expect(() => index.search({ ...request, sort: sort === 'status' ? 'title_asc' : 'status', cursor: first.nextCursor! })).toThrow('another query')
    }
    index.replace([...records].reverse())
    expect(index.search({ query: '', sort: 'size_desc' }).items.map(item => item.id)).toEqual(orders.size_desc)
  })

  it('resolves balanced Markdown destinations, nested labels and explicit cross-library references', () => {
    const index = new KnowledgeIndex(100, 100)
    index.setCollections([{ id: collection, name: '样例甲库' }, { id: 'projects' as CollectionId, name: '样例乙库' }])
    const policy = record('policy', 'wiki/样例手册(附页).md', '# 样例手册')
    const funding = record('funding', 'wiki/样例资金细则.md', '# 样例资金细则')
    const page = record('index', 'index.md', '[手册](wiki/样例手册(附页).md)\n'
      + '[[[样例资金细则]]（示例字〔2099〕17号）](wiki/样例资金细则.md)\n'
      + '[escaped](wiki/样例手册\\(附页\\).md)')
    const cross = record('project', 'wiki/样例项目.md', '[资金细则](../../样例甲库/wiki/样例资金细则.md)', 'projects' as CollectionId)
    index.replace([policy, funding, page, cross])
    expect(index.read(page.document.id).links.map(item => item.id).sort()).toEqual(['funding', 'policy'])
    expect(index.read(page.document.id).unresolvedLinks).toEqual([])
    expect(index.read(cross.document.id).links.map(item => item.id)).toEqual(['funding'])
    const broken = record('broken', '样例缺失链接.md', '[outside](../../outside.pdf) [[缺失样例]]\n[broken](wiki/样例')
    index.upsert(broken)
    expect(index.read(broken.document.id).referenceIssues?.map(issue => issue.reason)).toEqual(['outside', 'missing', 'invalid'])
  })

  it('supports all-word, any-word and phrase matching with scope coverage and source locations', () => {
    const index = new KnowledgeIndex(100, 100)
    const first = record('first', 'wiki/标准.md', '# 劳务标准\n讲课费执行当地标准。\n评审费另行规定。')
    const second = record('second', 'wiki/采购.md', '采购服务费')
    const binary = record('binary', 'raw/a.pdf', '')
    index.replace([first, second, { ...binary, document: { ...binary.document, status: 'unparsed' } }])
    expect(index.search({ query: '讲课费 评审费', mode: 'all' }).items.map(item => item.id)).toEqual(['first'])
    expect(index.search({ query: '采购 讲课费', mode: 'any' }).total).toBe(2)
    expect(index.search({ query: '当地标准', mode: 'phrase' }).items[0]?.match).toMatchObject({ line: 2, column: 6, heading: '劳务标准' })
    expect(index.search({ query: '没有这个词' })).toMatchObject({ outcome: 'incomplete', coverage: { documents: 3, ready: 2, unparsed: 1 } })
    expect(index.search({ query: '没有这个词', field: 'title' }).outcome).toBe('no_match')
    expect(index.search({ query: '没有这个词', extension: 'md' }).outcome).toBe('no_match')
  })

  it('ranks nearby Chinese terms and returns their passage below the YAML metadata', () => {
    const index = new KnowledgeIndex(10, 10)
    const distant = record('a', '甲.md', '出差住宿费\n' + '示例附页。\n'.repeat(80) + '另定办公费限额。')
    const close = record('b', '乙.md', '---\ntags: 出差住宿费限额\n---\n出差\n' + '附表\n'.repeat(100)
      + '## Page 5\n出差人员住宿费每晚限额为350元。')
    const incomplete = record('c', '丙.md', '出差人员住宿费另定。餐费按限期和总额执行。')
    const raw = record('d', '丁.md', '住宿费按标准执行。')
    index.replace([distant, close, incomplete, raw])
    for (const query of ['出差住宿费限额', '出差住宿费限额是多少？', '出差 住宿费 限额']) {
      const result = index.search({ query })
      expect(result.items.map(item => item.id)).toEqual(['b', 'a'])
      expect(result.items[0]?.match).toMatchObject({ line: 106, column: 1, page: 5 })
      expect(result.items[0]?.match?.excerpt).toContain('住宿费每晚限额为350元')
    }
    expect(index.search({ query: '出差住宿费限额', mode: 'phrase' }).items.map(hit => hit.id)).toEqual(['b'])
    expect(index.search({ query: '出差住宿费限额', mode: 'phrase' }).items[0]?.match).toBeUndefined()
    expect(index.search({ query: '出差住宿费限额 其他', mode: 'any' }).items.map(hit => hit.id)).toEqual(['b', 'a'])
    expect(index.search({ query: '出差住宿费限额', field: 'title' }).total).toBe(0)
    expect(index.search({ query: '出差住酒店每晚能报多少钱？' }).items.map(hit => hit.id)).toEqual(['b'])
    expect(index.search({ query: '出差住酒店每晚能报多少钱？', mode: 'phrase' }).total).toBe(0)
    expect(index.search({ query: '多少钱' }).total).toBe(0)
    index.upsert(record('d', '丁.md', 'Cafe\u0301 金额'))
    expect(index.search({ query: '金额' }).items[0]?.match).toMatchObject({ line: 1, column: 7 })
  })

  it('keeps distant terms searchable without presenting intervening pages as a single citation', () => {
    const index = new KnowledgeIndex(10, 10)
    const unrelated = '无关材料。\n'.repeat(80)
    index.replace([record('policy', '政策.pdf', '## Page 1\n住宿费按规定执行。\n' + unrelated + '## Page 5\n限额另见附表。')])
    const hit = index.search({ query: '住宿费 限额', passageLimit: 3 }).items[0]!
    expect(hit.match).toMatchObject({ line: 2, endLine: 2, page: 1, excerpt: '住宿费按规定执行。', partial: true })
    expect(hit.additionalMatches).toMatchObject([{ line: 84, endLine: 84, page: 5, excerpt: '限额另见附表。', partial: true }])
    expect(index.search({ query: '住宿费 限额' }).items[0]?.additionalMatches).toBeUndefined()
    expect(() => index.search({ query: '', passageLimit: 0 })).toThrow('passageLimit')
  })

  it('keeps distinct terms visible despite repeated headers and fits optional excerpts to the response budget', () => {
    const index = new KnowledgeIndex(10, 10)
    const entry = record('files', '附件.pdf', '住宿费另见下表。\r\n'.repeat(20) + '## Page 2\r\n限额只适用于会议室。\r\n')
    index.replace([{ ...entry, document: { ...entry.document, excerpt: '附件目录' } }])
    const query = { query: '住宿费 限额', passageLimit: 2 }
    const multi = index.search(query)
    expect(multi.items[0]?.additionalMatches).toMatchObject([{ line: 22, page: 2, excerpt: '限额只适用于会议室。' }])
    const single = index.search({ ...query, passageLimit: 1 })
    const size = Buffer.byteLength(JSON.stringify(single))
    expect(index.search(query, size)).toEqual(single)
    expect(index.search(query, Buffer.byteLength(JSON.stringify(multi)))).toEqual(multi)
    expect(() => index.search(query, size - 1)).toThrow('exceeds the response budget')
  })

  it('caps excerpts even when a printed document number contains an oversized gap', () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([record('doc', '附件.pdf', '依据示财〔2099〕' + ' '.repeat(5000) + '17号执行')])
    const match = index.search({ query: '示财〔2099〕17号' }).items[0]?.match
    expect(match).toMatchObject({ partial: true, clipped: true })
    expect(match?.excerpt.length).toBeLessThanOrEqual(490)
    expect(index.search({ query: '依据 执行' }).items[0]?.match).toMatchObject({
      partial: true, highlights: [{ start: 0, end: 2 }],
    })
  })

  it('highlights only visible text for terms extending past the located line or excerpt', () => {
    const index = new KnowledgeIndex(10, 10)
    const label = 'A'.repeat(150)
    const suffix = label.slice(1) + 'B'.repeat(120)
    index.replace([record('doc', '目录.txt', 'C' + suffix + '\n下文条件')])
    const phrase = index.search({ query: suffix + '\n下文条件', mode: 'phrase' })
    expect(phrase.items[0]?.match).toMatchObject({ line: 1, endLine: 1, partial: true, highlights: [{ start: 1, end: 241 }] })
    const separate = index.search({ query: 'C' + label.slice(1) + ' ' + suffix })
    expect(separate.items[0]?.match).toMatchObject({ line: 1, partial: true, highlights: [{ start: 0, end: 150 }] })
  })

  it('prefers a complete local clause, retains an exception, and distinguishes metadata-only matches', () => {
    const index = new KnowledgeIndex(10, 10)
    const entry = record('rules', '差旅办法.md', '---\ntags: 示例分类\n---\n# 住宿费\n限额表\n## Page 2\n住宿费每日限额为350元。\n住宿费限额另有规定的，按规定执行。')
    index.replace([entry, record('scattered', '甲.md', '住宿费\n限额')])
    const result = index.search({ query: '住宿费 限额', passageLimit: 2 })
    expect(result.items.map(hit => hit.id)).toEqual(['rules', 'scattered'])
    expect(result.items[0]?.match).toMatchObject({ page: 2, line: 8, endLine: 8, column: 1, excerpt: '住宿费限额另有规定的，按规定执行。' })
    expect(result.items[0]?.additionalMatches).toMatchObject([{ line: 7, excerpt: '住宿费每日限额为350元。' }])
    expect(index.search({ query: '示例分类' }).items[0]).toMatchObject({ matchedBy: 'metadata' })
    expect(index.search({ query: '差旅', field: 'title' }).items[0]).toMatchObject({ matchedBy: 'title' })
    expect(index.search({ query: '示财〔2099〕1号' }, undefined, undefined, new Set([entry.document.id])).items[0])
      .toMatchObject({ matchedBy: 'policy' })
    expect(index.search({ query: '' }).items[0]?.matchedBy).toBeUndefined()
  })

  it('highlights overlapping words once and prefers the body over repeated Markdown headings', () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([record('doc', '规程.md', '# 采购\n## 采购\n采购事项应留档。\n采购资料交经办人。\n采购手续另附。')])
    const hit = index.search({ query: '采购 采购 采购事项' }).items[0]!
    expect(hit.match).toMatchObject({ line: 3, highlights: [{ start: 0, end: 4 }] })
    expect(index.search({ query: '采购' }).items[0]?.match?.line).toBe(3)
    expect(index.search({ query: '采购', passageLimit: 2 }).items[0]?.additionalMatches).toMatchObject([{ line: 4 }])
    expect(policyNumberTerm('〔2099〕17号')).toBe('〔2099〕17号')
    index.upsert(record('expense', '出差有关住宿费相关限额.md', '另见附件。'))
    expect(index.search({ query: '出差住宿费限额', field: 'title' }).items[0]).toMatchObject({ id: 'expense', matchedBy: 'title' })
  })

  it('constrains focused neighbors by current policy number', () => {
    const index = new KnowledgeIndex(10, 10)
    const source = record('policy', '文件.pdf', '以附件为准。')
    const focus = record('note', '汇编.md', '[[文件.pdf]]')
    index.replace([source, { ...focus, sourceIds: [source.document.id] }])
    const request = { field: 'number' as const, focus: focus.document.id }
    expect(index.graph(request, new Set([source.document.id])).nodes).toHaveLength(2)
    expect(index.graph(request, new Set()).nodes).toHaveLength(1)
  })

  it('keeps both sides of an excerpt on Unicode code point boundaries', () => {
    const index = new KnowledgeIndex(10, 10)
    const core = '甲'.repeat(69) + '证据' + '乙'.repeat(179)
    index.replace([record('doc', '示例.md', '首😀' + core + '😀尾')])
    expect(index.search({ query: '证据' }).items[0]?.match?.excerpt).toBe(core)
  })

  it('does not show the clipped remainder of one amount as a smaller amount', () => {
    const index = new KnowledgeIndex(10, 10)
    const core = '甲'.repeat(66) + '条款' + '乙'.repeat(177)
    const line = '之前为１，３５０元' + core + '−12.50元。'
    index.replace([record('numbers', '标准.pdf', line)])
    const match = index.search({ query: '条款' }).items[0]?.match
    expect(match).toMatchObject({ excerpt: core, excerptColumn: line.indexOf(core) + 1, clipped: true,
      highlights: [{ start: 66, end: 68 }] })
  })

  it('returns exact UTF-16 positions in long and normalized lines without exposing neighboring properties', () => {
    const index = new KnowledgeIndex(10, 10)
    const line = '文'.repeat(900) + 'Cafe\u0301 绩效目标' + '尾'.repeat(900)
    index.replace([record('doc', '资料.md', '---\ntitle: 示例\n---\n' + line)])
    const { match } = index.search({ query: 'Café 目标' }).items[0]!
    expect(match).toMatchObject({ column: 901, line: 4, endLine: 4, clipped: true })
    expect(match!.excerpt.length).toBeLessThanOrEqual(490)
    expect(line.slice(match!.excerptColumn - 1, match!.excerptColumn - 1 + match!.excerpt.length)).toBe(match!.excerpt)
    expect(match!.highlights.map(({ start, end }) => match!.excerpt.slice(start, end))).toEqual(['Cafe\u0301', '目标'])
  })

  it('facets scoped hits before pagination and keeps review decisions aligned with graphs and cursors', () => {
    const ready = record('source', '原件.pdf', '交通费')
    const stale = record('wiki', '说明.md', '交通费')
    const scan = record('scan', '扫描.pdf', '交通费')
    const missing = record('missing', '交通费.pdf', '')
    const other = record('other', '另库.md', '交通费')
    const selected = new Set([ready.document.id, stale.document.id, scan.document.id, missing.document.id])
    const index = new KnowledgeIndex(10, 10, undefined, id => id === stale.document.id)
    index.replace([ready, stale, { ...scan, document: { ...scan.document,
      ocr: { engine: 'windows', unscored: true, pages: 1, reviewPages: 0, vision: false } } },
    { ...missing, document: { ...missing.document, status: 'unparsed' } }, other])
    const search = (request: KnowledgeSearch) => index.search(request, undefined, undefined, undefined, selected)
    const filter = { query: '交通费', quality: 'review' as const, limit: 1 }
    const first = search(filter)
    expect(first).toMatchObject({ total: 2, qualityCounts: { readable: 1, review: 2, unavailable: 1 },
      coverage: { documents: 2, ready: 2 }, items: [{ id: 'scan' }] })
    expect(search({ ...filter, cursor: first.nextCursor! }).items).toMatchObject([{ id: 'wiki', wikiNeedsReview: true }])
    expect(() => search({ ...filter, quality: 'readable', cursor: first.nextCursor! })).toThrow('another query')
    expect(search({ ...filter, quality: 'unavailable' }).items[0]?.id).toBe('missing')
    expect(search({ ...filter, quality: 'readable' }).items[0]?.id).toBe('source')
    expect(search({ ...filter, kind: 'source' }).qualityCounts).toEqual({ readable: 1, review: 1, unavailable: 1 })
    expect(index.graph({ query: filter.query, quality: 'review' }).nodes.map(item => item.id).sort())
      .toEqual(['scan', 'wiki'])
  })

  it('keeps inferred terms together while allowing explicit terms to match across fields', () => {
    const index = new KnowledgeIndex(10, 10)
    const source = record('source', '原件.md', '---\ntags: 年度\n---\n适用范围另定。')
    index.replace([{ ...source, document: { ...source.document, tags: ['年度'] } }])
    expect(index.search({ query: '适用年度' }).total).toBe(0)
    expect(index.search({ query: '适用 年度' }).total).toBe(1)
  })

  it('matches year-bracket variants and requires the other terms even when a published number matches', () => {
    const index = new KnowledgeIndex(10, 10)
    const raw = record('raw', '原始规则.md', '依据示例财〔2099〕17号\n' + '示例正文。\n'.repeat(100) + '规定住宿费限额。')
    const wrong = record('wrong', '旧规则.md', '示例财〔2099〕18号，规定住宿费。')
    const policy = record('policy', '政策原文.md', '住宿费按附表执行。')
    const unrelated = record('other', '相关文件.md', '补助费按附表执行。')
    index.replace([raw, wrong, policy, unrelated])
    const ids = new Set([policy.document.id, unrelated.document.id])
    for (const query of ['示例财[2099]17号 住宿费', '住宿费 示例财（２０９９）１７号', '示例财【2099】17号住宿费',
      '示例财[2099]17号，住宿费', '住宿费+示例财〔2099〕17号']) {
      const request = { query }
      expect(policyNumberTerm(query)).toMatch(/^示例财.*号$/u)
      expect(index.search(request).items.map(hit => hit.id)).toEqual(['raw'])
      expect(index.search(request).items[0]?.match?.line).toBe(102)
      expect(index.search(request, undefined, undefined, ids).items.map(hit => hit.id)).toEqual(['policy', 'raw'])
      expect(index.graph(request, ids).nodes.map(node => node.id)).toEqual(['policy', 'raw'])
    }
    expect(policyNumberTerm('示例财 【２０９９】 １７号 住宿费')).toBe('示例财 【２０９９】 １７号')
    expect(policyNumberTerm('示例财[2099]17号 住宿费', 'phrase')).toBe('示例财[2099]17号 住宿费')
    expect(index.search({ query: '示例财[2099]17号 住宿费', mode: 'phrase' }).total).toBe(0)
    expect(index.search({ query: '示例财[2099]17号 住宿费', field: 'title' }, undefined, undefined, ids).total).toBe(0)
    index.upsert(record('other-title', '示例财〔2099〕17号住宿费摘要.md', '附录'))
    expect(index.search({ query: '示例财[2099]17号 住宿费' }, undefined, undefined, ids).items[0]?.id).toBe('policy')
  })

  it('matches spaced document numbers in originals while preserving the exact printed text and offsets', () => {
    const line = '示财　〔 ２０９９ 〕 １７ 号，住宿费最高为３５０元。'
    const records = [record('exact', '原件.pdf', '## Page 8\n' + line),
      record('another', '说明.pdf', '示财〔2099〕117号，住宿费最高为1350元。'),
      ...Array.from({ length: 10 }, (_, n) => record('extra-' + String(n), '示例.pdf', '费用报销'))]
    for (const budget of [0, 40, 4096]) {
      const index = new KnowledgeIndex(10, 10, budget)
      index.replace(records)
      for (const query of ['示财[2099]17号', '示财【２０９９】１７号', '示财 〔2099〕 17 号', '示财〔2 0 9 9〕1 7号']) {
        const result = index.search({ query })
        expect(result.items.map(item => item.id)).toEqual(['exact'])
        const match = result.items[0]!.match!
        expect(match).toMatchObject({ line: 2, page: 8, column: 1, excerpt: line })
        expect(match.highlights.map(range => line.slice(range.start, range.end))).toEqual(['示财　〔 ２０９９ 〕 １７ 号'])
        const clause = index.search({ query: query + ' 住宿费' }).items[0]?.match
        expect(clause?.column).toBe(line.indexOf('住宿费') + 1)
      }
      expect(index.search({ query: '350元' }).items.map(item => item.id)).toEqual(['exact'])
    }
  })

  it('rejects suffixes of other amounts and highlights a subsequent whole amount', () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([record('near', '1350元.pdf', '1350元、1,350元、-350元、2.350元和15%。'),
      record('exact', '原件.pdf', '1350元、350元和５％。')])
    for (const query of ['350元', '３５０元', '350 元', '5%']) {
      const result = index.search({ query })
      expect(result.items.map(item => item.id)).toEqual(['exact'])
      expect(result.items[0]?.match?.column).toBe(query === '5%' ? 12 : 7)
    }
    expect(index.search({ query: '350元', field: 'title' }).total).toBe(0)
    index.replace([record('scan', '扫描.pdf', '本项为３５０　元，比例 ５ ％，另有一笔350\n元。')])
    const hit = index.search({ query: '350元 5%' }).items[0]?.match
    expect(hit?.highlights.map(range => hit.excerpt.slice(range.start, range.end))).toEqual(['３５０　元', '５ ％'])
    expect(index.search({ query: '350元', passageLimit: 3 }).items[0]?.additionalMatches).toBeUndefined()
  })

  it('matches comma-grouped amounts without merging unrelated numbers, losing units or changing the printed rate', () => {
    const index = new KnowledgeIndex(10, 10)
    const rate = '１,３５０.５０ 元/间'
    const line = '合同总额1,230,000元，标准为' + rate + '，需按实结算。'
    index.replace([record('contract', '合同.pdf', line),
      record('others', '其他.pdf', '350.50元/间，123,00,00元，13,50.50元/间，1350.50万元。')])
    for (const query of ['1350.50元/间', '1,350.50 元', '1230000元']) {
      const result = index.search({ query })
      expect(result.items.map(row => row.id)).toEqual(['contract'])
      const { match } = result.items[0]!
      expect(match!.highlights.map(range => line.slice(range.start, range.end)))
        .toEqual([query === '1230000元' ? '1,230,000元' : query.includes('/') ? rate : rate.slice(0, -2)])
    }
    expect(index.search({ query: '350.50元/间' }).items.map(row => row.id)).toEqual(['others'])
    expect(index.search({ query: '按实结算' }).items[0]?.match?.column).toBe(line.indexOf('按实结算') + 1)
    expect(index.search({ query: '1230000万元' }).total).toBe(0)
    expect(index.search({ query: '1350.5元' }).total).toBe(0)
  })

  it('uses raw offsets when case expansion and composition cancel each other', () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([record('mixed', '示例.txt', 'İ 目标 e\u0301')])
    expect(index.search({ query: '目标' }).items[0]?.match).toMatchObject({
      line: 1, column: 3, highlights: [{ start: 2, end: 4 }],
    })
  })

  it('applies review and status before sorting and pagination, expiring cursors after review changes', () => {
    const old = record('old', 'A限额.md', '限额摘要')
    const stale = new Set([old.document.id])
    const index = new KnowledgeIndex(10, 10, undefined, id => stale.has(id))
    const source = record('source', 'B原件.pdf', '住宿费每晚限额')
    const unavailable = record('bad', 'C限额.pdf', '')
    index.replace([old, source, { ...unavailable, document: { ...unavailable.document, status: 'unparsed' } }])
    const search = (request: KnowledgeSearch) => index.search(request)
    const request = { query: '限额', status: 'ready' as const, limit: 1 }
    const first = search(request)
    expect(first).toMatchObject({ total: 2, coverage: { documents: 2, unparsed: 0 }, items: [{ id: 'source' }] })
    expect(search({ ...request, cursor: first.nextCursor! }).items).toMatchObject([{ id: 'old', wikiNeedsReview: true }])
    expect(search({ ...request, sort: 'title_asc' }).items[0]?.id).toBe('old')
    expect(() => search({ ...request, status: 'failed', cursor: first.nextCursor! })).toThrow('another query')
    stale.clear()
    index.invalidateSearch()
    expect(() => search({ ...request, cursor: first.nextCursor! })).toThrow('expired')
    expect(search(request).items[0]?.id).toBe('old')
  })

  it('limits hits, grep scans, coverage and continuations to the selected documents', async () => {
    const index = new KnowledgeIndex(10, 10)
    const records = ['a', 'b', 'c'].map(id => record(id, `${id}.md`, '住宿费'))
    index.replace(records)
    const selected = new Set(['b', 'c'] as KnowledgeId[])
    const request = { query: '住宿费', limit: 1 }
    const first = index.search(request, undefined, undefined, undefined, selected)
    expect(first).toMatchObject({ total: 2, coverage: { documents: 2 }, items: [{ id: 'b' }] })
    expect(() => index.search({ ...request, cursor: first.nextCursor! })).toThrow('another query')
    expect(index.search(request, undefined, undefined, undefined, new Set())).toMatchObject({
      total: 0, coverage: { documents: 0 }, items: [] })
    const grep = { pattern: '住宿费', limit: 1 }
    const bounds = { maxBytes: 12_000, scanLines: 100, contextLines: 5, patternCharacters: 512 }
    const page = await index.grep(grep, bounds, signal(), selected)
    expect(page).toMatchObject({ items: [{ id: 'b' }], scannedLines: 1, coverage: { documents: 2 } })
    const next = { ...grep, cursor: page.nextCursor! }
    await expect(index.grep(next, bounds, signal())).rejects.toThrow('another query')
    expect((await index.grep(next, bounds, signal(), new Set([...selected].reverse()))).items).toMatchObject([{ id: 'c' }])
  })

  it('resolves explicit Wiki identities and recomputes links when a name appears or an original disappears', () => {
    const index = new KnowledgeIndex(10, 10)
    const original = record('original', '原件.pdf', '', 'other' as CollectionId)
    const page = { ...record('wiki', '专题.md', '[[original]] [[补充]]'), sourceIds: [original.document.id] }
    index.replace([original, page])
    expect(index.read(page.document.id)).toMatchObject({ links: [{ id: 'original' }], unresolvedLinks: ['补充'] })
    const extra = record('extra', '补充.md', '[[wiki|返回]]')
    index.upsert(extra)
    expect(index.read(page.document.id)).toMatchObject({ unresolvedLinks: [], referenceIssues: [], backlinks: [{ id: 'extra' }] })
    expect(index.referenceDiagnostics().size).toBe(0)
    const renamed = record('extra', '已改名.md', '无引用')
    index.upsert(renamed)
    expect(index.read(page.document.id)).toMatchObject({ unresolvedLinks: ['补充'], backlinks: [] })
    index.replace([page, record('decoy', 'original.md', '')])
    expect(index.read(page.document.id)).toMatchObject({ links: [], unresolvedLinks: ['original', '补充'] })
  })

  it('limits title search and its graph to titles or filenames', () => {
    const index = new KnowledgeIndex(10, 10)
    const named = record('named', 'sample/样例规程.md', '# 样例规程\n适用范围见正文。')
    const titled = record('titled', 'sample/原件.pdf', '# 样例附录')
    const body = record('body', '样例规程/正文.md', '参照样例规程。')
    index.replace([named, body, { ...titled, document: { ...titled.document, title: '样例附录' } }])
    const query = { query: '样例', field: 'title' as const, limit: 1 }
    const first = index.search(query)
    expect(first.total).toBe(2)
    expect(first.items[0]?.match).toBeUndefined()
    expect(index.search({ ...query, cursor: first.nextCursor! }).items[0]?.match).toBeUndefined()
    expect(() => index.search({ ...query, field: 'all', cursor: first.nextCursor! })).toThrow('another query')
    expect(index.search({ ...query, field: 'all' }).total).toBe(3)
    expect(index.graph({ query: '样例', field: 'title' }).nodes.map(item => item.id).sort()).toEqual(['named', 'titled'])
  })

  it('fits search pages to UTF-8 bytes without skipping results and rejects stale or mismatched cursors', () => {
    const index = new KnowledgeIndex(100, 100)
    index.replace(Array.from({ length: 100 }, (_, number) => {
      const value = record(`doc-${number}`, `wiki/${String(number).padStart(3, '0')}.md`, '支出标准')
      return { ...value, document: { ...value.document, excerpt: '财政'.repeat(1000) } }
    }))
    const first = index.search({ query: '支出', limit: 100 }, 12_000)
    expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(12_000)
    expect(first.items.length).toBeLessThan(100)
    const ids = first.items.map(item => item.id)
    let cursor = first.nextCursor
    while (cursor) {
      const page = index.search({ query: '支出', limit: 100, cursor }, 12_000)
      ids.push(...page.items.map(item => item.id)); cursor = page.nextCursor
    }
    expect(new Set(ids).size).toBe(100)
    expect(ids).toHaveLength(100)
    expect(() => index.search({ query: '别的词', cursor: first.nextCursor! })).toThrow('another query')
    index.upsert(record('new', '新资料.md', '支出'))
    expect(() => index.search({ query: '支出', cursor: first.nextCursor! })).toThrow('expired')
  })

  it('keeps a document searchable when its policy metadata exceeds the search byte budget', () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([record('policy', '规程.md', '资料正文')])
    const result = index.search({ query: '资料' }, 1024,
      document => ({ ...document, policy: { validity: '适用范围'.repeat(1000) } }))
    expect(result.items[0]?.id).toBe('policy')
    expect(result.items[0]?.policy).toBeUndefined()
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(1024)
  })

  it('retains Unicode, metadata, exact policy and overflow matches when pruning substring candidates', () => {
    const normal = new KnowledgeIndex(10, 10)
    const bounded = new KnowledgeIndex(10, 10, 70)
    const scan = new KnowledgeIndex(10, 10, 0)
    const records = [
      record('first', '库内甲.md', '# 说明\n样例预算正文 以及 Cafe\u0301。'),
      record('second', '样例预算/规程.md', '只命中目录别名'),
      record('third', '库内丙.md', '第三份目标轨迹'),
      record('policy', '精确文号.md', '独立文号回落'),
      ...Array.from({ length: 12 }, (_, n) => record(`extra-${n}`, `样例-${n}.md`, '普通说明')),
    ]
    const indexVariants = [normal, bounded, scan]
    for (const index of indexVariants) index.replace(records)
    const policies = new Set(['policy' as KnowledgeId])
    for (const request of [
      { query: '样例预算正文', mode: 'phrase' },
      { query: '预算', mode: 'all' },
      { query: '目标 预算', mode: 'any' },
      { query: '预算 ab', mode: 'any' },
      { query: '目标轨迹 样例预算', mode: 'any' },
      { query: '目标轨迹 丙', mode: 'all' },
      { query: '目标轨迹 丙', mode: 'any' },
      { query: 'café', mode: 'phrase' },
      { query: '样例预算', field: 'title' },
      { query: '样例预算正文', collectionId: 'other' as CollectionId },
      { query: '完全独立的外部索引' },
    ] as const) {
      const { nextCursor: _expected, ...expected } = scan.search(request, undefined, undefined, policies)
      for (const index of [normal, bounded]) {
        const { nextCursor: _actual, ...actual } = index.search(request, undefined, undefined, policies)
        expect(actual).toEqual(expected)
      }
    }
    const first = normal.search({ query: '', limit: 1 })
    for (const index of indexVariants) {
      index.upsert(record('first', '库内甲.md', '只是新版本'))
      expect(index.search({ query: '样例预算正文' }).total).toBe(0)
      expect(index.search({ query: '只是新版本' }).items.map(item => item.id)).toEqual(['first'])
    }
    normal.replace([])
    expect(() => normal.search({ query: '', cursor: first.nextCursor! })).toThrow('expired')
    expect(normal.search({ query: '' }).coverage?.documents).toBe(0)
  })

  it('retains literal grep pages, line budgets and Unicode case folding when skipping unmatched documents', async () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([
      record('a', '原件甲.md', '没有命中\n空行后的文本\n'),
      record('b', '原件乙.md', '首段\n# 链接\nſource 行正文\npostscript'),
      record('c', '原件丙.md', '仍无命中\n最后一行'),
    ])
    const bounds = { scanLines: 2, maxBytes: 12_000, contextLines: 5, patternCharacters: 512 }
    type ObservedPage = Pick<KnowledgeGrepResult, 'scannedLines' | 'items' | 'truncated'>
    for (const pattern of ['source', '未出现的词']) {
      const pages: ObservedPage[] = []
      const reference: ObservedPage[] = []
      for (const regex of [false, true]) {
        const results = regex ? reference : pages
        let cursor: KnowledgeGrepResult['nextCursor'] = null
        do {
          const result: KnowledgeGrepResult = await index.grep(
            { pattern, regex, ...(cursor ? { cursor } : {}) }, bounds, signal())
          cursor = result.nextCursor
          results.push({ scannedLines: result.scannedLines, items: result.items, truncated: result.truncated })
        } while (cursor !== null)
      }
      expect(pages).toEqual(reference)
      if (pattern === 'source') expect(pages.flatMap(page => page.items)).toHaveLength(1)
    }
  })

  it('expires grep continuations when documents change while a scan yields', async () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([record('a', '资料.md', '普通内容\n'.repeat(510))])
    const request = { pattern: '缺失词条' }
    const bounds = { scanLines: 500, maxBytes: 12_000, contextLines: 5, patternCharacters: 512 }
    const page = index.grep(request, bounds, signal())
    index.upsert(record('a', '资料.md', '新内容'))
    const { nextCursor } = await page
    expect(nextCursor).not.toBeNull()
    await expect(index.grep({ ...request, cursor: nextCursor! }, bounds, signal())).rejects.toThrow('expired')
  })

  it('continues grep after empty scan pages and returns line, section and PDF page positions', async () => {
    const index = new KnowledgeIndex(100, 100)
    index.replace([record('pdf', 'raw/标准.pdf', '## Page 3\n\n普通内容\n劳务费每人每日300元。\n讲课费按课时。')])
    const bounds = { maxBytes: 12_000, scanLines: 2, contextLines: 5, patternCharacters: 512 }
    const first = await index.grep({ pattern: '劳务费|讲课费', regex: true }, bounds, signal())
    expect(first.items).toEqual([])
    expect(first.nextCursor).not.toBeNull()
    const next = await index.grep({ pattern: '劳务费|讲课费', regex: true, cursor: first.nextCursor! }, bounds, signal())
    expect(next.items[0]).toMatchObject({ id: 'pdf', location: { line: 4, page: 3, column: 1 } })
    await expect(index.grep({ pattern: '(a)\\1', regex: true }, bounds, signal())).rejects.toThrow()
    const cancelled = new AbortController(); cancelled.abort(new Error('Cancelled grep'))
    await expect(index.grep({ pattern: '劳务费' }, bounds, cancelled.signal)).rejects.toThrow('Cancelled grep')
  })

  it('returns section offsets without interpreting frontmatter or fenced headings as sections', () => {
    const index = new KnowledgeIndex(10, 10)
    const content = '---\ntitle: 标题\n---\n# 总索引\n\n```md\n# 代码\n```\n## 标准\n正文'
    index.replace([record('index', 'index.md', content)])
    expect(index.outline('index' as KnowledgeId, 0, 1)).toMatchObject({ sections: [{ heading: '总索引', line: 4, offset: content.indexOf('# 总索引') }], nextOffset: 1 })
    expect(index.outline('index' as KnowledgeId, 1, 1).sections).toMatchObject([{ heading: '标准', line: 9 }])
  })
  it('indexes Chinese metadata and UTF-8 bodies while leaving originals and binary content unchanged', async () => {
    const path = await corpus()
    await mkdir(join(path, 'wiki'))
    await mkdir(join(path, '.obsidian'))
    await mkdir(join(path, '工具'))
    const page = '---\n科室: [农业处, 经建处]\n主题: [财政, 预算]\n---\n# 支出标准\n专项资金按预算执行。'
    await writeFile(join(path, 'wiki', '标准.md'), page)
    await writeFile(join(path, '原文.pdf'), Buffer.from([0, 255, 1, 128]))
    await writeFile(join(path, '.obsidian', 'hidden.md'), 'hidden')
    await writeFile(join(path, '工具', 'script.py'), 'hidden')
    const records = await scanKnowledgeRoots([{ id: collection, name: '政策库', path }], limits, signal())
    expect(records).toHaveLength(2)
    const wiki = records.find(entry => entry.document.kind === 'wiki')!
    expect(wiki.document).toMatchObject({ title: '支出标准', category: '农业处 / 经建处', tags: ['财政', '预算'], status: 'ready' })
    expect(wiki.document.excerpt).toBe('专项资金按预算执行。')
    expect(records.find(entry => entry.document.kind === 'source')).toMatchObject({ content: '', document: { status: 'unparsed', bytes: 4 } })
    expect(await readFile(join(path, 'wiki', '标准.md'), 'utf8')).toBe(page)
    const index = new KnowledgeIndex(20, 20)
    index.replace(records)
    expect(index.search({ query: '专项资金 预算' }).items.map(item => item.id)).toEqual([wiki.document.id])
    expect(index.search({ query: '', category: '农业处 / 经建处', extension: '.MD' }).total).toBe(1)
    const again = await scanKnowledgeRoots([{ id: collection, name: '政策库', path }], limits, signal())
    expect(again.map(entry => entry.document.id)).toEqual(records.map(entry => entry.document.id))
  })

  it('keeps malformed YAML searchable and reports bounded text failures explicitly', async () => {
    const path = await corpus()
    await writeFile(join(path, 'metadata.md'), '---\ntags: [unclosed\n---\n# 正文\n部门预算编制')
    await writeFile(join(path, 'large.txt'), 'a'.repeat(101))
    await writeFile(join(path, 'invalid.txt'), Buffer.from([0xff]))
    const records = await scanKnowledgeRoots([{ id: collection, name: '政策库', path }], { ...limits, maxFileBytes: 100 }, signal())
    expect(records.find(entry => entry.document.name === 'metadata.md')?.document).toMatchObject({ status: 'ready', title: '正文' })
    expect(records.find(entry => entry.document.name === 'metadata.md')?.document.error).toContain('Invalid YAML')
    expect(records.filter(entry => entry.document.status === 'failed')).toHaveLength(2)
    const index = new KnowledgeIndex(20, 20)
    index.replace(records)
    expect(index.search({ query: '部门预算' }).total).toBe(1)
    await expect(scanKnowledgeRoots([{ id: collection, name: '政策库', path }], { ...limits, maxDocuments: 1 }, signal())).rejects.toThrow('maxDocuments')
    const tooLong = await scanKnowledgeRoots([{ id: collection, name: '政策库', path }], { ...limits, maxTextCharacters: 2 }, signal())
    expect(tooLong.every(entry => entry.document.status === 'failed')).toBe(true)
  })

  it('keeps Markdown originals distinct from Wiki pages and excludes ancillary instructions', async () => {
    const path = await corpus()
    await mkdir(join(path, '原文库'))
    await mkdir(join(path, 'wiki'))
    await mkdir(join(path, 'raw'))
    await writeFile(join(path, '原文库', '三定方案.md'), '# 三定方案\n机构职责原文')
    await writeFile(join(path, 'raw', '预算.MD'), '# 年度预算')
    await writeFile(join(path, 'wiki', '职责.md'), '[[三定方案]]')
    await writeFile(join(path, 'CLAUDE.md'), 'agent instructions')
    await writeFile(join(path, 'wiki', 'AGENTS.md'), 'agent instructions')
    await writeFile(join(path, 'README.md'), 'corpus instructions')
    const records = await scanKnowledgeRoots([{ id: collection, name: '三定方案库', path }], limits, signal())
    expect(records.map(item => [item.document.name, item.document.kind]).sort()).toEqual([
      ['三定方案.md', 'source'], ['职责.md', 'wiki'], ['预算.MD', 'source'],
    ].sort())
    const index = new KnowledgeIndex(20, 20)
    index.replace(records)
    const wiki = records.find(item => item.document.kind === 'wiki')!
    expect(index.read(wiki.document.id).links).toEqual([expect.objectContaining({ name: '三定方案.md', kind: 'source' })])
    expect(index.graph({ kind: 'source', extension: 'MD', category: '原文库' }).nodes)
      .toEqual([expect.objectContaining({ title: '三定方案', kind: 'source' })])
  })

  it('never follows directory junctions or symlinks outside the collection', async () => {
    const path = await corpus()
    const outside = await corpus()
    await writeFile(join(outside, 'private.md'), 'outside')
    const link = join(path, 'linked')
    await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
    try {
      expect(await scanKnowledgeRoots([{ id: collection, name: '政策库', path }], limits, signal())).toEqual([])
      await expect(scanKnowledgeRoots([{ id: collection, name: '政策库', path: link }], limits, signal())).rejects.toThrow('real directory')
    } finally { await unlink(link) }
    const abort = new AbortController()
    abort.abort(new Error('stop import'))
    await expect(scanKnowledgeRoots([{ id: collection, name: '政策库', path }], limits, abort.signal)).rejects.toThrow('stop import')
  })

  it('resolves relative, encoded, Obsidian, and cross-library references without guessing ambiguous names', () => {
    const index = new KnowledgeIndex(20, 20)
    const source = record('source', '原文/政策 文件.pdf', '')
    const main = record('main', 'wiki/首页.md', [
      '[[规则|查看]] [[重复]] [[跨库]] [[不存在]]',
      '[政策](../原文/政策%20文件.pdf#page=1)',
      '[外网](https://example.com/规则.md) [外部](../../outside.pdf)',
      '`[[代码]]`\n```md\n[[代码]]\n```',
    ].join('\n'))
    index.replace([main, record('rule', 'wiki/规则.md', ''), source,
      record('duplicate-a', 'a/重复.md', ''), record('duplicate-b', 'b/重复.md', ''),
      record('cross', 'wiki/跨库.md', '', 'projects' as CollectionId), record('code', 'wiki/代码.md', '')])
    expect(index.read('main' as KnowledgeId).links.map(item => item.id).sort()).toEqual(['cross', 'rule', 'source'])
    expect(index.read('main' as KnowledgeId).unresolvedLinks).toEqual(['重复', '不存在', '../../outside.pdf'])
    expect(index.read('source' as KnowledgeId).backlinks.map(item => item.id)).toEqual(['main'])
    expect(index.graph({}).edges).toContainEqual({ source: 'main', target: 'source', kind: 'source' })
    expect(index.graph({ collectionId: collection }).edges.some(edge => edge.target === 'cross')).toBe(false)
    expect(index.graph({ limit: 2 }).truncated).toBe(true)
    expect(() => index.graph({ limit: 21 })).toThrow('limit')
  })

  it('reports unindexed originals while preserving valid citations and excluding ordinary external URLs', () => {
    const index = new KnowledgeIndex(20, 20)
    const source = record('source', '原文/政策.pdf', '')
    const wiki = record('wiki', 'wiki/政策.md', [
      '---', '原文: "../../outside.pdf"', '来源: "[[../原文/政策.pdf]]"', '---',
      '[absolute](file:///E:/external/policy.pdf) [[E:\\external\\policy.pdf]]',
      '[web](https://example.com/page) [anchor](#heading) [bad](%broken.pdf)',
    ].join('\n'))
    index.replace([source, wiki])
    expect(index.read('wiki' as KnowledgeId).unresolvedLinks).toEqual(expect.arrayContaining([
      '../../outside.pdf', 'E:\\external\\policy.pdf', 'file:///E:/external/policy.pdf', '%broken.pdf',
    ]))
    expect(index.read('wiki' as KnowledgeId)).toMatchObject({
      links: [expect.objectContaining({ id: 'source' })],
    })
  })

  it('updates citations and search results only from the newly published record', () => {
    const index = new KnowledgeIndex(2, 3)
    const original = record('original', '原文.pdf', '项目支出')
    const wiki = record('wiki', '知识.md', '专项资金')
    index.replace([original, wiki])
    expect(index.search({ query: '项目支出' }).items.map(item => item.id)).toEqual(['original'])
    index.upsert({ ...wiki, content: '新部门预算', sourceIds: ['original' as KnowledgeId] })
    expect(index.search({ query: '专项资金' }).total).toBe(0)
    expect(index.read('wiki' as KnowledgeId).links.map(item => item.id)).toEqual(['original'])
    expect(index.read('original' as KnowledgeId).backlinks.map(item => item.id)).toEqual(['wiki'])
    expect(index.search({ query: '', limit: 1, offset: 1 })).toMatchObject({ total: 2, items: [expect.any(Object)] })
    expect(() => index.search({ query: '', offset: -1 })).toThrow('offset')
    expect(() => index.search({ query: '', limit: 3 })).toThrow('limit')
    expect(() => index.read('missing' as KnowledgeId)).toThrow('Unknown')
    index.replace([])
    expect(index.graph({})).toEqual({ nodes: [], edges: [], truncated: false })
  })

  it('focuses an arbitrary page and its neighbors before applying the graph limit', () => {
    const index = new KnowledgeIndex(5, 2)
    index.replace([
      record('a', 'A.md', '[[B]] [[C]]'), record('b', 'B.md', ''), record('c', 'C.md', ''),
      record('z', 'Z.md', '[[Y]]'), record('y', 'Y.md', ''), record('raw', 'A.pdf', ''),
    ])
    expect(index.graph({}).nodes.map(item => item.id)).toEqual(['a', 'b'])
    expect(index.graph({ focus: 'z' as KnowledgeId })).toEqual({
      nodes: [expect.objectContaining({ id: 'z' }), expect.objectContaining({ id: 'y' })],
      edges: [{ source: 'z', target: 'y', kind: 'link' }], truncated: false,
    })
    expect(index.graph({ focus: 'a' as KnowledgeId }).truncated).toBe(true)
    expect(index.graph({ focus: 'z' as KnowledgeId, query: 'absent' }).nodes.map(item => item.id)).toEqual(['z'])
    expect(() => index.graph({ focus: 'missing' as KnowledgeId })).toThrow('Unknown knowledge document')
  })

  it('keeps linked sources in a bounded overview and excludes isolated documents when requested', () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([
      record('a', 'A.md', '[source](a.pdf)'), record('c', 'C.md', '[source](c.pdf)'),
      record('raw-a', 'a.pdf', ''), record('raw-c', 'c.pdf', ''), record('isolated', 'Solo.md', ''),
    ])
    const overview = index.graph({ limit: 2 })
    expect(overview.nodes.map(({ id }) => id)).toEqual(['a', 'raw-a'])
    expect(overview.edges).toEqual([{ source: 'a', target: 'raw-a', kind: 'source' }])
    expect(overview).toMatchObject({ truncated: true, omittedNodes: 3 })
    expect(index.graph({ relation: 'source', connectedOnly: true, limit: 3 })).toMatchObject({
      nodes: [{ id: 'a' }, { id: 'raw-a' }], truncated: true, omittedNodes: 2,
    })
    expect(index.graph({ relation: 'link', connectedOnly: true })).toEqual({ nodes: [], edges: [], truncated: false })
    expect(index.graph({ kind: 'wiki', relation: 'source', connectedOnly: true })).toEqual({ nodes: [], edges: [], truncated: false })
  })

  it('follows the selected citation direction and keeps paths inside the active filters', () => {
    const index = new KnowledgeIndex(10, 10)
    const focus = 'focus' as KnowledgeId
    index.replace([
      record(focus, 'Focus.md', '[[First]] [[Blocked]] [[Cross]] [source](raw.pdf)'),
      record('first', 'First.md', '[[Focus]] [[Second]] example'), record('second', 'Second.md', 'example'),
      record('incoming', 'Incoming.md', '[[Focus]] example'), record('blocked', 'Blocked.md', '[[Hidden]]'),
      record('hidden', 'Hidden.md', 'example'), record('cross', 'Cross.md', 'example', 'other' as CollectionId),
      record('raw', 'raw.pdf', 'example'),
    ])
    const scope = { focus, query: 'example', collectionId: collection, relation: 'link' } as const
    const outgoing = { ...scope, direction: 'outgoing', depth: 2 } as const
    expect(index.graph(outgoing)).toEqual({
      nodes: [expect.objectContaining({ id: focus }), expect.objectContaining({ id: 'first' }), expect.objectContaining({ id: 'second' })],
      edges: [{ source: focus, target: 'first', kind: 'link' }, { source: 'first', target: 'second', kind: 'link' }],
      truncated: false,
    })
    expect(index.graph({ ...outgoing, limit: 2 })).toMatchObject({
      nodes: [{ id: focus }, { id: 'first' }], edges: [{ source: focus, target: 'first' }], truncated: true, omittedNodes: 1,
    })
    expect(index.graph({ ...scope, direction: 'incoming' }).nodes.map(({ id }) => id)).toEqual([focus, 'first', 'incoming'])
    expect(index.graph({ ...scope, relation: 'source', direction: 'outgoing' }).edges).toEqual([
      { source: focus, target: 'raw', kind: 'source' },
    ])
    index.upsert(record('first', 'First.md', '[[Focus]] example'))
    expect(index.graph(outgoing).nodes.map(({ id }) => id)).toEqual([focus, 'first'])
  })

  it('keeps references encoded as CommonMark entities, autolinks or plain YAML values', () => {
    const index = new KnowledgeIndex(10, 10)
    index.replace([
      record('encoded', 'Encoded.md', '&#91;&#91;Target&#93;&#93;'),
      record('yaml', 'Policy.md', '---\r\n来源: raw.pdf\r\n---\r\n正文'),
      record('target', 'Target.md', 'ordinary text'),
      record('raw', 'raw.pdf', '<file:///E:/outside.pdf>'),
    ])
    expect(index.read('encoded' as KnowledgeId).links.map(({ id }) => id)).toEqual(['target'])
    expect(index.read('yaml' as KnowledgeId).links.map(({ id }) => id)).toEqual(['raw'])
    expect(index.read('raw' as KnowledgeId).referenceIssues).toContainEqual({ target: 'file:///E:/outside.pdf', reason: 'outside', line: 1 })
  })
})
