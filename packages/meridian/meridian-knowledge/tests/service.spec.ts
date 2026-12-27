/** Shared-library persistence, immutable sources, and Agent launch behavior. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MeridianKnowledge from '../src/index.ts'
import type { Config } from '../src/index.ts'
import type { CollectionId, KnowledgeHealthMode, KnowledgeId } from '../src/types.ts'
import { KnowledgeStore } from '../src/store.ts'

const directories: string[] = []
const contexts: Context[] = []
const collection = 'policies' as CollectionId

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-knowledge-service-')))
  directories.push(root)
  const sources = join(root, 'sources')
  const dataDir = join(root, 'managed')
  await mkdir(join(sources, 'wiki'), { recursive: true })
  await mkdir(join(sources, 'originals'))
  const original = join(sources, 'originals', '支出标准.txt')
  const wiki = join(sources, 'wiki', '政策综述.md')
  await writeFile(original, '财政支出标准按适用年度执行。\n')
  await writeFile(wiki, '# 政策综述\n[支出标准](../originals/支出标准.txt)\n')
  return { root, sources, dataDir, original, wiki }
}

function hostContext() {
  const ctx = new Context()
  contexts.push(ctx)
  const followup = vi.fn()
  const dispose = vi.fn(async () => {})
  const attachSession = vi.fn(async () => {})
  const detachSession = vi.fn(async () => {})
  const create = vi.fn(async (input: { sessionId: string; setup?: (ctx: Context) => Promise<void> }) => {
    await input.setup?.(ctx)
    return { agent: { session: { id: input.sessionId }, followup }, dispose }
  })
  const workspaceCreate = vi.fn(async (path: string) => ({ id: 'knowledge-test-workspace', path, attachSession, detachSession }))
  const workspaceDelete = vi.fn(async (_id: string) => true)
  const currentSelection = vi.fn(() => ({ provider: 'mock', model: 'test-model' }))
  ctx.provide('agents', { create })
  ctx.provide('agentDefaultModel', { currentSelection })
  ctx.provide('workspaceRegistry', { create: workspaceCreate, delete: workspaceDelete })
  return { ctx, followup, dispose, attachSession, detachSession, create, workspaceCreate, workspaceDelete, currentSelection }
}

async function mount(paths: Awaited<ReturnType<typeof fixture>>, config: Partial<Config> = {}) {
  const host = hostContext()
  await host.ctx.plugin(MeridianKnowledge, {
    roots: [{ id: collection, name: '政策库', path: paths.sources }], dataDir: paths.dataDir,
    autoOrganizeUploads: false, ocrEngine: 'off', ...config,
  })
  return { ...host, service: host.ctx.meridianKnowledge }
}

it.skipIf(process.env.DSH_OCR_SMOKE !== '1')('indexes Chinese scans locally and reloads exact coordinates with OCR offline', async () => {
  const { createCanvas } = await import('@napi-rs/canvas')
  const paths = await fixture()
  const page = createCanvas(1300, 420)
  const ink = page.getContext('2d')
  ink.fillStyle = 'white'
  ink.fillRect(0, 0, 1300, 420)
  ink.fillStyle = 'black'
  ink.font = '56px "Microsoft YaHei"'
  ink.fillText('示例财政局 差旅费管理办法', 45, 95)
  ink.fillText('住宿费限额每人每天350元', 45, 191)
  ink.fillText('2026年度预算执行情况', 45, 296)
  const bytes = page.toBuffer('image/png')
  const first = await mount(paths, { ocrEngine: 'windows' })
  expect((await first.service.openCollection(collection)).capabilities.ocr).toBe(true)
  const source = await first.service.upload({ collectionId: collection, name: '无标题.png', data: bytes.toString('base64') })
  expect(source, source.error).toMatchObject({ status: 'ready', ocr: { engine: 'windows', unscored: true, reviewPages: 0 } })
  const original = await first.service.read(source.id)
  expect(original.content).toContain('住宿费限额每人每天350元')
  expect(first.service.search({ query: '350元', quality: 'review' }).items[0]?.id).toBe(source.id)
  const match = original.ocrPages![0]!.blocks.find(b => original.content.slice(b.start,b.end).includes('350元'))
  expect(match?.y).toBeGreaterThan(50)
  expect(match?.confidence).toBeUndefined()
  expect(first.service.search({ query: '预算执行情况' }).items[0]?.match?.page).toBe(1)
  expect(first.create).not.toHaveBeenCalled()
  await first.ctx.fiber.dispose()
  const second = await mount(paths, { ocrEngine: 'off' })
  expect((await second.service.read(source.id)).ocrPages).toEqual(original.ocrPages)
  expect(second.service.search({ query: '350元' }).items[0]?.id).toBe(source.id)
  await expect(second.service.parse(source.id)).rejects.toThrow('retained')
  expect((await second.service.read(source.id)).content).toBe(original.content)
  expect(await readFile((await second.service.sourceFile(source.id)).path)).toEqual(bytes)
}, 20_000)

it.skipIf(process.env.DSH_RAPID_SMOKE !== '1')('indexes an offline PP-OCR scan with table rows, page numbers and scores', async () => {
  const { createCanvas } = await import('@napi-rs/canvas')
  const { deflateSync } = await import('node:zlib')
  const page = createCanvas(1250, 480)
  const ink = page.getContext('2d')
  ink.fillStyle = 'white'
  ink.fillRect(0, 0, 1250, 480)
  ink.fillStyle = 'black'
  ink.font = '54px "Microsoft YaHei"'
  for (const [j, row] of [['项目名称', '预算金额', '资金来源'], ['培训费', '350元', '一般预算'], ['住宿费', '860元', '专项资金']].entries()) {
    for (const [i, value] of row.entries()) ink.fillText(value, 50 + 410 * i, 110 + 130 * j)
  }
  const rgba = ink.getImageData(0, 0, 1250, 480).data
  const pixels = Buffer.alloc(1250 * 480)
  for (let i = 0; i < pixels.length; i++) pixels[i] = rgba[i * 4]!
  const scan = deflateSync(pixels).toString('latin1')
  const draw = 'q 500 0 0 192 0 0 cm /Scan Do Q'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 192] /Resources << /XObject << /Scan 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length ' + String(draw.length) + ' >>\nstream\n' + draw + '\nendstream',
    '<< /Type /XObject /Subtype /Image /Width 1250 /Height 480 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length '
      + String(scan.length) + ' >>\nstream\n' + scan + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((o,i) => {
    const p = pdf.length
    pdf += String(i + 1) + ' 0 obj\n' + o + '\nendobj\n'
    return String(p).padStart(10,'0') + ' 00000 n \n'
  })
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.join('') + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'
    + String(pdf.length) + '\n%%EOF\n'
  const paths = await fixture()
  const { service, create } = await mount(paths, { ocrEngine: 'auto', ocrMinConfidence: 99, ocrVisionReview: false })
  const source = await service.upload({ collectionId: collection, name: '扫描.pdf', data: Buffer.from(pdf,'latin1').toString('base64') })
  const detail = await service.read(source.id)
  expect(source, source.error).toMatchObject({ status: 'ready', ocr: { engine: 'rapid', unscored: false, vision: false, reviewPages: 1 } })
  expect(detail.content).toContain('培训费 | 350元 | 一般预算')
  expect(detail.content).toContain('住宿费 | 860元 | 专项资金')
  const result = service.search({ query: '860 元', quality: 'review' })
  expect(result.items[0]?.match?.page).toBe(1)
  expect(result.items[0]?.match?.excerpt).toContain('住宿费 | 860元 | 专项资金')
  expect(service.search({ query: '860 元', quality: 'readable' }).total).toBe(0)
  expect(detail.ocrPages?.[0]?.tableRows).toBe(3)
  const amount = detail.ocrPages![0]!.blocks.find(b => detail.content.slice(b.start,b.end) === '350元')
  expect(amount?.confidence).toBeGreaterThan(0)
  expect(amount).toMatchObject({ suspect: true, tableRow: 2, tableColumn: 2 })
  expect(service.search({ query: '860元' }).items[0]?.match?.page).toBe(1)
  expect(create).not.toHaveBeenCalled()
}, 30_000)

function questionTools(ctx: Context) {
  const tools = { presentAs: vi.fn(), restrict: vi.fn(),
    guard: vi.fn<(policy: (execution: Pick<ToolExecution, 'name' | 'arguments'>) => string | undefined) => void>() }
  ctx.provide('tools', tools)
  return tools
}

describe('shared fiscal knowledge service', () => {
  it('replays file slots across a restart without consuming the next file or duplicating a skip', async () => {
    const paths = await fixture()
    const { service, ctx } = await mount(paths)
    const batch = await service.createUploadBatch({ collectionId: collection, totalFiles: 3, parallel: false })
    const first = { collectionId: collection, batchId: batch.id, batchItemId: '1',
      name: '第一份.txt', data: Buffer.from('样例甲').toString('base64') }
    const saved = await service.upload(first)
    expect(saved.disposition).toBe('added')
    await ctx.fiber.dispose()
    const next = (await mount(paths)).service
    expect(await next.upload(first)).toEqual(saved)
    await expect(next.upload({ ...first, name: '不同.txt' })).rejects.toThrow('different file')
    const second = { ...first, batchItemId: '2' }
    expect((await next.upload(second)).disposition).toBe('duplicate')
    expect((await next.upload(second)).disposition).toBe('duplicate')
    expect(next.batches({}).items[0]).toMatchObject({ uploadedFiles: 1, skippedFiles: 1, unfinishedUploads: 1 })
    expect((await next.upload({ ...first, batchItemId: '3', data: Buffer.from('样例乙').toString('base64') })).disposition).toBe('added')
    await next.finishUploadBatch(batch.id)
    expect(await next.upload(first)).toEqual(saved)
    expect(next.batches({}).items[0]).toMatchObject({ uploadedFiles: 2, skippedFiles: 1, unfinishedUploads: 0 })
  })

  it('validates direct Wiki amounts and invalidates cross-library previews on the first refresh', async () => {
    const paths = await fixture()
    await writeFile(paths.original, '差旅住宿每晚限额350元。')
    const { service } = await mount(paths)
    const source = service.search({ query: '', kind: 'source' }).items[0]!
    const other = await service.createCollection({ name: '办事指引' })
    const page = { collectionId: other.id, title: '差旅限额', sourceIds: [source.id] }
    await expect(service.writeWiki({ ...page, content: '限额800元' })).rejects.toThrow('Wiki amount')
    const wiki = await service.writeWiki({ ...page, content: '限额350元' })
    expect(service.collectionTopics({ id: other.id }).items[0]).toMatchObject({ preview: { id: wiki.id } })
    await writeFile(paths.original, '差旅住宿每晚限额420元。')
    await service.refresh()
    expect((await service.read(wiki.id)).document.wikiNeedsReview).toBe(true)
    expect(service.collectionTopics({ id: other.id }).items[0]).not.toHaveProperty('preview')
    expect((await service.readCollectionIndex({ id: other.id })).content).toContain('待复核')
  })

  it('keeps exact legacy sources readable and flags the Wiki when an original changes', async () => {
    const paths = await fixture()
    const imported = '---\n原文: originals/支出标准.txt\n---\n# 政策综述\n一份供核对的综述。\n'
    await writeFile(paths.wiki, imported)
    const request = { collectionId: collection }
    const { service, ctx, create } = await mount(paths)
    const page = service.legacySourcePreview(request).items[0]!
    expect(page.references).toMatchObject([{ field: '原文', status: 'matched' }])
    const original = (await service.read(page.id)).links[0]!
    expect(original.relativePath).toBe('originals/支出标准.txt')
    expect(await service.runLibrarian(request)).toMatchObject({ phase: 'ready', sources: 1, wikiPages: 1, changed: 0, staleWiki: 0 })

    await writeFile(paths.original, '财政支出标准按更新年度执行。\n')
    expect(await service.runLibrarian(request)).toMatchObject({ changed: 1, staleWiki: 1 })
    expect(await service.read(page.id)).toMatchObject({ document: { wikiNeedsReview: true }, links: [{ id: original.id }] })
    expect(service.search({ ...request, query: '', kind: 'wiki' }).items).toMatchObject([{ id: page.id, wikiNeedsReview: true }])
    const review = { ...request, query: '', quality: 'review' as const }
    expect(service.search(review)).toMatchObject({ total: 1, items: [{ id: page.id, quality: 'review' }], coverage: { warned: 1 } })
    expect(service.graph(review).nodes.map(node => node.id)).toEqual([page.id])
    expect((await service.openCollection(collection)).coverage.warned).toBe(1)
    expect((await service.grep({ ...request, pattern: '示例' }, new AbortController().signal)).coverage.warned).toBe(1)
    expect(await service.runLibrarian(request)).toMatchObject({ changed: 0, staleWiki: 1 })
    expect(create).not.toHaveBeenCalled()
    expect(await readFile(paths.wiki, 'utf8')).toBe(imported)

    await ctx.fiber.dispose()
    const restart = await mount(paths)
    expect(restart.service.librarianStatus(request)).toMatchObject({ phase: 'ready', staleWiki: 1 })
    expect(await restart.service.read(page.id)).toMatchObject({ document: { wikiNeedsReview: true } })
    expect(restart.create).not.toHaveBeenCalled()
  })

  it('repairs only selected local links in managed Wiki while retaining original and previous revision bytes', async () => {
    const paths = await fixture()
    const otherRoot = join(paths.root, 'other-sources')
    const other = 'other' as CollectionId
    await mkdir(otherRoot)
    await writeFile(join(otherRoot, 'cross.md'), '# 另一知识库\n')
    const original = '# 导入页面\n[[失效的导入链接]]\n'
    await writeFile(paths.wiki, original)
    const { service } = await mount(paths, { roots: [
      { id: collection, name: '政策库', path: paths.sources }, { id: other, name: '其他库', path: otherRoot },
    ] })
    const source = service.search({ query: '', collectionId: collection, kind: 'source' }).items[0]!
    const request = { collectionId: collection, title: '测试 Wiki', sourceIds: [source.id],
      content: '查询 [[另一知识库]]。\r\n\r\n[旧材料](missing.md)。[[旧说明|可读别名]]。\r\n补充。\r\n\r\n`[[保留代码]]`\r\n' }
    const wiki = await service.writeWiki(request)
    const first = await service.sourceFile(wiki.id)
    const before = await service.healthCheck({ collectionId: collection })
    expect(before.collections).toBe(1)
    expect(before.findings.filter(item => item.kind === 'broken_link').map(item => item.target).sort())
      .toEqual(['missing.md', '失效的导入链接', '旧说明'].sort())
    const repairable = before.findings.filter(item => item.repairable)
    expect(repairable.map(item => item.documentId)).toEqual([wiki.id, wiki.id])
    await expect(service.repairHealth({ collectionId: collection, revision: before.revision,
      findingIds: [before.findings.find(item => item.target === '失效的导入链接')!.id] })).rejects.toThrow('cannot be repaired')
    await service.writeWiki({ ...request, id: wiki.id, content: `${request.content}\n追加内容` })
    await expect(service.repairHealth({ collectionId: collection, revision: before.revision,
      findingIds: repairable.map(item => item.id) })).rejects.toThrow('findings changed')
    const current = await service.healthCheck({ collectionId: collection })
    const repaired = await service.repairHealth({ collectionId: collection, revision: current.revision,
      findingIds: current.findings.filter(item => item.repairable).map(item => item.id) })
    expect(repaired).toMatchObject({ cleanedLinks: 2, quarantinedFiles: 0, notCleaned: 0, indexUpdated: true })
    expect(repaired.report?.findings.filter(item => item.kind === 'broken_link').map(item => item.target)).toEqual(['失效的导入链接'])
    const detail = await service.read(wiki.id)
    expect(detail.content).toContain('旧材料。可读别名。')
    expect(detail.content).toContain('[[另一知识库]]')
    expect(detail.content).toContain('`[[保留代码]]`')
    expect(detail.links.some(item => item.collectionId === other)).toBe(true)
    expect(await readFile(first.path, 'utf8')).toContain('[旧材料](missing.md)')
    expect(await readFile(paths.wiki, 'utf8')).toBe(original)
  })

  it('pages filtered health findings against a single scope and revision', async () => {
    const paths = await fixture()
    await writeFile(paths.wiki, '---\ntitle: 导入综述\n---\n[[导入旧资料]]\n')
    const { service } = await mount(paths, { maxSearchResults: 1 })
    const source = service.search({ query: '', collectionId: collection, kind: 'source' }).items[0]!
    const wiki = await service.writeWiki({ collectionId: collection, title: '维护资料', sourceIds: [source.id],
      content: '[[旧资料甲]]\n\n[[旧资料乙]]' })

    const all = await service.healthCheck({ collectionId: collection })
    expect(all).toMatchObject({ totalFindings: 3, repairableFindings: 2, filteredFindings: 3, nextOffset: 1 })
    const first = await service.healthCheck({ collectionId: collection, revision: all.revision, mode: 'repairable' })
    expect(first).toMatchObject({ revision: all.revision, totalFindings: 3, repairableFindings: 2, filteredFindings: 2, nextOffset: 1,
      findings: [{ documentId: wiki.id, title: '维护资料', target: '旧资料甲', repairable: true }] })
    await writeFile(paths.wiki, '---\ntitle: 导入综述\n---\n[[导入旧资料]]\n[[新增失效链接]]\n')
    const second = await service.healthCheck({ collectionId: collection, revision: all.revision, mode: 'repairable', offset: first.nextOffset! })
    expect(second).toMatchObject({ revision: all.revision, filteredFindings: 2, nextOffset: null,
      findings: [{ documentId: wiki.id, title: '维护资料', target: '旧资料乙', repairable: true }] })
    const review = await service.healthCheck({ collectionId: collection, revision: all.revision, mode: 'review' })
    expect(review).toMatchObject({ revision: all.revision, totalFindings: 3, repairableFindings: 2, filteredFindings: 1, nextOffset: null,
      findings: [{ title: '导入综述', target: '导入旧资料', repairable: false }] })
    await expect(service.healthCheck({ collectionId: collection, mode: 'unknown' as KnowledgeHealthMode }))
      .rejects.toThrow('Unknown knowledge health findings filter')

    const findingIds = [first.findings[0]!.id, second.findings[0]!.id]
    await expect(service.repairHealth({ collectionId: collection, revision: all.revision, findingIds })).rejects.toThrow('findings changed')
    const rescanned = await service.healthCheck({ collectionId: collection })
    expect(rescanned).toMatchObject({ totalFindings: 4, repairableFindings: 2 })
    const repaired = await service.repairHealth({ collectionId: collection, revision: rescanned.revision, findingIds })
    expect(repaired.report).toMatchObject({ totalFindings: 2, repairableFindings: 0, filteredFindings: 2, nextOffset: 1,
      findings: [{ title: '导入综述', target: '导入旧资料', repairable: false }] })
  })

  it('reports committed repairs even when quarantining an orphan and updating the directory fail', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const source = service.search({ query: '', collectionId: collection, kind: 'source' }).items[0]!
    const wiki = await service.writeWiki({ collectionId: collection, title: '待清理的页面', sourceIds: [source.id], content: '[[旧材料]]' })
    const orphan = join(paths.dataDir, 'files', `doc-${randomUUID()}`, randomUUID(), 'orphan.txt')
    await mkdir(dirname(orphan), { recursive: true })
    await writeFile(orphan, '需保留的文件')
    const quarantine = join(paths.dataDir, 'health-quarantine')
    await writeFile(quarantine, '占用隔离路径')
    const resources = join(paths.dataDir, 'collection-resources')
    const [library] = await readdir(resources)
    const directory = join(resources, library!, 'index.md')
    await unlink(directory)
    await mkdir(directory)

    const before = await service.healthCheck({})
    const receipt = await service.repairHealth({ revision: before.revision, findingIds: before.findings.map(item => item.id) })
    expect(receipt).toMatchObject({ cleanedLinks: 1, quarantinedFiles: 0, notCleaned: 1, indexUpdated: false,
      report: { findings: [{ kind: 'orphan_file', repairable: true }] } })
    expect(receipt.quarantinePath).toBeUndefined()
    expect((await service.read(wiki.id)).content).toContain('旧材料')
    expect((await service.read(wiki.id)).content).not.toContain('[[旧材料]]')
    expect(await readFile(orphan, 'utf8')).toBe('需保留的文件')
  })

  it('quarantines unclaimed managed payloads without touching removed documents or attributed source files', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const upload = await service.upload({ collectionId: collection, name: '原件.txt', data: Buffer.from('原件').toString('base64') })
    const retained = await service.sourceFile(upload.id)
    await service.deleteDocuments([upload.id])
    const relative = join('files', `doc-${randomUUID()}`, randomUUID(), 'orphan.txt')
    const path = join(paths.dataDir, relative)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, '保留的孤立文件')
    expect((await service.healthCheck({ collectionId: collection })).findings).toEqual([])
    const report = await service.healthCheck({})
    expect(report.findings).toEqual([expect.objectContaining({ kind: 'orphan_file', repairable: true })])
    await writeFile(path, '新版本的孤立文件')
    await expect(service.repairHealth({ revision: report.revision, findingIds: [report.findings[0]!.id] })).rejects.toThrow('findings changed')
    const current = await service.healthCheck({})
    const after = await service.repairHealth({ revision: current.revision, findingIds: [current.findings[0]!.id] })
    expect(after).toMatchObject({ cleanedLinks: 0, quarantinedFiles: 1, notCleaned: 0, indexUpdated: true,
      report: { totalFindings: 0 } })
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    const quarantine = join(paths.dataDir, 'health-quarantine')
    const [batch] = await readdir(quarantine)
    expect(after.quarantinePath).toBe(`health-quarantine/${batch}`)
    expect(await readFile(join(quarantine, batch!, relative), 'utf8')).toBe('新版本的孤立文件')
    expect(await readFile(retained.path, 'utf8')).toBe('原件')
  })

  it('reports an owned original that disappeared after index publication', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const upload = await service.upload({ collectionId: collection, name: '缺失.txt', data: Buffer.from('原件').toString('base64') })
    await unlink((await service.sourceFile(upload.id)).path)
    const report = await service.healthCheck({ collectionId: collection })
    expect(report.findings).toEqual([expect.objectContaining({ kind: 'missing_file', documentId: upload.id, repairable: false })])
  })

  it('pages a scoped report and quarantines its extraction overlay after the mounted source disappears', async () => {
    const paths = await fixture()
    const { service } = await mount(paths, { maxSearchResults: 1 })
    const source = service.search({ query: '', collectionId: collection, kind: 'source' }).items[0]!
    await service.parse(source.id)
    await unlink(paths.original)
    const first = await service.healthCheck({ collectionId: collection })
    expect(first).toMatchObject({ totalFindings: 2, nextOffset: 1 })
    const second = await service.healthCheck({ collectionId: collection, offset: first.nextOffset! })
    expect(second).toMatchObject({ revision: first.revision, totalFindings: 2, nextOffset: null })
    const overlay = [...first.findings, ...second.findings].find(item => item.kind === 'orphan_file')!
    const result = await service.repairHealth({ collectionId: collection, revision: second.revision, findingIds: [overlay.id] })
    expect(result.report?.findings).toEqual([expect.objectContaining({ kind: 'broken_link', repairable: false })])
    const quarantine = join(paths.dataDir, 'health-quarantine')
    const [batch] = await readdir(quarantine)
    expect(await readFile(join(quarantine, batch!, overlay.path), 'utf8')).toContain('财政支出标准按适用年度执行。')
  })

  it('requires a current exact-name preview before deleting an imported original and its extraction data', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const original = first.service.search({ query: '', kind: 'source' }).items[0]!
    const target = { kind: 'document' as const, id: original.id }
    await expect(first.service.previewPurge(target)).rejects.toThrow('recycle-bin document')
    await first.service.parse(original.id)
    await first.service.saveCuration({ id: original.id, fields: [], evidence: [], calculations: [], note: '整编内容' })
    await first.service.deleteDocuments([original.id])
    const preview = await first.service.previewPurge(target)
    expect(preview.files.map(file => file.path)).toContain(paths.original)
    expect(preview.files.some(file => file.path.endsWith(`${original.id}.json`))).toBe(true)
    await expect(first.service.purgeTrash({ token: preview.token, confirmation: original.name, acknowledged: false })).rejects.toThrow('exact name')
    await expect(first.service.purgeTrash({ token: preview.token, confirmation: '错误名称', acknowledged: true })).rejects.toThrow('exact name')
    await writeFile(paths.original, '预览之后发生变更。')
    await expect(first.service.purgeTrash({ token: preview.token, confirmation: original.name, acknowledged: true })).rejects.toThrow('targets changed')
    expect(await readFile(paths.original, 'utf8')).toContain('发生变更')
    const refreshed = await first.service.previewPurge(target)
    await first.service.purgeTrash({ token: refreshed.token, confirmation: original.name, acknowledged: true })
    for (const file of refreshed.files) await expect(stat(file.path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(paths.wiki, 'utf8')).toContain('政策综述')
    expect(first.service.trash().documents).toEqual([])
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect(second.service.search({ query: '' }).total).toBe(1)
    await expect(second.service.restoreDocuments([original.id])).rejects.toThrow('cannot be restored')
    await expect(second.service.purgeTrash({ token: refreshed.token, confirmation: original.name, acknowledged: true })).rejects.toThrow('preview expired')
  })

  it('permanently removes every owned Wiki revision while retaining its cited original', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const source = service.search({ query: '', kind: 'source' }).items[0]!
    const request = { collectionId: collection, title: '可删除 Wiki', content: '第一版', sourceIds: [source.id] }
    const wiki = await service.writeWiki(request)
    const first = await service.sourceFile(wiki.id)
    await service.writeWiki({ ...request, id: wiki.id, content: '第二版' })
    const second = await service.sourceFile(wiki.id)
    await service.deleteDocuments([wiki.id])
    const preview = await service.previewPurge({ kind: 'document', id: wiki.id })
    expect(preview.files.map(file => file.path)).toEqual(expect.arrayContaining([first.path, second.path]))
    expect(preview.files.map(file => file.path)).not.toContain(paths.original)
    await service.purgeTrash({ token: preview.token, confirmation: wiki.name, acknowledged: true })
    await expect(stat(first.path)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(second.path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(paths.original, 'utf8')).toContain('财政支出标准')
  })

  it('purges collection documents including trashed children while retaining unindexed files and other collections', async () => {
    const paths = await fixture()
    await writeFile(join(paths.sources, 'README.md'), '未收录的目录说明')
    const first = await mount(paths)
    const other = await first.service.createCollection({ name: '保留库' })
    const retained = await first.service.upload({ collectionId: other.id, name: '保留.txt', data: Buffer.from('保留内容').toString('base64') })
    const retainedPath = (await first.service.sourceFile(retained.id)).path
    const upload = await first.service.upload({ collectionId: collection, name: '先移入回收站.txt', data: Buffer.from('删除内容').toString('base64') })
    const uploadPath = (await first.service.sourceFile(upload.id)).path
    await first.service.deleteDocuments([upload.id])
    await first.service.deleteCollection(collection)
    const preview = await first.service.previewPurge({ kind: 'collection', id: collection })
    expect(preview.documents).toBe(3)
    expect(preview.files.map(file => file.path)).toEqual(expect.arrayContaining([paths.original, paths.wiki, uploadPath]))
    await first.service.purgeTrash({ token: preview.token, confirmation: '政策库', acknowledged: true })
    expect(first.service.trash()).toEqual({ documents: [], collections: [], purging: [] })
    expect(await readFile(retainedPath, 'utf8')).toBe('保留内容')
    expect(await readFile(join(paths.sources, 'README.md'), 'utf8')).toBe('未收录的目录说明')
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect(second.service.catalog().collections.map(item => item.id)).toEqual([other.id])
    await expect(second.service.restoreCollection(collection)).rejects.toThrow('cannot be restored')
  })

  it('blocks restoration after deletion intent is saved and resumes explicitly after restart', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const original = first.service.search({ query: '', kind: 'source' }).items[0]!
    await first.service.deleteDocuments([original.id])
    const target = { kind: 'document' as const, id: original.id }
    const preview = await first.service.previewPurge(target)
    const failure = vi.spyOn(KnowledgeStore.prototype, 'forgetCurations').mockRejectedValueOnce(new Error('Storage unavailable'))
    try {
      await expect(first.service.purgeTrash({ token: preview.token, confirmation: original.name, acknowledged: true })).rejects.toThrow('Storage unavailable')
    } finally { failure.mockRestore() }
    await expect(first.service.restoreDocuments([original.id])).rejects.toThrow('cannot be restored')
    // An interrupted unlink sequence can leave some approved files already absent.
    await unlink(paths.original)
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect(second.service.trash().purging).toEqual([target])
    const retry = await second.service.previewPurge(target)
    await second.service.purgeTrash({ token: retry.token, confirmation: original.name, acknowledged: true })
    expect(second.service.trash()).toEqual({ documents: [], collections: [], purging: [] })
  })

  it('refuses physical deletion when another configured library shares the same local original', async () => {
    const paths = await fixture()
    const { service } = await mount(paths, { roots: [{ id: collection, name: '政策库', path: paths.sources },
      { id: 'overlap', name: '另一知识库', path: join(paths.sources, 'originals') }] })
    const original = service.search({ query: '', kind: 'source', collectionId: collection }).items[0]!
    await service.deleteDocuments([original.id])
    await expect(service.previewPurge({ kind: 'document', id: original.id })).rejects.toThrow('shared by another')
    expect(await readFile(paths.original, 'utf8')).toContain('财政支出标准')
  })

  it('keeps previews for different entries independent and rejects linked ancestors before unlinking anything', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const items = service.search({ query: '' }).items
    const source = items.find(item => item.kind === 'source')!
    const wiki = items.find(item => item.kind === 'wiki')!
    await service.deleteDocuments([source.id, wiki.id])
    const preview = await service.previewPurge({ kind: 'document', id: source.id })
    await service.previewPurge({ kind: 'document', id: wiki.id })
    await service.purgeTrash({ token: preview.token, confirmation: source.name, acknowledged: true })
    expect(await readFile(paths.wiki, 'utf8')).toContain('政策综述')
    const outside = join(paths.root, 'outside')
    await rename(join(paths.sources, 'wiki'), outside)
    await symlink(outside, join(paths.sources, 'wiki'), process.platform === 'win32' ? 'junction' : 'dir')
    await expect(service.previewPurge({ kind: 'document', id: wiki.id })).rejects.toThrow('symbolic links or junctions')
    expect(await readFile(join(outside, '政策综述.md'), 'utf8')).toContain('政策综述')
  })

  it('skips byte-identical originals across collections and renamed uploads without storing or organizing them', async () => {
    const paths = await fixture()
    const { service, create } = await mount(paths)
    const custom = await service.createCollection({ name: '新库' })
    const original = service.search({ query: '', kind: 'source' }).items[0]!
    const batch = await service.createUploadBatch({ collectionId: custom.id, totalFiles: 2, parallel: false })
    const data = (await readFile(paths.original)).toString('base64')
    const result = await service.upload({ collectionId: custom.id, name: '改名后的文件.txt', data, batchId: batch.id })
    expect(result).toMatchObject({ id: original.id, collectionId: collection, disposition: 'duplicate' })
    expect(service.catalog().collections.find(item => item.id === custom.id)?.documents).toBe(0)
    expect(service.curation(original.id).ingestion).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
    expect(await readdir(join(paths.dataDir, 'records'))).toEqual([])
    expect(service.batches({}).items[0]).toMatchObject({ uploadedFiles: 0, skippedFiles: 1, unfinishedUploads: 1 })
    const different = await service.upload({ collectionId: custom.id, name: original.name, data: Buffer.from('同名不同内容').toString('base64'), batchId: batch.id })
    expect(different.disposition).toBe('added')
    expect(service.batches({}).items[0]).toMatchObject({ uploadedFiles: 1, skippedFiles: 1, unfinishedUploads: 0 })
    await service.finishUploadBatch(batch.id)
    await expect(service.upload({ collectionId: custom.id, name: '再次.txt', data, batchId: batch.id })).rejects.toThrow('does not accept')
  })

  it('admits the rest of a batch when automatic organization cannot queue one saved original', async () => {
    const paths = await fixture()
    const { service } = await mount(paths, { autoOrganizeUploads: true })
    const batch = await service.createUploadBatch({ collectionId: collection, totalFiles: 2, parallel: false })
    const upload = (name: string, contents: string) => service.upload({ collectionId: collection, name,
      data: Buffer.from(contents).toString('base64'), batchId: batch.id })
    const failure = vi.spyOn(KnowledgeStore.prototype, 'saveIngestions').mockRejectedValueOnce(new Error('Storage unavailable'))
    const first = await upload('第一份.txt', '财政检查示例。').finally(() => { failure.mockRestore() })
    expect(first).toMatchObject({ disposition: 'added', organizationError: 'Storage unavailable' })
    expect(await readFile((await service.sourceFile(first.id)).path, 'utf8')).toBe('财政检查示例。')
    expect(service.curation(first.id).ingestion).toBeUndefined()
    expect((await service.readCollectionIndex({ id: collection })).content).toContain(first.title)

    const second = await upload('第二份.txt', '项目验收示例。')
    expect(second.disposition).toBe('added')
    expect(second.organizationError).toBeUndefined()
    await service.finishUploadBatch(batch.id)
    expect(service.batches({}).items[0]).toMatchObject({ uploadedFiles: 2, skippedFiles: 0, unfinishedUploads: 0 })

    await service.retryBatch(batch.id)
    expect(service.curation(first.id).ingestion).toMatchObject({ id: first.id, batchId: batch.id })
    expect(service.batches({}).items[0]).toMatchObject({ uploadedFiles: 2, skippedFiles: 0, unfinishedUploads: 0 })
  })

  it('serializes concurrent duplicate admission and rechecks changed original bytes', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const data = Buffer.from('同时上传的同一资料').toString('base64')
    const pair = await Promise.all(['a.txt', 'b.txt'].map(name => service.upload({ collectionId: collection, name, data })))
    expect(pair.map(item => item.disposition)).toEqual(['added', 'duplicate'])
    expect(pair[0]!.id).toBe(pair[1]!.id)
    const original = service.search({ query: '', kind: 'source' }).items.find(item => item.readOnly)!
    const bytes = await readFile(paths.original)
    await service.upload({ collectionId: collection, name: '缓存比较.txt', data: bytes.toString('base64') })
    const file = await service.sourceFile(original.id)
    const before = await stat(file.path)
    await writeFile(file.path, Buffer.alloc(bytes.length, 65))
    await utimes(file.path, before.atime, before.mtime)
    const changed = await service.upload({ collectionId: collection, name: '原来的内容.txt', data: bytes.toString('base64') })
    expect(changed.disposition).toBe('added')
    expect(changed.id).not.toBe(original.id)
  })

  it('skips an existing file at capacity but still rejects invalid names and new content', async () => {
    const paths = await fixture()
    const { service } = await mount(paths, { maxDocuments: 2 })
    const data = (await readFile(paths.original)).toString('base64')
    expect((await service.upload({ collectionId: collection, name: '已有.txt', data })).disposition).toBe('duplicate')
    await expect(service.upload({ collectionId: collection, name: '../invalid.txt', data })).rejects.toThrow('leaf filename')
    await expect(service.upload({ collectionId: collection, name: '新.txt', data: Buffer.from('新的资料').toString('base64') })).rejects.toThrow('maxDocuments')
  })

  it('lists uploaded and explicitly submitted work with task-only counts and filters before pagination', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const uploaded = await service.upload({ collectionId: collection, name: '待处理.txt', data: Buffer.from('需要整理的资料').toString('base64') })
    const unavailable = await service.upload({ collectionId: collection, name: '扫描.bin', data: Buffer.from([0, 1, 2]).toString('base64') })
    const batch = await service.createUploadBatch({ collectionId: collection, totalFiles: 1, parallel: false })
    const batched = await service.upload({ collectionId: collection, name: '批次.txt', data: Buffer.from('仅属于这个批次').toString('base64'), batchId: batch.id })
    const page = service.organizationTasks({ limit: 2 })
    expect(page.summary).toMatchObject({ total: 3, pending: 2, unavailable: 1, imported: 0 })
    expect(page.items).toHaveLength(2)
    const tail = service.organizationTasks({ offset: page.nextOffset!, limit: 3 })
    expect(new Set([...page.items, ...tail.items].map(item => item.document.id)).size).toBe(3)
    expect(tail.nextOffset).toBeNull()
    const filtered = service.organizationTasks({ phase: 'unavailable' })
    expect(filtered.total).toBe(1)
    expect(filtered.items[0]?.document.id).toBe(unavailable.id)
    expect(filtered.summary.total).toBe(3)
    const needed = service.organizationTasks({ tab: 'needed', limit: 2 })
    const neededTail = service.organizationTasks({ tab: 'needed', offset: needed.nextOffset!, limit: 2 })
    expect(needed.total).toBe(3)
    expect([...needed.items, ...neededTail.items].every(item => item.phase !== 'organized' && item.phase !== 'imported')).toBe(true)
    expect(service.organizationTasks({ tab: 'completed' }).items).toEqual([])
    const draft = await service.saveCuration({ id: uploaded.id, fields: [{ key: 'summary', value: '需要整理的资料' },
      { key: 'sourceLocation', value: '第1行' }], evidence: [{ id: uploaded.id, line: 1, endLine: 1, quote: '需要整理的资料' }],
    calculations: [], note: '' })
    await service.completeCuration({ id: uploaded.id, revision: draft.record!.revision })
    expect(service.organizationTasks({ tab: 'completed' }).items.map(item => item.document.id)).toEqual([uploaded.id])
    expect(service.organizationTasks({ tab: 'needed' }).items.map(item => item.document.id)).not.toContain(uploaded.id)
    expect(service.organizationTasks({ query: '待处理' }).items.map(item => item.document.id)).toEqual([uploaded.id])
    expect(service.organizationTasks({ batchId: batch.id }).items.map(item => item.document.id)).toEqual([batched.id])
    await service.deleteDocuments([unavailable.id])
    expect(service.organizationTasks({}).summary.total).toBe(2)
    expect(() => service.organizationTasks({ offset: -1 })).toThrow('pagination')
  })

  it('retains upload admission time through edits, parsing, duplicate checks, restoration and restart', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const begin = Date.now()
    const request = { collectionId: collection, name: '上传时间.txt', data: Buffer.from('上传时间保留测试。').toString('base64') }
    const uploaded = await first.service.upload(request)
    expect(Date.parse(uploaded.uploadedAt!)).toBeGreaterThanOrEqual(begin)
    expect(Date.parse(uploaded.uploadedAt!)).toBeLessThanOrEqual(Date.now())
    await first.service.classify({ id: uploaded.id, category: '部门预算', tags: [] })
    await first.service.parse(uploaded.id)
    const duplicate = await first.service.upload({ ...request, name: '改名的同一文件.txt' })
    expect(duplicate).toMatchObject({ disposition: 'duplicate', uploadedAt: uploaded.uploadedAt })
    await first.service.deleteDocuments([uploaded.id])
    await first.service.restoreDocuments([uploaded.id])
    await first.ctx.fiber.dispose()
    const restarted = await mount(paths)
    expect((await restarted.service.read(uploaded.id)).document.uploadedAt).toBe(uploaded.uploadedAt)
    const legacyPath = join(paths.dataDir, 'records', `${uploaded.id}.json`)
    const legacy = JSON.parse(await readFile(legacyPath, 'utf8')) as { document: { uploadedAt?: string } }
    delete legacy.document.uploadedAt
    await writeFile(legacyPath, JSON.stringify(legacy))
    await restarted.service.refresh()
    expect((await restarted.service.read(uploaded.id)).document.uploadedAt).toBeUndefined()
  })

  it('keeps historical imports out of tasks until explicitly organized or annotated, including across restart', async () => {
    const paths = await fixture()
    const { ctx, service } = await mount(paths)
    const source = service.search({ query: '', kind: 'source' }).items[0]!
    const wiki = service.search({ query: '', kind: 'wiki' }).items[0]!
    expect(service.organizationTasks({ tab: 'needed' }).summary.total).toBe(0)
    expect(service.catalog().collections[0]?.documents).toBe(2)
    await service.parse(source.id)
    await service.writeWiki({ collectionId: collection, title: '未提交整编的主题页', content: '仅保存主题内容。', sourceIds: [source.id] })
    expect(service.organizationTasks({ tab: 'needed' }).total).toBe(0)
    await service.organize(source.id)
    await vi.waitFor(() => { expect(service.organizationTasks({}).items[0]?.ingestion?.phase).toBe('failed') })
    expect(service.organizationTasks({ tab: 'needed' }).items.map(item => item.document.id)).toEqual([source.id])
    await service.saveCuration({ id: wiki.id, fields: [], evidence: [], calculations: [], note: '已明确开始整编' })
    expect(service.organizationTasks({ tab: 'needed' }).total).toBe(2)
    await ctx.fiber.dispose()
    const restarted = await mount(paths)
    expect(restarted.service.organizationTasks({ tab: 'needed' }).total).toBe(2)
    expect(restarted.service.search({ query: '' }).total).toBe(3)
  })

  it('moves documents out of all live reads across restart and restores them without altering originals', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const source = first.service.search({ query: '', kind: 'source' }).items[0]!
    const uploaded = await first.service.upload({ collectionId: collection, name: '采购.txt', data: Buffer.from('保留原件').toString('base64') })
    const ownedFile = await first.service.sourceFile(uploaded.id)
    await expect(first.service.deleteDocuments([source.id, 'missing' as KnowledgeId])).rejects.toThrow('Unknown knowledge document')
    expect(first.service.search({ query: '' }).total).toBe(3)
    await first.service.deleteDocuments([source.id, uploaded.id])
    expect(first.service.search({ query: '' }).items.map(item => item.id)).not.toContain(source.id)
    expect(() => first.service.read(source.id)).toThrow('Unknown knowledge document')
    await expect(first.service.sourceFile(uploaded.id)).rejects.toThrow('Unknown knowledge document')
    expect(first.service.graph({}).nodes.map(item => item.id)).not.toContain(source.id)
    expect(first.service.trash().documents.map(item => item.id)).toEqual([source.id, uploaded.id])
    await first.service.refresh()
    expect(first.service.search({ query: '' }).total).toBe(1)
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect(second.service.search({ query: '' }).total).toBe(1)
    expect(await readFile(paths.original, 'utf8')).toContain('财政支出标准')
    expect(await readFile(ownedFile.path, 'utf8')).toBe('保留原件')
    await second.service.restoreDocuments([source.id, uploaded.id])
    expect(second.service.search({ query: '' }).total).toBe(3)
    expect((await second.service.read(source.id)).backlinks).toHaveLength(1)
    expect(second.service.trash().documents).toEqual([])
  })

  it('removes configured and created collections reversibly, including the last collection', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const custom = await first.service.createCollection({ name: '采购库' })
    const uploaded = await first.service.upload({ collectionId: custom.id, name: '预算.txt', data: Buffer.from('采购预算').toString('base64') })
    await first.service.deleteDocuments([uploaded.id])
    await first.service.deleteCollection(custom.id)
    await first.service.deleteCollection(collection)
    expect(first.service.catalog().collections).toEqual([])
    expect(first.service.search({ query: '' }).total).toBe(0)
    await expect(first.service.restoreDocuments([uploaded.id])).rejects.toThrow('Unknown knowledge collection')
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect(second.service.catalog().collections).toEqual([])
    expect(second.service.trash().collections.map(item => item.name)).toEqual(['采购库', '政策库'])
    await second.service.restoreCollection(custom.id)
    expect(second.service.search({ query: '' }).total).toBe(0)
    await second.service.restoreDocuments([uploaded.id])
    expect(second.service.search({ query: '采购预算' }).total).toBe(1)
    await second.service.restoreCollection(collection)
    expect(second.service.search({ query: '' }).total).toBe(3)
    expect(await readFile(paths.original, 'utf8')).toContain('财政支出标准')
  })

  it('keeps live records and recycle-bin entries unchanged when a removal cannot be saved', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const source = service.search({ query: '' }).items[0]!
    const save = vi.spyOn(KnowledgeStore.prototype, 'saveRemovals').mockRejectedValue(new Error('Storage unavailable'))
    try {
      await expect(service.deleteDocuments([source.id])).rejects.toThrow('Storage unavailable')
      await expect(service.deleteCollection(collection)).rejects.toThrow('Storage unavailable')
      expect(service.search({ query: '' }).total).toBe(2)
      expect(service.trash()).toEqual({ documents: [], collections: [], purging: [] })
    } finally { save.mockRestore() }
    await service.deleteDocuments([source.id])
    const restoreSave = vi.spyOn(KnowledgeStore.prototype, 'saveRemovals').mockRejectedValueOnce(new Error('Storage unavailable'))
    try {
      await expect(service.restoreDocuments([source.id])).rejects.toThrow('Storage unavailable')
      expect(service.search({ query: '' }).total).toBe(1)
      expect(service.trash().documents).toHaveLength(1)
    } finally { restoreSave.mockRestore() }
  })

  it('preserves empty collections and their uploads across refresh and restart', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const empty = await first.service.createCollection({ name: '  政府采购库  ' })
    const populated = await first.service.createCollection({ name: '绩效评价库' })
    expect(empty.name).toBe('政府采购库')
    expect(first.service.catalog().collections).toContainEqual({ ...empty, documents: 0, sources: 0, wikiPages: 0, ready: 0 })
    const upload = await first.service.upload({ collectionId: populated.id, name: '目标.txt', data: Buffer.from('绩效目标按年度设置。').toString('base64') })
    await first.service.refresh()
    expect(first.service.search({ query: '年度', collectionId: populated.id }).items.map(item => item.id)).toEqual([upload.id])
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect(second.service.catalog().collections).toContainEqual({ ...empty, documents: 0, sources: 0, wikiPages: 0, ready: 0 })
    expect(second.service.search({ query: '年度', collectionId: populated.id }).items.map(item => item.id)).toEqual([upload.id])
    expect(await readdir(paths.sources)).toEqual(['originals', 'wiki'])
  })

  it('rejects invalid and duplicate names and publishes a collection only after storage succeeds', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    for (const name of ['', '  ', 'x'.repeat(101), 'invalid\u0000name']) {
      await expect(service.createCollection({ name })).rejects.toThrow('1 to 100')
    }
    await expect(service.createCollection({ name: ' 政策库 ' })).rejects.toThrow('already exists')
    await service.createCollection({ name: 'ABC' })
    await expect(service.createCollection({ name: 'ａｂｃ' })).rejects.toThrow('already exists')
    const outcomes = await Promise.allSettled([service.createCollection({ name: '债务库' }), service.createCollection({ name: '债务库' })])
    expect(outcomes.map(outcome => outcome.status)).toEqual(['fulfilled', 'rejected'])
    const before = service.catalog()
    const save = vi.spyOn(KnowledgeStore.prototype, 'saveCollections').mockRejectedValueOnce(new Error('Storage unavailable'))
    try {
      await expect(service.createCollection({ name: '资产库' })).rejects.toThrow('Storage unavailable')
      expect(service.catalog()).toEqual(before)
    } finally { save.mockRestore() }
    await service.createCollection({ name: '资产库' })
    expect(service.catalog().collections).toHaveLength(before.collections.length + 1)
  })

  it('rejects malformed collection registry instead of silently discarding it', async () => {
    const paths = await fixture()
    const first = await mount(paths, { roots: [] })
    expect(first.service.catalog().collections[0]?.id).toBe('shared')
    await first.service.createCollection({ name: '采购库' })
    await first.ctx.fiber.dispose()
    const second = await mount(paths, { roots: [] })
    expect(second.service.catalog().collections.map(item => item.name)).toEqual(['共享知识库', '采购库'])
    await second.ctx.fiber.dispose()
    await writeFile(join(paths.dataDir, 'collections.json'), '{"version":1,"collections":[{"id":"../outside","name":"坏记录"}]}')
    await expect(mount(paths)).rejects.toThrow()
  })

  it('imports configured sources read-only and preserves original bytes when classifying', async () => {
    const paths = await fixture()
    const original = await readFile(paths.original)
    const wiki = await readFile(paths.wiki)
    const { service, ctx } = await mount(paths)
    expect(service.catalog().collections).toEqual([{ id: collection, name: '政策库', documents: 2, sources: 1, wikiPages: 1, ready: 2 }])
    const source = service.search({ query: '适用年度' }).items[0]
    expect(source).toMatchObject({ kind: 'source', readOnly: true, status: 'ready' })
    if (source === undefined) throw new Error('Expected the imported fiscal source.')
    const classified = await service.classify({ id: source.id, category: '部门预算', tags: ['支出标准', '年度', '年度'] })
    expect(classified).toMatchObject({ category: '部门预算', tags: ['支出标准', '年度'], readOnly: true })
    expect(await readFile(paths.original)).toEqual(original)
    expect(await readFile(paths.wiki)).toEqual(wiki)
    await ctx.fiber.dispose()
    const restarted = await mount(paths)
    expect((await restarted.service.read(source.id)).document).toMatchObject({ category: '部门预算', tags: ['支出标准', '年度'] })
  })

  it('keeps uploaded originals and parsed text searchable after the service restarts', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const raw = '政府采购预算应与资产配置计划衔接。\n'
    const uploaded = await first.service.upload({ collectionId: collection, name: '采购规定.txt', data: Buffer.from(raw).toString('base64') })
    expect(uploaded).toMatchObject({ name: '采购规定.txt', status: 'ready', readOnly: false, kind: 'source' })
    const original = await first.service.sourceFile(uploaded.id)
    expect(await readFile(original.path, 'utf8')).toBe(raw)
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect(second.service.search({ query: '资产配置计划' }).items.map(item => item.id)).toEqual([uploaded.id])
    expect((await second.service.read(uploaded.id)).content).toBe(raw)
    expect((await second.service.sourceFile(uploaded.id)).path).toBe(original.path)
  })

  it('requires existing citations, protects imported Wiki pages, and restores source backlinks', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const source = first.service.search({ query: '', kind: 'source' }).items[0]
    const importedWiki = first.service.search({ query: '', kind: 'wiki' }).items[0]
    if (source === undefined || importedWiki === undefined) throw new Error('Expected source and Wiki fixtures.')
    const request = { collectionId: collection, title: '年度预算规则', content: '# 年度预算规则\n按原文适用条件核对。', sourceIds: [source.id] }
    await expect(first.service.writeWiki({ ...request, sourceIds: [] })).rejects.toThrow('source documents')
    await expect(first.service.writeWiki({ ...request, sourceIds: ['missing' as KnowledgeId] })).rejects.toThrow('Unknown knowledge document')
    await expect(first.service.writeWiki({ ...request, id: importedWiki.id })).rejects.toThrow('Only owned Wiki')
    const page = await first.service.writeWiki(request)
    expect(page).toMatchObject({ kind: 'wiki', status: 'ready', readOnly: false, title: request.title })
    expect((await first.service.read(page.id)).links.map(item => item.id)).toEqual([source.id])
    expect((await first.service.read(source.id)).backlinks.map(item => item.id)).toContain(page.id)
    const firstFile = await first.service.sourceFile(page.id)
    await first.service.writeWiki({ ...request, id: page.id, content: '# 年度预算规则\n补充：核对适用年度。' })
    const secondFile = await first.service.sourceFile(page.id)
    expect(secondFile.path).not.toBe(firstFile.path)
    expect(await readFile(firstFile.path, 'utf8')).toContain('按原文适用条件核对')
    await first.ctx.fiber.dispose()
    const second = await mount(paths)
    expect((await second.service.read(page.id)).content).toContain('补充：核对适用年度')
    expect((await second.service.read(source.id)).backlinks.map(item => item.id)).toContain(page.id)
  })

  it('refuses arbitrary collections, traversal names, and noncanonical base64 before publishing a document', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const valid = { collectionId: collection, name: 'upload.txt', data: Buffer.from('预算').toString('base64') }
    expect(() => service.search({ query: '', collectionId: 'private' as CollectionId })).toThrow('Unknown knowledge collection')
    await expect(service.upload({ ...valid, collectionId: 'private' as CollectionId })).rejects.toThrow('Unknown knowledge collection')
    await expect(service.upload({ ...valid, name: '../secret.txt' })).rejects.toThrow('leaf filename')
    await expect(service.upload({ ...valid, name: '..\\secret.txt' })).rejects.toThrow('leaf filename')
    await expect(service.upload({ ...valid, data: 'YQ' })).rejects.toThrow('canonical base64')
    await expect(service.upload({ ...valid, data: 'YQ=!' })).rejects.toThrow('canonical base64')
    await expect(service.upload({ ...valid, data: 'YR==' })).rejects.toThrow('invalid base64')
    expect(service.search({ query: '' }).total).toBe(2)
    expect(await readdir(join(paths.dataDir, 'files'))).toEqual([])
    expect(await readdir(join(paths.dataDir, 'records'))).toEqual([])
  })

  it('accepts a ten-megabyte original without recursive base64 validation and preserves unsupported bytes', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const raw = Buffer.alloc(10 * 1024 * 1024, 173)
    const document = await service.upload({ collectionId: collection, name: 'archive.bin', data: raw.toString('base64') })
    expect(document).toMatchObject({ status: 'unsupported', bytes: raw.length })
    expect((await service.read(document.id)).content).toBe('')
    expect((await readFile((await service.sourceFile(document.id)).path)).equals(raw)).toBe(true)
  })

  it('fails startup on corrupted durable records instead of silently losing shared uploads', async () => {
    const paths = await fixture()
    const first = await mount(paths)
    const document = await first.service.upload({ collectionId: collection, name: 'budget.txt', data: Buffer.from('预算').toString('base64') })
    await first.ctx.fiber.dispose()
    await writeFile(join(paths.dataDir, 'records', `${document.id}.json`), '{ damaged')
    const second = hostContext()
    await expect(second.ctx.plugin(MeridianKnowledge, { roots: [{ id: collection, name: '政策库', path: paths.sources }], dataDir: paths.dataDir }))
      .rejects.toThrow()
    expect(second.ctx.get('meridianKnowledge')).toBeUndefined()
  })

  it('rejects an indexed original when its directory is replaced by a symlink or junction', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const source = service.search({ query: '', kind: 'source' }).items[0]
    if (source === undefined) throw new Error('Expected imported source.')
    const external = join(paths.root, 'external')
    await mkdir(external)
    await writeFile(join(external, '支出标准.txt'), 'private external data')
    const originalDirectory = join(paths.sources, 'originals')
    await rename(originalDirectory, join(paths.sources, 'originals.saved'))
    await symlink(external, originalDirectory, process.platform === 'win32' ? 'junction' : 'dir')
    try {
      await expect(service.sourceFile(source.id)).rejects.toThrow('symbolic links or junctions')
      await expect(service.parse(source.id)).rejects.toThrow('symbolic links or junctions')
    } finally { await unlink(originalDirectory) }
  })

  it('retains classification while refresh replaces changed original text', async () => {
    const paths = await fixture()
    const { service } = await mount(paths)
    const source = service.search({ query: '适用年度' }).items[0]
    if (source === undefined) throw new Error('Expected imported source.')
    await service.classify({ id: source.id, category: '预算管理', tags: ['年度'] })
    await writeFile(paths.original, '更新后的专项资金管理办法。新增适用范围。\n')
    await service.refresh()
    expect(service.search({ query: '适用年度' }).total).toBe(0)
    expect(service.search({ query: '专项资金' }).items[0]).toMatchObject({ id: source.id, category: '预算管理', tags: ['年度'] })
  })

  it('keeps a successful UTF-16 parse after refresh without restoring the initial UTF-8 error', async () => {
    const paths = await fixture()
    const text = '部门预算包含财政拨款收入。\n'
    const path = join(paths.sources, 'originals', 'encoded.txt')
    await writeFile(path, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))
    const { service } = await mount(paths)
    const original = service.search({ query: 'encoded' }).items[0]
    if (original === undefined) throw new Error('Expected UTF-16 source.')
    expect(original.status).toBe('failed')
    expect(original.error).toBeDefined()
    const parsed = await service.parse(original.id)
    expect(parsed.status).toBe('ready')
    expect(parsed.error).toBeUndefined()
    await service.refresh()
    const refreshed = await service.read(original.id)
    expect(refreshed.content).toBe(text)
    expect(refreshed.document.status).toBe('ready')
    expect(refreshed.document.error).toBeUndefined()
  })

  it('starts a normal Agent chat with selected identities and explicit Wiki tools', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    const source = host.service.search({ query: '', kind: 'source' }).items[0]
    if (source === undefined) throw new Error('Expected imported source.')
    const result = await host.service.runWiki({ documentIds: [source.id], instruction: '按政府采购领域整理。' }, new AbortController().signal)
    expect(host.create).toHaveBeenCalledWith(expect.objectContaining({ sessionId: result.sessionId, agentOptions: { provider: 'mock', model: 'test-model' } }))
    expect(host.attachSession).toHaveBeenCalledWith(result.sessionId)
    expect(host.followup).toHaveBeenCalledTimes(1)
    const message = host.followup.mock.calls[0]?.[0] as { source: { kind: string }; content: { type: string; text: string }[] }
    expect(message.source.kind).toBe('user')
    const prompt = message.content.map(block => block.text).join('\n')
    expect(prompt).toContain(source.id)
    expect(prompt).toContain('knowledge_read')
    expect(prompt).toContain('knowledge_write_wiki')
    expect(prompt).toContain('按政府采购领域整理')
    expect(prompt).not.toContain('财政支出标准按适用年度执行')
    expect(host.dispose).not.toHaveBeenCalled()
  })

  it('answers from selected sources with only scoped reads, outlines and references', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    const source = host.service.search({ query: '', kind: 'source' }).items[0]!
    const wiki = host.service.search({ query: '', kind: 'wiki' }).items[0]!
    const tools = questionTools(host.ctx)

    const result = await host.service.askKnowledge({
      question: '这份文件对适用年度有什么要求？', collectionId: collection, documentIds: [source.id],
    }, new AbortController().signal)
    expect(host.attachSession).toHaveBeenCalledWith(result.sessionId)
    expect(tools.presentAs).toHaveBeenCalledWith('native')
    expect(tools.restrict).toHaveBeenCalledWith({ allow: ['knowledge_read', 'knowledge_outline', 'knowledge_search', 'knowledge_grep'] })
    const guard = tools.guard.mock.calls[0]![0]
    expect(guard({ name: 'knowledge_read', arguments: { id: source.id } })).toBeUndefined()
    expect(guard({ name: 'knowledge_outline', arguments: { id: wiki.id } })).toContain('source scope')
    expect(guard({ name: 'knowledge_search', arguments: { query: '' } })).toBeUndefined()
    expect(guard({ name: 'knowledge_index', arguments: { collection_id: collection } })).toContain('read-only knowledge tools')
    expect(host.service.searchForAgent({ query: '' }, result.sessionId)).toMatchObject({
      total: 1, items: [{ id: source.id }], coverage: { documents: 1 }, qualityCounts: { readable: 1, review: 0, unavailable: 0 },
    })
    const grep = await host.service.grepForAgent({ pattern: '.', regex: true }, new AbortController().signal, result.sessionId)
    expect(grep.coverage.documents).toBe(1)
    expect(grep.items.every(hit => hit.id === source.id)).toBe(true)
    await expect(host.service.readForAgent(wiki.id, result.sessionId)).rejects.toThrow('source scope')
    expect(guard({ name: 'knowledge_write_wiki', arguments: {} })).toContain('read-only knowledge tools')
    expect((await host.service.readForAgent(source.id, result.sessionId)).backlinks).toEqual([])
    expect((await host.service.readForAgent(source.id, undefined)).backlinks).toEqual([expect.objectContaining({ id: wiki.id })])
    const message = host.followup.mock.calls[0]?.[0] as { source: { kind: string }; content: { text: string }[] }
    expect(message.source.kind).toBe('user')
    expect(message.content[0]?.text).toContain(source.id)
    expect(message.content[0]?.text).toContain('页码或行号')
    expect(message.content[0]?.text).toContain('"quality":"readable"')
    expect(message.content[0]?.text).toContain('分散命中不能拼成一条依据')
    expect(message.content[0]?.text).toContain('这份文件对适用年度有什么要求？')
    await host.ctx.fiber.dispose()
    expect((await host.service.readForAgent(source.id, result.sessionId)).backlinks).toEqual([expect.objectContaining({ id: wiki.id })])
  })

  it('requires exact collection filters and prevents direct reads from another collection', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    const tools = questionTools(host.ctx)
    const external = await host.service.createCollection({ name: '其他资料' })
    const otherSource = await host.service.upload({
      collectionId: external.id, name: '其他年度.txt', data: Buffer.from('财政年度').toString('base64'),
    })
    const source = host.service.search({ query: '', collectionId: collection, kind: 'source' }).items[0]!
    await host.service.askKnowledge({ question: '适用年度？', collectionId: collection }, new AbortController().signal)
    const guard = tools.guard.mock.calls[0]![0]
    expect(guard({ name: 'knowledge_search', arguments: { query: '财政年度', collection_id: collection } })).toBeUndefined()
    expect(guard({ name: 'knowledge_search', arguments: { query: '财政年度' } })).toContain('collection_id')
    expect(guard({ name: 'knowledge_index', arguments: { collection_id: external.id } })).toContain('collection_id')
    expect(guard({ name: 'knowledge_read', arguments: { id: source.id } })).toBeUndefined()
    expect(guard({ name: 'knowledge_read', arguments: { id: otherSource.id } })).toContain('source scope')
  })

  it('rejects questions with an empty or mismatched source selection before creating a chat', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    const other = await host.service.createCollection({ name: '其他资料' })
    const source = host.service.search({ query: '', collectionId: collection, kind: 'source' }).items[0]!
    const signal = new AbortController().signal
    await expect(host.service.askKnowledge({ question: '  ', collectionId: collection }, signal)).rejects.toThrow('Enter a knowledge question')
    await expect(host.service.askKnowledge({ question: '适用年度？', documentIds: [] }, signal)).rejects.toThrow('Select 1')
    await expect(host.service.askKnowledge({
      question: '适用年度？', collectionId: other.id, documentIds: [source.id],
    }, signal)).rejects.toThrow('must belong to the selected knowledge collection')
    expect(host.create).not.toHaveBeenCalled()
  })

  it('does not create a chat for cancelled or unknown selections', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    const source = host.service.search({ query: '' }).items[0]
    if (source === undefined) throw new Error('Expected imported source.')
    const cancellation = new AbortController()
    cancellation.abort(new Error('Cancelled by user'))
    await expect(host.service.runWiki({ documentIds: [source.id] }, cancellation.signal)).rejects.toThrow('Cancelled by user')
    await expect(host.service.runWiki({ documentIds: ['missing' as KnowledgeId] }, new AbortController().signal)).rejects.toThrow('Unknown knowledge document')
    expect(host.workspaceCreate).not.toHaveBeenCalled()
    expect(host.create).not.toHaveBeenCalled()
  })

  it('leaves no run directory or workspace when model selection fails', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    const source = host.service.search({ query: '' }).items[0]
    if (source === undefined) throw new Error('Expected imported source.')
    host.currentSelection.mockImplementationOnce(() => { throw new Error('No model is configured') })
    await expect(host.service.runWiki({ documentIds: [source.id] }, new AbortController().signal)).rejects.toThrow('No model is configured')
    expect(host.workspaceCreate).not.toHaveBeenCalled()
    expect(host.create).not.toHaveBeenCalled()
    expect(await readdir(join(paths.dataDir, 'runs'))).toEqual([])
  })

  it('removes the owned workspace and run directory when Agent creation fails', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    const source = host.service.search({ query: '' }).items[0]
    if (source === undefined) throw new Error('Expected imported source.')
    host.create.mockRejectedValueOnce(new Error('Agent creation failed'))
    await expect(host.service.runWiki({ documentIds: [source.id] }, new AbortController().signal)).rejects.toThrow('Agent creation failed')
    expect(host.workspaceCreate).toHaveBeenCalledTimes(1)
    expect(host.workspaceDelete).toHaveBeenCalledWith('knowledge-test-workspace')
    expect(host.followup).not.toHaveBeenCalled()
    expect(await readdir(join(paths.dataDir, 'runs'))).toEqual([])
  })

  it('keeps the launched Wiki chat when only its title update fails', async () => {
    const paths = await fixture()
    const host = await mount(paths)
    host.ctx.provide('sessionTitle', { rename: () => { throw new Error('Title storage unavailable') } })
    const warn = vi.spyOn(host.ctx.logger, 'warn').mockImplementation(() => {})
    const source = host.service.search({ query: '' }).items[0]
    if (source === undefined) throw new Error('Expected imported source.')
    const result = await host.service.runWiki({ documentIds: [source.id] }, new AbortController().signal)
    expect(host.attachSession).toHaveBeenCalledWith(result.sessionId)
    expect(host.followup).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Title storage unavailable'))
    expect(host.workspaceDelete).not.toHaveBeenCalled()
    expect(host.dispose).not.toHaveBeenCalled()
  })

  it('rejects managed storage inside an imported root before creating any new directory', async () => {
    const paths = await fixture()
    const nested = join(paths.sources, 'new', 'knowledge')
    const before = await readdir(paths.sources)
    const host = hostContext()
    await expect(host.ctx.plugin(MeridianKnowledge, {
      roots: [{ id: collection, name: '政策库', path: paths.sources }], dataDir: nested,
    })).rejects.toThrow('must not overlap')
    expect(await readdir(paths.sources)).toEqual(before)
    await expect(stat(join(paths.sources, 'new'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
