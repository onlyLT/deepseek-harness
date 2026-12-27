/** Approved rule hashes, immutable fiscal drafts, review gates and recycle-bin isolation. */
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MeridianKnowledge from '../src/index.ts'
import { KnowledgeStore } from '../src/store.ts'
import type { CollectionId, KnowledgeCurationDraft } from '../src/types.ts'

const roots: string[] = []
const contexts: Context[] = []
const collection = 'policy' as CollectionId
afterEach(async () => {
  for (const context of contexts.splice(0)) await context.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function paths() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-organization-'))
  roots.push(root)
  const source = join(root, 'sources')
  await mkdir(source)
  const rule = join(source, 'CLAUDE.md')
  const original = join(source, '规则.md')
  await writeFile(rule, '# 库级规程\n区分政策依据、申报佐证与资金下达。\n')
  await writeFile(original, '# 劳务标准\n劳务费每人每日300元。\n')
  return { root, source, rule, original, managed: join(root, 'managed') }
}

async function mount(files: Awaited<ReturnType<typeof paths>>) {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.provide('agents', {})
  ctx.provide('agentDefaultModel', {})
  ctx.provide('workspaceRegistry', {})
  await ctx.plugin(MeridianKnowledge, { roots: [{ id: collection, name: '政策库', path: files.source }], dataDir: files.managed,
    ocrEngine: 'off', autoOrganizeUploads: false })
  return { ctx, service: ctx.meridianKnowledge }
}

describe('knowledge organization', () => {
  it('creates inactive library rule drafts and only activates the exact confirmed version', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const library = await service.createCollection({ name: '采购标准库', purpose: '共享采购支出标准，保留年度和地区条件。' })
    const initial = await service.openCollection(library.id)
    expect(initial.ruleDraft).toMatchObject({ profile: 'standard', purpose: '共享采购支出标准，保留年度和地区条件。' })
    expect(initial.settings.managedRule).toBeUndefined()
    expect(initial.rules).toEqual([])
    const draft = initial.ruleDraft!
    await expect(service.approveCollectionRules({ id: library.id, revision: draft.revision, sha256: '0'.repeat(64) })).rejects.toThrow('changed')
    await service.approveCollectionRules({ id: library.id, revision: draft.revision, sha256: draft.sha256 })
    const edited = await service.saveCollectionRuleDraft({ ...draft, content: `${draft.content}\n新增规则：区分配置标准与支出标准。` })
    expect((await service.openCollection(library.id)).settings.managedRule?.revision).toBe(draft.revision)
    await expect(service.approveCollectionRules({ id: library.id, revision: draft.revision, sha256: draft.sha256 })).rejects.toThrow('changed')
    await expect(service.saveCollectionRuleDraft({ ...draft, content: '过期编辑' })).rejects.toThrow('changed')
    const restarted = await mount(files)
    const restored = await restarted.service.openCollection(library.id)
    expect(restored.ruleDraft?.revision).toBe(edited.revision)
    expect(restored.ruleHistory).toHaveLength(2)
    expect(restored.rules[0]).toMatchObject({ status: 'approved', content: draft.content })
    expect(await readFile(files.rule, 'utf8')).toContain('区分政策依据')
  })

  it('maintains generated indexes across uploads, classification, Wiki writes and recycle-bin restoration', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const library = await service.createCollection({ name: '自动目录库' })
    const original = await service.upload({ collectionId: library.id, name: '资料.txt', data: Buffer.from('原始内容。').toString('base64') })
    await service.classify({ id: original.id, category: '政府采购', tags: ['支出标准'] })
    const wiki = await service.writeWiki({ collectionId: library.id, title: '采购主题', content: '原文内容见引用。', sourceIds: [original.id] })
    const index = await service.readCollectionIndex({ id: library.id })
    expect(index.content).toContain('### 政府采购')
    expect(index.content).toContain(`documents/${original.id}.md`)
    expect(index.content).toContain(`documents/${wiki.id}.md`)
    expect(await readFile(index.path, 'utf8')).toBe(index.content)
    const first = await service.readCollectionIndex({ id: library.id, limit: 9 })
    const next = await service.readCollectionIndex({ id: library.id, offset: first.nextOffset!, limit: 9 })
    expect(first.content + next.content).toBe(index.content.slice(0, 18))
    await service.deleteDocuments([original.id])
    expect((await service.readCollectionIndex({ id: library.id })).content).not.toContain(original.id)
    await service.restoreDocuments([original.id])
    expect((await service.readCollectionIndex({ id: library.id })).content).toContain(original.id)
    expect(await readFile(files.original, 'utf8')).toContain('劳务费每人每日300元。')
  })

  it('completes organization without human review and invalidates changed rules or source evidence', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const library = await service.createCollection({ name: '共享资料库', purpose: '财政资料检索' })
    const document = await service.upload({ collectionId: library.id, name: '依据.txt', data: Buffer.from('项目应附绩效目标。').toString('base64') })
    const draft = await service.saveCuration({ id: document.id, fields: [{ key: 'summary', value: '项目应附绩效目标。' }, { key: 'sourceLocation', value: '第1行' }],
      evidence: [{ id: document.id, line: 1, endLine: 1, quote: '不存在的原文' }], calculations: [], note: '' })
    await expect(service.completeCuration({ id: document.id, revision: draft.record!.revision })).rejects.toThrow('Confirm the library')
    const rule = (await service.openCollection(library.id)).ruleDraft!
    await service.approveCollectionRules({ id: library.id, revision: rule.revision, sha256: rule.sha256 })
    await expect(service.completeCuration({ id: document.id, revision: draft.record!.revision })).rejects.toThrow('validation issues')
    const valid = await service.saveCuration({ ...draft.record!, evidence: [{ id: document.id, line: 1, endLine: 1, quote: '项目应附绩效目标。' }] })
    expect((await service.completeCuration({ id: document.id, revision: valid.record!.revision })).state).toBe('organized')
    const nextRule = await service.saveCollectionRuleDraft({ ...rule, content: `${rule.content}\n新增适用范围。` })
    await service.approveCollectionRules({ id: library.id, revision: nextRule.revision, sha256: nextRule.sha256 })
    expect(service.curation(document.id).state).toBe('draft')
    expect(service.curation(document.id).issues.map(issue => issue.code)).toContain('rules_changed')
  })

  it('requires a quoted standard or a validated calculation under the same rate basis', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const library = await service.createCollection({ name: '培训支出标准库', purpose: '支出标准' })
    const rule = (await service.openCollection(library.id)).ruleDraft!
    await service.approveCollectionRules({ id: library.id, revision: rule.revision, sha256: rule.sha256 })
    const quote = '县内培训，食宿限额每人每天350元。补助50元/人天。'
    const { id } = await service.upload({ collectionId: library.id, name: '标准.txt', data: Buffer.from(quote).toString('base64') })
    const save = (value: string, unit: string, revision?: string, calculations: KnowledgeCurationDraft['calculations'] = []) =>
      service.saveCuration({ id, ...(revision ? { revision } : {}), fields: [
        { key: 'value', value }, { key: 'unit', value: unit }, { key: 'conditions', value: '县内培训' },
        { key: 'policyBasis', value: '甲办法第二条' }, { key: 'sourceLocation', value: '第1行' },
      ], evidence: [{ id, line: 1, endLine: 1, quote }], calculations, note: '' })
    const wrong = await save('800', '元/人天')
    expect(wrong.issues).toContainEqual(expect.objectContaining({ code: 'amount_evidence', field: 'value' }))
    await expect(service.completeCuration({ id, revision: wrong.record!.revision })).rejects.toThrow('amount_evidence')
    const wrongUnit = await save('350', '元/间夜', wrong.record!.revision)
    expect(wrongUnit.issues.map(issue => issue.code)).toContain('amount_evidence')
    const equivalent = await save('0.035', '万元/人日', wrongUnit.record!.revision)
    expect(equivalent.issues).toEqual([])
    const calculation = { label: '合计', operation: 'sum' as const, operands: ['350', '450'], expected: '800', unit: '元/人天' }
    const invented = await save('800', '元/人天', equivalent.record!.revision, [calculation])
    expect(invented.calculations[0]?.passed).toBe(true)
    expect(invented.issues.map(issue => issue.code)).toContain('operand_evidence')
    const verified = await save('400', '元/人天', invented.record!.revision,
      [{ ...calculation, operands: ['350', '50'], expected: '400' }])
    expect((await service.completeCuration({ id, revision: verified.record!.revision })).state).toBe('organized')
  })

  it('invalidates completed organization when approved root instructions change on refresh', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const guide = await service.openCollection(collection)
    await service.saveCollectionSettings({ ...guide.settings, rules: guide.rules.map(({ name, sha256 }) => ({ name, sha256 })) })
    const id = service.search({ query: '劳务费' }).items[0]!.id
    const draft = await service.saveCuration({ id, fields: [{ key: 'summary', value: '劳务费每日300元。' }, { key: 'sourceLocation', value: '第2行' }],
      evidence: [{ id, line: 2, endLine: 2, quote: '劳务费每人每日300元。' }], calculations: [], note: '' })
    expect((await service.completeCuration({ id, revision: draft.record!.revision })).state).toBe('organized')
    await writeFile(files.rule, '# 已修改规程\n变更适用范围。\n')
    await service.refresh()
    expect(service.curation(id).state).toBe('draft')
    expect(service.curation(id).issues.map(issue => issue.code)).toContain('rules_changed')
    expect(service.search({ query: '劳务费' }).items[0]?.curationState).toBe('draft')
    await expect(service.completeCuration({ id, revision: service.curation(id).record!.revision })).rejects.toThrow('rule files changed')
  })

  it('recognizes existing Wiki properties and sections without creating a new audit record', async () => {
    const files = await paths()
    const content = '---\n状态: 已整编\n文号: 浙财预〔2026〕1号\n发文机关: 测试机关\n类型: 政策依据\n---\n# 规则\n\n## 预算相关条款\n\n劳务费每人每日300元。\n'
    await writeFile(files.original, content)
    const { service } = await mount(files)
    const guide = await service.openCollection(collection)
    await service.saveCollectionSettings({ ...guide.settings, profile: 'policy' })
    const hit = service.search({ query: '劳务费' }).items[0]!
    expect(hit.curationState).toBe('imported')
    const current = service.curation(hit.id)
    expect(current.record).toBeNull()
    expect(current.importedStatus).toBe('已整编')
    expect(current.prefill).toEqual(expect.arrayContaining([
      { key: 'documentNumber', value: '浙财预〔2026〕1号' }, { key: 'budgetClauses', value: '劳务费每人每日300元。' },
    ]))
    expect(await readdir(join(files.managed, 'curation'))).toEqual([])
    expect(await readFile(files.original, 'utf8')).toBe(content)
  })

  it('accepts a policy without a document number and quoted numeric values without invented calculations', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const guide = await service.openCollection(collection)
    await service.saveCollectionSettings({ ...guide.settings, profile: 'policy' })
    const id = service.search({ query: '劳务费' }).items[0]!.id
    const draft = await service.saveCuration({ id, fields: [
      { key: 'documentType', value: '政策依据' }, { key: 'budgetClauses', value: '劳务费每人每日300元。' },
      { key: 'sourceLocation', value: '第2行' },
    ], evidence: [{ id, line: 2, endLine: 2, quote: '劳务费每人每日300元。' }], calculations: [], note: '原文未载明文号。' })
    expect(draft.issues).toEqual([])
    expect((await service.submitCuration({ id, revision: draft.record!.revision })).state).toBe('pending_review')
    const image = await service.upload({ collectionId: collection, name: '扫描.png', data: Buffer.from('image').toString('base64') })
    expect(service.curation(image.id).state).toBe('unavailable')
  })

  it('finds current policy records by complete document number and drops stale policy fields', async () => {
    const files = await paths()
    const documentNumber = '样例财〔2099〕17号'
    const line = `样例机关发布 ${documentNumber}，于2099年3月1日印发并注明试行。`
    await writeFile(files.original, `# 样例办法\n${line}\n`)
    await writeFile(join(files.source, '附件.md'), `# 样例附件\n${line}\n`)
    const { ctx, service } = await mount(files)
    const guide = await service.openCollection(collection)
    await service.saveCollectionSettings({ ...guide.settings, profile: 'policy' })
    const items = service.search({ query: '样例', field: 'title' }).items
    const request = { query: '样例财 【２０９９】 １７号', field: 'number' as const, collectionId: collection, limit: 1 }
    const policy = { documentNumber, issuer: '样例机关', issueDate: '2099年3月1日', validity: '试行' }
    const fields = [...Object.entries(policy).map(([key, value]) => ({ key, value })),
      { key: 'budgetClauses', value: '相关条款参阅附件。' }, { key: 'sourceLocation', value: '第2行' },
      { key: 'documentType', value: '政策依据' }]
    for (const { id } of items) {
      const draft = await service.saveCuration({ id, fields, evidence: [{ id, line: 2, endLine: 2, quote: line }],
        calculations: [], note: '' })
      expect(service.search({ ...request, limit: 10 }).items.some(item => item.id === id)).toBe(false)
      const raw = service.search({ ...request, field: 'all', limit: 10 }).items.find(item => item.id === id)
      expect(raw?.match?.excerpt).toBe(line)
      expect(raw?.policy).toBeUndefined()
      expect((await service.read(id)).policy).toBeUndefined()
      await service.completeCuration({ id, revision: draft.record!.revision })
    }
    const first = service.search(request)
    expect(first.total).toBe(2)
    expect(first.items[0]?.policy).toEqual(policy)
    expect(first.items[0]?.matchedBy).toBe('policy')
    expect(first.items[0]?.match).toBeUndefined()
    expect(service.search({ ...request, query: '' }).total).toBe(2)
    expect(service.search({ ...request, query: '样例财〔2099〕17号 试行' }).total).toBe(0)
    expect(service.search({ ...request, field: 'title' }).total).toBe(0)
    expect(service.graph(request).nodes).toHaveLength(1)
    const id = first.items[0]!.id
    expect((await service.read(id)).policy).toEqual(policy)
    await service.saveCuration({ id, revision: service.curation(id).record!.revision, fields,
      evidence: [{ id, line: 2, endLine: 2, quote: line }], calculations: [], note: '' })
    expect(() => service.search({ ...request, cursor: first.nextCursor! })).toThrow('another query')
    expect(service.search(request).total).toBe(1)
    expect(service.search({ ...request, field: 'all' }).total).toBe(2)
    expect((await service.read(id)).policy).toBeUndefined()
    await ctx.fiber.dispose()
    const restarted = await mount(files)
    expect(restarted.service.search(request)).toMatchObject({ total: 1, items: [{ policy }] })
  })

  it('approves only exact root rule bytes and preserves approvals across restart', async () => {
    const files = await paths()
    const first = await mount(files)
    const guide = await first.service.openCollection(collection)
    expect(guide.rules[0]).toMatchObject({ name: 'CLAUDE.md', status: 'unapproved' })
    const rule = guide.rules[0]!
    await expect(first.service.saveCollectionSettings({ ...guide.settings, rules: [{ name: 'CLAUDE.md', sha256: 'wrong' }] })).rejects.toThrow('current root-level')
    await first.service.saveCollectionSettings({ ...guide.settings, purpose: '财政政策检索', profile: 'policy', tags: ['劳务费'], rules: [{ name: rule.name, sha256: rule.sha256 }] })
    expect((await first.service.openCollection(collection)).rules[0]?.status).toBe('approved')
    await first.ctx.fiber.dispose()
    const second = await mount(files)
    expect((await second.service.openCollection(collection)).settings).toMatchObject({ profile: 'policy', purpose: '财政政策检索', tags: ['劳务费'] })
    expect((await second.service.openCollection(collection)).rules[0]?.status).toBe('approved')
    await writeFile(files.rule, '# 变更后的规程\n新的内容。\n')
    expect((await second.service.openCollection(collection)).rules[0]?.status).toBe('changed')
    const id = second.service.search({ query: '劳务费' }).items[0]!.id
    await expect(second.service.classify({ id, category: '预算', tags: ['自由标签'] })).rejects.toThrow('controlled vocabulary')
    await expect(second.service.saveCollectionSettings({ ...guide.settings, rules: [{ name: '../CLAUDE.md', sha256: rule.sha256 }] })).rejects.toThrow('root-level')
  })

  it('keeps original Markdown unchanged while requiring valid fields, exact source lines and explicit review', async () => {
    const files = await paths()
    const first = await mount(files)
    const original = await readFile(files.original)
    const id = first.service.search({ query: '劳务费' }).items[0]!.id
    const draft: KnowledgeCurationDraft = { id, fields: [
      { key: 'summary', value: '劳务支出标准' }, { key: 'scope', value: '适用范围按原文执行' }, { key: 'sourceLocation', value: '第2行' },
    ], evidence: [{ id, line: 2, endLine: 2, quote: '劳务费每人每日300元。' }],
    calculations: [{ label: '十进制校验', operation: 'sum', operands: ['0.1', '0.2'], expected: '0.31', unit: '万元' }], note: '整编草稿' }
    const invalid = await first.service.saveCuration(draft)
    expect(invalid.state).toBe('draft')
    expect(invalid.issues.map(issue => issue.code)).toContain('arithmetic_mismatch')
    await expect(first.service.submitCuration({ id, revision: invalid.record!.revision })).rejects.toThrow('validation issues')
    const valid = await first.service.saveCuration({ ...draft, revision: invalid.record!.revision,
      calculations: [{ ...draft.calculations[0]!, expected: '0.3' }] })
    expect(valid.calculations[0]).toMatchObject({ actual: '0.3', passed: true })
    expect(valid.issues).toEqual([])
    const pending = await first.service.submitCuration({ id, revision: valid.record!.revision })
    expect(pending.state).toBe('pending_review')
    await expect(first.service.reviewCuration({ id, revision: pending.record!.revision, approve: true,
      confirmSources: false, confirmApplicability: true, note: '复核' })).rejects.toThrow('confirmed sources')
    const reviewed = await first.service.reviewCuration({ id, revision: pending.record!.revision, approve: true,
      confirmSources: true, confirmApplicability: true, note: '已核对原文位置、金额单位和适用范围。' })
    expect(reviewed.state).toBe('reviewed')
    expect(first.service.search({ query: '劳务费' }).items[0]?.curationState).toBe('reviewed')
    expect(await readFile(files.original)).toEqual(original)
    expect((await first.service.curationHistory({ id })).records.map(record => record.state)).toEqual(['reviewed', 'pending_review', 'draft', 'draft'])
    expect(await readdir(join(files.managed, 'curation'))).toHaveLength(4)
    await first.ctx.fiber.dispose()
    const second = await mount(files)
    expect(second.service.curation(id).state).toBe('reviewed')
    await writeFile(files.original, '# 劳务标准\n劳务费每人每日400元。\n')
    await second.service.refresh()
    expect(second.service.curation(id).state).toBe('pending_review')
    expect(second.service.curation(id).issues.map(issue => issue.code)).toContain('document_changed')
  })

  it('rejects stale draft writes and hides curation, history and grep evidence after removal', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const id = service.search({ query: '劳务费' }).items[0]!.id
    const request: KnowledgeCurationDraft = { id, fields: [], evidence: [], calculations: [], note: '待补依据' }
    const results = await Promise.allSettled([service.saveCuration(request), service.saveCuration(request)])
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected'])
    await service.deleteDocuments([id])
    expect(() => service.curation(id)).toThrow('Unknown knowledge document')
    await expect(service.curationHistory({ id })).rejects.toThrow('Unknown knowledge document')
    expect((await service.grep({ pattern: '劳务费' }, new AbortController().signal)).items).toEqual([])
    await service.restoreDocuments([id])
    expect(service.curation(id).record?.note).toBe('待补依据')
    expect((await service.grep({ pattern: '劳务费' }, new AbortController().signal)).items[0]?.id).toBe(id)
  })

  it('keeps the prior organization revision when storage rejects a new draft', async () => {
    const files = await paths()
    const { service } = await mount(files)
    const id = service.search({ query: '劳务费' }).items[0]!.id
    const request: KnowledgeCurationDraft = { id, fields: [], evidence: [], calculations: [], note: '草稿' }
    const first = await service.saveCuration(request)
    const save = vi.spyOn(KnowledgeStore.prototype, 'saveCuration').mockRejectedValueOnce(new Error('Storage unavailable'))
    try {
      await expect(service.saveCuration({ ...request, revision: first.record!.revision, note: '新草稿' })).rejects.toThrow('Storage unavailable')
      expect(service.curation(id).record?.revision).toBe(first.record?.revision)
      expect(service.curation(id).record?.note).toBe('草稿')
    } finally { save.mockRestore() }
  })
})
