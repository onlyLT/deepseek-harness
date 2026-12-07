/** Read-only evidence recovery through the mounted source index. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KnowledgeIndex, scanKnowledgeRoots } from '../src/library-index.ts'
import type { CollectionId } from '../src/types.ts'

const policy = 'policy' as CollectionId
const other = 'other' as CollectionId
const limits = { maxFileBytes: 16_000, maxTextCharacters: 8_000, maxDocuments: 50 }

function wiki(properties: string): string { return `---\n${properties}\n---\n# 申报办理指南\n` }

describe('legacy Wiki source preview', () => {
  it('attaches exact originals from the same root and keeps name-only candidates read-only', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-legacy-source-'))
    try {
      const library = join(directory, '库')
      const second = join(directory, '另一库')
      await Promise.all([
        mkdir(join(library, '制度', '办理'), { recursive: true }),
        mkdir(join(library, '原文库', '旧版'), { recursive: true }),
        mkdir(join(second, '原文库'), { recursive: true }),
      ])
      const subject = join(library, '制度', '办理', '项目指南.md')
      const body = wiki(`原文:\n  - 原文库/申报 办法.pdf\n  - "[表格](原文库/${encodeURIComponent('民政 附表.pdf')}#page=3)"\n来源: 旧目录收录`)
      await Promise.all([
        writeFile(subject, body),
        writeFile(join(library, '制度', '歧义.md'), wiki('原文: 申报 办法.pdf')),
        writeFile(join(library, '制度', '单候选.md'), wiki('原文: 民政 附表.pdf')),
        writeFile(join(library, '原文库', '申报 办法.pdf'), '新版原文'),
        writeFile(join(library, '原文库', '旧版', '申报 办法.pdf'), '历史版本'),
        writeFile(join(library, '原文库', '民政 附表.pdf'), '附表原文'),
        writeFile(join(second, '原文库', '唯一外库.pdf'), '外库原文'),
        writeFile(join(library, '制度', '不在本库.md'), wiki('原文: 唯一外库.pdf')),
        writeFile(join(library, 'index.md'), '# 旧目录'),
      ])
      const records = await scanKnowledgeRoots([{ id: policy, name: '样例政策库', path: library },
        { id: other, name: '样例其他库', path: second }], limits, new AbortController().signal)
      const index = new KnowledgeIndex(10, 10)
      index.replace(records)
      const preview = index.legacySourcePreview(policy, 0, 10)
      const linked = preview.items.find(row => row.relativePath.endsWith('项目指南.md'))!
      expect(linked.references[1]?.label).toBe('原文库/民政 附表.pdf')
      expect(linked).toMatchObject({ state: 'linked', nativeSourceIds: [], omittedReferences: 0,
        references: [{ status: 'matched' }, { status: 'matched' }, { field: '来源', status: 'missing' }] })
      expect(preview).toMatchObject({ total: 4, summary: { linked: 1, needs_review: 3 } })
      expect(index.read(linked.id).links.map(item => item.relativePath).sort())
        .toEqual(['原文库/民政 附表.pdf', '原文库/申报 办法.pdf'].sort())
      expect(index.get(linked.id)?.sourceIds).toEqual([])
      for (const [filename, status, candidates] of [['歧义.md', 'ambiguous', 2], ['单候选.md', 'candidate', 1], ['不在本库.md', 'missing', 0]] as const) {
        const page = preview.items.find(row => row.relativePath.endsWith(filename))!
        expect(page.references[0]?.status).toBe(status)
        expect(page.references[0]?.candidates).toHaveLength(candidates)
        expect(page.suggestedSourceIds).toEqual([])
        expect(index.read(page.id).links).toEqual([])
        expect(index.read(page.id).referenceIssues?.map(issue => issue.reason)).toEqual([status === 'candidate' ? 'missing' : status])
      }
      expect(await readFile(subject, 'utf8')).toBe(body)
      const onlyFirst = index.legacySourcePreview(policy, 0, 1)
      expect(onlyFirst.items).toEqual(preview.items.slice(0, 1))
      expect(index.legacySourcePreview(policy, onlyFirst.nextOffset!, 10).items).toEqual(preview.items.slice(1))
      const pageBudget = Buffer.byteLength(JSON.stringify(onlyFirst))
      expect(index.legacySourcePreview(policy, 0, 10, pageBudget)).toEqual(onlyFirst)
      expect(() => index.legacySourcePreview(policy, 0, 1, pageBudget - 1)).toThrow('response byte limit')
      index.replace(records.filter(record => record.document.relativePath !== '原文库/申报 办法.pdf'))
      expect(index.legacySourcePreview(policy, 0, 10).summary.linked).toBe(0)
      expect(index.read(linked.id).links.map(item => item.relativePath)).toEqual(['原文库/民政 附表.pdf'])
      index.replace([])
      expect(index.legacySourcePreview(policy, 0, 10).total).toBe(0)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('rejects foreign and malformed references and retains declared IDs independently of legacy values', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-legacy-bounds-'))
    try {
      const original = join(directory, 'raw')
      await mkdir(original)
      await writeFile(join(original, '正常.pdf'), '原文')
      const configured = [{ id: policy, name: '测试库', path: directory }]
      const first = await scanKnowledgeRoots(configured, limits, new AbortController().signal)
      const native = first[0]!.document.id
      await Promise.all([
        writeFile(join(directory, '原文验证.md'), wiki(`sourceIds:\n  - ${native}\n原文:\n  - ../../正常.pdf\n  - "[越界](%2e%2e/正常.pdf)"\n  - "file:///ignored/private.pdf"\n  - "https://example.invalid/正常.pdf"\n  - "[坏编码](raw/%FF.pdf)"\n  - { file: raw/正常.pdf }`)),
        writeFile(join(directory, '空元数据.md'), '# 无来源记录'),
        writeFile(join(directory, '坏元数据.md'), wiki('原文: [未关闭')),
        writeFile(join(directory, '来源过多.md'), wiki(`原文:\n${Array.from({ length: 17 }, () => '  - raw/正常.pdf').join('\n')}`)),
      ])
      const index = new KnowledgeIndex(10, 10)
      index.replace(await scanKnowledgeRoots(configured, limits, new AbortController().signal))
      const preview = index.legacySourcePreview(policy, 0, 10)
      expect(preview.summary).toEqual({ linked: 0, needs_review: 1, missing_metadata: 1, invalid_metadata: 2 })
      const imported = preview.items.find(row => row.relativePath === '原文验证.md')!
      expect(imported.nativeSourceIds).toEqual([native])
      expect(imported.suggestedSourceIds).toEqual([])
      expect(imported.references.map(reference => reference.status)).toEqual(['outside', 'outside', 'outside', 'outside', 'invalid', 'invalid'])
      expect(imported.references.every(reference => reference.label === '')).toBe(true)
      expect(index.read(imported.id).links.map(item => item.id)).toEqual([native])
      expect(preview.items.find(row => row.relativePath === '来源过多.md')).toMatchObject({
        state: 'needs_review', omittedReferences: 1, suggestedSourceIds: [native],
      })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
