/** Shared knowledge browsing and uploads through the real Web Loader, authenticated API, and disk store. */
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, rmdir, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeIngestion } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { chromium, type Browser, type Page } from 'playwright'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole,
  webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'
import {
  KnowledgeImageModel, KnowledgeIngestionModel, KnowledgeQuestionModel, KnowledgeRulesModel, KnowledgeTopicWikiModel,
} from './fixtures/knowledge-ingestion-model.ts'

const EXPECTED = fileURLToPath(new URL('./expected/knowledge/details.expected.md', import.meta.url))
const EVIDENCE_ROOT = fileURLToPath(new URL('../../../.playwright-mcp/knowledge/', import.meta.url))
const INSTALL_ANCHORS = [
  fileURLToPath(new URL('../../../packages/meridian/meridian-knowledge/package.json', import.meta.url)),
  fileURLToPath(new URL('../../../packages/meridian/meridian-client-ui-knowledge/package.json', import.meta.url)),
]
const MODE = webSnapshotMode()
const projectText = '---\ntitle: 项目甲\ncategory: 项目预算\ntags: [年度预算]\n---\n# 项目甲\n\n本项目的支出依据见 [[政策乙]]。\n'
const policyText = '---\ntitle: 政策乙\ncategory: 绩效管理\ntags: [预算审核]\n---\n# 政策乙\n\n特殊依据词：项目申报应附绩效目标。\n'
const uploadName = '年度预算说明.txt'
const uploadText = '共享检索验证词：新增项目应填写年度绩效目标。\n'
let fixtureRoot: string
let overlayPath: string
let dataDir: string
let projectPath: string
let policyPath: string
let scaffold: WebScaffold | undefined
let browser: Browser | undefined
let page: Page
let secondPage: Page
let tripwire: ReturnType<typeof watchConsole>
let secondTripwire: ReturnType<typeof watchConsole>

async function openLibrary(target: Page): Promise<void> {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  await target.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await target.getByRole('navigation', { name: '全局面板' })
    .getByRole('button', { name: '知识库', exact: true }).click()
  await target.locator('[data-knowledge]').getByRole('heading', { name: '财政共享知识库', exact: true }).waitFor()
  await target.locator('[data-knowledge-document]').first().waitFor()
}

async function search(target: Page, query: string): Promise<void> {
  const panel = target.locator('[data-knowledge]')
  await panel.getByLabel('搜索标题、正文或标签', { exact: true }).fill(query)
  const submit = panel.getByRole('button', { name: '搜索', exact: true })
  await submit.click()
  await expect.poll(() => submit.isEnabled()).toBe(true)
}

function ingestionResult(job: KnowledgeIngestion | null | undefined): string | undefined {
  return job?.error ?? job?.phase
}

async function uploadSource(target: Page, collectionName?: string, organize = false): Promise<void> {
  await target.locator('[data-knowledge]').getByRole('button', { name: '上传资料', exact: true }).click()
  const upload = target.getByRole('dialog', { name: '上传原始资料', exact: true })
  await upload.getByLabel('存入知识库', { exact: true }).selectOption(collectionName === undefined ? 'policies' : { label: collectionName })
  await upload.getByLabel('选择文件', { exact: true }).setInputFiles({ name: uploadName, mimeType: 'text/plain', buffer: Buffer.from(uploadText) })
  await upload.getByRole('button', { name: organize ? '上传并整编' : '上传并解析', exact: true }).click()
  await upload.waitFor({ state: 'hidden' })
}

async function classifySelected(target: Page): Promise<void> {
  const detail = target.locator('[data-knowledge-detail]')
  await detail.getByText('解析与分类维护', { exact: true }).click()
  await detail.getByRole('button', { name: '编辑分类', exact: true }).click()
  const classification = target.getByRole('dialog', { name: '编辑分类', exact: true })
  await classification.getByLabel('财政领域', { exact: true }).fill('政府采购')
  await classification.getByLabel('标签', { exact: true }).fill('共享分类')
  await classification.getByRole('button', { name: '保存分类', exact: true }).click()
  await classification.waitFor({ state: 'hidden' })
  await detail.getByText('政府采购', { exact: true }).waitFor()
}

async function boot(): Promise<void> {
  scaffold = await launchWebScaffold({ extraOverlayPath: overlayPath, extraInstallAnchors: INSTALL_ANCHORS })
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  tripwire = watchConsole(page)
  await openLibrary(page)
}

async function closeHost(): Promise<void> {
  const closingBrowser = browser
  browser = undefined
  const closingScaffold = scaffold
  scaffold = undefined
  const errors: unknown[] = []
  try { await closingBrowser?.close() } catch (error) { errors.push(error) }
  try { await closingScaffold?.close() } catch (error) { errors.push(error) }
  if (errors.length > 0) throw new AggregateError(errors, 'Knowledge test cleanup failed.')
}

beforeEach(async () => {
  fixtureRoot = await mkdtemp(join(tmpdir(), 'dsh-knowledge-web-'))
  const projects = join(fixtureRoot, 'projects')
  const policies = join(fixtureRoot, 'policies')
  dataDir = join(fixtureRoot, 'shared-store')
  await mkdir(join(projects, 'wiki'), { recursive: true })
  await mkdir(join(policies, 'wiki'), { recursive: true })
  projectPath = join(projects, 'wiki', '项目甲.md')
  policyPath = join(policies, 'wiki', '政策乙.md')
  await writeFile(projectPath, projectText)
  await writeFile(policyPath, policyText)
  const sourceTime = new Date('2026-01-01T00:00:00.000Z')
  await Promise.all([utimes(projectPath, sourceTime, sourceTime), utimes(policyPath, sourceTime, sourceTime)])
  overlayPath = join(fixtureRoot, 'knowledge.patch.yml')
  await writeFile(overlayPath, JSON.stringify([{ insert: [
    { id: 'meridian-knowledge', name: '@deepseek-ai/dsh-meridian-knowledge', config: {
      roots: [{ id: 'projects', name: '项目库', path: projects }, { id: 'policies', name: '政策库', path: policies }], dataDir, autoOrganizeUploads: false,
      ocrEngine: 'off',
    } },
    { id: 'meridian-knowledge-tools', name: '@deepseek-ai/dsh-meridian-knowledge/tools' },
    { id: 'meridian-knowledge-download', name: '@deepseek-ai/dsh-meridian-knowledge/download' },
    { id: 'ui-meridian-knowledge', name: '@deepseek-ai/dsh-meridian-client-ui-knowledge' },
  ] }, { id: 'connection', config: { trustedHosts: ['knowledge.localhost'] } }], null, 2) + '\n')
  await boot()
})

afterEach(async (context) => {
  if (context.task.result?.state === 'fail' && browser !== undefined && page !== undefined && !page.isClosed()) {
    await saveFailureShot(page, `web-knowledge-${basename(fixtureRoot)}`)
    if (scaffold !== undefined) {
      for (const document of scaffold.ctx.meridianKnowledge.search({ query: '', kind: 'source' }).items) {
        const progress = scaffold.ctx.meridianKnowledge.curation(document.id).ingestion
        if (progress?.sessionId === undefined) continue
        try {
          const log = await scaffold.ctx.meridianKnowledge.ingestionLog({ id: document.id }, new AbortController().signal)
          const errors = log.entries.filter(entry => entry.kind === 'error').map(entry => entry.text)
          console.error('Knowledge task failure:', JSON.stringify({ title: document.title, progress: progress.phase, error: progress.error, errors }))
        } catch (error) {
          console.error('Knowledge task log unavailable:', error instanceof Error ? error.message : String(error))
        }
      }
    }
  }
  try { await closeHost() }
  finally { if (fixtureRoot !== undefined) await rm(fixtureRoot, { recursive: true, force: true }) }
})

it('initializes a library, lets the Agent propose rules and requires approval before activation', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const host = scaffold.ctx
  host.llm.registerAdapter(['knowledge-rules-test'], new KnowledgeRulesModel())
  await host.agentDefaultModel.saveSelection({ provider: 'knowledge-rules-test', model: 'rules' })
  await page.getByRole('button', { name: '新建知识库', exact: true }).click()
  const create = page.getByRole('dialog', { name: '新建知识库', exact: true })
  await create.getByLabel('知识库名称', { exact: true }).fill('共享资料库')
  await create.getByLabel('用途与适用范围', { exact: true }).fill('财政资料共享与来源检索。')
  await create.getByRole('button', { name: '创建', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '库规程与用途', exact: true })
  const activate = settings.getByRole('button', { name: '确认并启用此版本', exact: true })
  await expect.poll(() => activate.isDisabled()).toBe(true)
  await settings.getByText('自动目录 index.md', { exact: true }).click()
  await settings.getByText('资料总数：0。', { exact: false }).waitFor()
  const library = host.meridianKnowledge.catalog().collections.find(item => item.name === '共享资料库')!
  expect((await host.meridianKnowledge.openCollection(library.id)).settings.managedRule).toBeUndefined()
  await settings.getByRole('button', { name: '让 Agent 完善规程', exact: true }).click()
  await expect.poll(async () => (await host.meridianKnowledge.openCollection(library.id)).ruleDraft?.content.includes('## 专项要求')).toBe(true)
  expect((await host.meridianKnowledge.openCollection('policies' as typeof library.id)).ruleDraft).toBeUndefined()
  expect((await host.meridianKnowledge.openCollection(library.id)).settings.managedRule).toBeUndefined()
  await openLibrary(page)
  await page.getByRole('button', { name: '管理知识库「共享资料库」', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置知识库「共享资料库」', exact: true }).click()
  await settings.getByText('专项要求', { exact: true }).waitFor()
  await settings.getByLabel('我已核对以上规程，确认将此版本用于本库', { exact: true }).check()
  await activate.click()
  await expect.poll(async () => (await host.meridianKnowledge.openCollection(library.id)).settings.managedRule?.content.includes('## 专项要求')).toBe(true)
  await compareOrRefreshGolden(fileURLToPath(new URL('./expected/knowledge/library-rules.expected.md', import.meta.url)),
    await captureStableAria(page, '[data-knowledge-rule-preview]', scaffold.workspaceCwd), MODE)
  await settings.getByRole('button', { name: '取消', exact: true }).last().click()
  await uploadSource(page, '共享资料库')
  await page.getByRole('button', { name: '管理知识库「共享资料库」', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置知识库「共享资料库」', exact: true }).click()
  await settings.getByText('自动目录 index.md', { exact: true }).click()
  await settings.getByRole('button', { name: '年度预算说明', exact: true }).click()
  await page.locator('[data-knowledge-detail]').getByText(uploadText.trimEnd(), { exact: true }).waitFor()
  expect(await readFile(policyPath, 'utf8')).toBe(policyText)
  expect(tripwire.pageErrors).toEqual([])
})

it('automatically checks the selected library and preserves repairs while reviewing other findings', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const library = scaffold.ctx.meridianKnowledge
  const source = library.search({ query: '项目甲' }).items[0]!
  const imported = `${projectText}\n另见 [[不存在的原库页面]]。\n`
  await writeFile(projectPath, imported)
  const wiki = await library.writeWiki({ collectionId: source.collectionId, title: '体检测试 Wiki',
    content: '有效引用见 [[政策乙]]。旧资料见 [[不存在的托管页面]]。', sourceIds: [source.id] })

  const panel = page.locator('[data-knowledge]')
  await panel.getByRole('navigation', { name: '知识库目录' }).getByRole('button', { name: /^政策库/ }).click()
  await panel.getByRole('button', { name: '体检', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '知识库体检', exact: true })
  const scope = dialog.getByLabel('体检范围', { exact: true })
  await expect.poll(() => scope.inputValue()).toBe('policies')
  await dialog.getByText(/未发现问题/u).waitFor()
  expect(await dialog.getByText('不存在的托管页面', { exact: true }).count()).toBe(0)

  await scope.selectOption({ label: '全部知识库' })
  await dialog.getByText('不存在的托管页面', { exact: true }).waitFor()
  await dialog.getByText('不存在的原库页面', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: /^可清理/ }).click()
  await dialog.getByText('不存在的托管页面', { exact: true }).waitFor()
  expect(await dialog.getByText('不存在的原库页面', { exact: true }).count()).toBe(0)
  await dialog.getByRole('checkbox', { name: '选择清单中所有可清理项', exact: true }).check()
  await dialog.getByRole('button', { name: /^需人工处理/ }).click()
  await dialog.getByText('不存在的原库页面', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: /^查看资料/ }).click()
  await panel.locator('[data-knowledge-detail]').getByRole('heading', { name: '项目甲', exact: true, level: 2 }).waitFor()
  await panel.getByRole('region', { name: '原文定位' }).getByText('另见 [[不存在的原库页面]]。', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '返回体检', exact: true }).click()
  await dialog.getByRole('button', { name: /^全部问题/ }).click()
  await dialog.getByText('不存在的托管页面', { exact: true }).waitFor()
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'health-check.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd, { replacements: [[wiki.relativePath, 'wiki/<managed-page>.md']] }), MODE)
  await dialog.getByRole('button', { name: /^查看清理方案/ }).click()
  expect((await library.read(wiki.id)).content).toContain('[[不存在的托管页面]]')
  await dialog.getByRole('button', { name: '确认清理', exact: true }).click()
  await dialog.getByText('已清理 1 项。', { exact: true }).waitFor()

  const repaired = await library.read(wiki.id)
  expect(repaired.content).toContain('[[政策乙]]')
  expect(repaired.content).not.toContain('[[不存在的托管页面]]')
  expect(await readFile(projectPath, 'utf8')).toBe(imported)
  expect(tripwire.pageErrors).toEqual([])
})

it('maintains a library through topic navigation, legacy source evidence and a scoped Wiki draft', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const host = scaffold.ctx
  const originalDirectory = join(dirname(dirname(policyPath)), 'raw')
  const originalPath = join(originalDirectory, '应急报备规定.md')
  const legacyPath = join(dirname(policyPath), '应急报备旧页.md')
  const quote = '申报前应填写联络表。'
  const original = `---\ntitle: 应急报备规定\ncategory: 应急报备\n---\n# 应急报备规定\n\n${quote}\n`
  const legacy = '---\ntitle: 应急报备旧页\ncategory: 应急报备\n原文: [raw/应急报备规定.md]\n---\n# 应急报备旧页\n\n往年报备摘要。\n'
  await mkdir(originalDirectory)
  await Promise.all([writeFile(originalPath, original), writeFile(legacyPath, legacy)])
  await host.meridianKnowledge.refresh()
  const source = host.meridianKnowledge.search({ query: '应急报备规定', field: 'title', kind: 'source' }).items[0]!
  const topicModel = new KnowledgeTopicWikiModel(source.id, { line: 7, quote })
  host.llm.registerAdapter(['knowledge-topic-test'], topicModel)
  await host.agentDefaultModel.saveSelection({ provider: 'knowledge-topic-test', model: 'topic' })
  await openLibrary(page)

  const panel = page.locator('[data-knowledge]')
  await panel.getByRole('navigation', { name: '知识库目录' }).getByRole('button', { name: /^政策库/u }).click()
  await panel.getByRole('button', { name: '图书管理员', exact: true }).click()
  const librarian = page.locator('[data-knowledge-librarian]')
  const detail = panel.locator('[data-knowledge-detail]')
  await librarian.getByText('来源检查完成', { exact: true }).waitFor()
  const checkedAt = await librarian.locator('time').textContent()
  expect(checkedAt).toBeTruthy()
  await librarian.getByRole('button', { name: '预览旧来源', exact: true }).click()
  const finding = librarian.getByRole('listitem').filter({ has: page.getByRole('button', { name: '打开「应急报备旧页」', exact: true }) })
  await finding.getByText('原件可定位', { exact: true }).waitFor()
  expect(await finding.getByRole('button', { name: '打开「应急报备规定」', exact: true }).count()).toBe(0)
  await finding.getByText('展开来源记录', { exact: true }).click()
  await finding.getByText('已匹配原件', { exact: true }).waitFor()
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'librarian.expected.md'),
    await captureStableAria(page, '[data-knowledge-librarian]', scaffold.workspaceCwd, {
      replacements: [[checkedAt!, '{{checked-at}}']],
    }), MODE)
  await finding.getByRole('button', { name: '打开「应急报备规定」', exact: true }).click()
  await detail.getByRole('heading', { name: '应急报备规定', exact: true, level: 2 }).waitFor()
  await detail.getByText(quote, { exact: true }).waitFor()
  await detail.getByRole('button', { name: '关闭资料详情', exact: true }).click()
  await librarian.getByRole('button', { name: '检查来源变化', exact: true }).click()
  await librarian.getByText('来源检查完成', { exact: true }).waitFor()
  await expect.poll(() => host.meridianKnowledge.librarianStatus({ collectionId: source.collectionId }))
    .toMatchObject({ phase: 'ready', sources: 1, changed: 0 })

  await librarian.getByRole('button', { name: '主题目录', exact: true }).click()
  const topics = librarian.getByRole('region', { name: '主题目录', exact: true })
  await topics.getByRole('button', { name: '应急报备', exact: true }).waitFor()
  expect(await topics.getByRole('button', { name: '打开「应急报备规定」', exact: true }).count()).toBe(0)
  await topics.getByRole('button', { name: '应急报备', exact: true }).click()
  await topics.getByRole('button', { name: '打开「应急报备规定」', exact: true }).waitFor()
  await topics.getByRole('checkbox', { name: '选择 应急报备规定', exact: true }).check()
  await topics.getByRole('button', { name: '用所选原件更新主题 Wiki', exact: true }).click()
  const topicHeading = detail.getByRole('heading', { name: '应急报备主题 Wiki', exact: true, level: 2 })
  const topicFailure = topics.getByRole('alert')
  await topicHeading.or(topicFailure).waitFor()
  if (await topicFailure.isVisible()) {
    const stored = (await host.sessionPersistence.list()).filter(record => record.header.id.startsWith('knowledge-'))
    const summaries = await Promise.all(stored.map(async (record) => {
      await using log = await host.sessionPersistence.open(record.header.id, 'read')
      const { events } = await log.read()
      return events.map(event => event.type === 'turn/end' || event.type.includes('error')
        ? `${event.type} ${JSON.stringify(event.data)}` : event.type)
    }))
    throw new Error([await topicFailure.textContent(), ...topicModel.trace, JSON.stringify(summaries)].join('\n'))
  }
  await topicHeading.waitFor()
  const published = host.meridianKnowledge.search({ query: '应急报备主题 Wiki', field: 'title', kind: 'wiki' }).items[0]!
  const committed = await host.meridianKnowledge.read(published.id)
  expect(committed.content).toContain(quote)
  expect(committed.document.readOnly).toBe(false)
  expect(committed.links.some(link => link.id === source.id)).toBe(true)
  expect(await readFile(originalPath, 'utf8')).toBe(original)
  expect(await readFile(legacyPath, 'utf8')).toBe(legacy)
  expect(tripwire.pageErrors).toEqual([])
})

it('sorts all filtered documents before pagination and resets the page when the order changes', async () => {
  const directory = dirname(projectPath)
  await Promise.all(Array.from({ length: 45 }, async (_, index) => {
    const name = `排序验证${String(index + 1).padStart(2, '0')}`
    const path = join(directory, `${name}.md`)
    await writeFile(path, `# ${name}\n${'资料'.repeat(index + 1)}\n`)
    const time = new Date(Date.UTC(2026, 0, index + 1))
    await utimes(path, time, time)
  }))
  const panel = page.locator('[data-knowledge]')
  await panel.getByRole('button', { name: '刷新', exact: true }).click()
  await panel.getByRole('navigation', { name: '知识库目录' }).getByRole('button', { name: /^项目库/ }).click()
  await search(page, '排序验证')
  const titles = panel.locator('[data-knowledge-document] strong')
  await expect.poll(() => titles.count()).toBe(40)
  const sort = panel.getByLabel('排序方式', { exact: true })
  await sort.selectOption('title_desc')
  await expect.poll(() => titles.first().textContent()).toBe('排序验证45')
  await expect.poll(() => titles.last().textContent()).toBe('排序验证06')
  await panel.getByRole('button', { name: '下一页', exact: true }).click()
  await expect.poll(() => titles.count()).toBe(5)
  await expect.poll(() => titles.first().textContent()).toBe('排序验证05')
  await expect.poll(() => titles.last().textContent()).toBe('排序验证01')
  await sort.selectOption('title_asc')
  await expect.poll(() => titles.count()).toBe(40)
  await expect.poll(() => titles.first().textContent()).toBe('排序验证01')
  await expect.poll(() => panel.getByRole('button', { name: '上一页', exact: true }).isDisabled()).toBe(true)
  for (const value of ['updated_desc', 'size_desc']) {
    await sort.selectOption(value)
    await expect.poll(() => titles.first().textContent()).toBe('排序验证45')
  }
  for (const value of ['updated_asc', 'size_asc']) {
    await sort.selectOption(value)
    await expect.poll(() => titles.first().textContent()).toBe('排序验证01')
  }
  if (scaffold === undefined) throw new Error('Knowledge test Host stopped unexpectedly.')
  const expected = fileURLToPath(new URL('./expected/knowledge/sorting.expected.md', import.meta.url))
  await compareOrRefreshGolden(expected, await captureStableAria(page, '[aria-label="排序方式"]', scaffold.workspaceCwd), MODE)
  expect(tripwire.pageErrors).toEqual([])
})

it('permanently deletes only confirmed recycle-bin files and collections from local disk', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const localPolicyPath = await realpath(policyPath)
  const localProjectPath = await realpath(projectPath)
  await page.getByRole('button', { name: '查看 政策乙', exact: true }).click()
  await page.locator('[data-knowledge-detail]').getByRole('button', { name: '删除资料', exact: true }).click()
  const removal = page.getByRole('dialog', { name: '删除资料', exact: true })
  await removal.getByRole('checkbox').check()
  await removal.getByRole('button', { name: '确认移入回收站', exact: true }).click()
  await removal.waitFor({ state: 'hidden' })
  expect(await readFile(policyPath, 'utf8')).toBe(policyText)
  await page.getByRole('button', { name: '回收站', exact: true }).click()
  await page.getByRole('button', { name: '永久删除「政策乙.md」', exact: true }).click()
  const purge = page.getByRole('dialog', { name: '永久删除本地文件', exact: true })
  await purge.getByText(localPolicyPath, { exact: true }).waitFor()
  const confirm = purge.getByRole('button', { name: '确认永久删除本地文件', exact: true })
  expect(await confirm.isDisabled()).toBe(true)
  await purge.getByLabel('输入上方文件名或知识库完整名称', { exact: true }).fill('政策乙')
  await purge.getByRole('checkbox').check()
  expect(await confirm.isDisabled()).toBe(true)
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'purge-document.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd, { replacements: [[localPolicyPath, '<POLICY_FILE>']] }), MODE)
  await purge.getByLabel('输入上方文件名或知识库完整名称', { exact: true }).fill('政策乙.md')
  await confirm.click()
  await purge.waitFor({ state: 'hidden' })
  await expect(readFile(policyPath)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(projectPath, 'utf8')).toBe(projectText)
  const trash = page.getByRole('dialog', { name: '回收站', exact: true })
  await trash.getByText('回收站为空。', { exact: true }).waitFor()
  await trash.getByRole('button', { name: '取消', exact: true }).click()

  const retained = join(dirname(dirname(projectPath)), 'README.md')
  await writeFile(retained, '未收录文件保留。')
  await page.getByRole('button', { name: '管理知识库「项目库」', exact: true }).click()
  await page.getByRole('menuitem', { name: '删除知识库「项目库」', exact: true }).click()
  const collectionRemoval = page.getByRole('dialog', { name: '删除知识库', exact: true })
  await collectionRemoval.getByLabel('输入知识库完整名称以确认', { exact: true }).fill('项目库')
  await collectionRemoval.getByRole('checkbox').check()
  await collectionRemoval.getByRole('button', { name: '确认移入回收站', exact: true }).click()
  await collectionRemoval.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '回收站', exact: true }).click()
  await page.getByRole('button', { name: '永久删除「项目库」', exact: true }).click()
  await purge.getByText(localProjectPath, { exact: true }).waitFor()
  await purge.getByLabel('输入上方文件名或知识库完整名称', { exact: true }).fill('项目库')
  await purge.getByRole('checkbox').check()
  await confirm.click()
  await purge.waitFor({ state: 'hidden' })
  await expect(readFile(projectPath)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(retained, 'utf8')).toBe('未收录文件保留。')
  await trash.getByText('回收站为空。', { exact: true }).waitFor()
  await writeFile(join(dirname(policyPath), '保留.md'), '# 仍可检索的资料')
  await closeHost()
  await boot()
  await page.getByRole('button', { name: '回收站', exact: true }).click()
  await page.getByRole('dialog', { name: '回收站', exact: true }).getByText('回收站为空。', { exact: true }).waitFor()
  expect(tripwire.pageErrors).toEqual([])
})

it('separates page-level evidence, copies one clause and exposes review and text gaps', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const originals = join(dirname(policyPath), '..', 'originals')
  await mkdir(originals)
  await writeFile(join(originals, '虚构差旅办法.txt'),
    '## Page 1\n住宿费按规定执行。\n' + '其他说明。\n'.repeat(80) + '## Page 5\n限额另见附表。\n附表仅适用于设备。\n')
  await writeFile(join(originals, '无正文附件.pdf'), 'fixture')
  await writeFile(join(dirname(policyPath), '需核对附件.md'), '---\ntags: [\n---\n请核实识读结果。')
  const panel = page.locator('[data-knowledge]')
  const status = panel.getByRole('group', { name: '按正文状态筛选' })
  await panel.getByRole('button', { name: '刷新', exact: true }).click()
  await status.getByRole('button', { name: '全部 5', exact: true }).waitFor()
  await status.getByRole('button', { name: '需核对 1', exact: true }).click()
  await panel.getByRole('button', { name: '查看 需核对附件' }).waitFor()
  await status.getByRole('button', { name: '全部 5', exact: true }).click()
  await search(page, '住宿费 限额')
  await panel.getByText('查看 2 处命中', { exact: true }).waitFor()
  await panel.getByRole('button', { name: '查看 虚构差旅办法' }).click()
  const evidence = panel.getByRole('region', { name: '原文定位' })
  await evidence.getByText('第 1 页 · 第 2 行', { exact: true }).waitFor()
  await evidence.getByRole('button', { name: '下一处' }).click()
  await evidence.getByText('第 5 页 · 第 84 行', { exact: true }).waitFor()
  await evidence.getByRole('button', { name: '查看上下文' }).click()
  await evidence.getByText(/附表仅适用于设备/u).waitFor()
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'passages.expected.md'),
    await captureStableAria(page, '[data-knowledge-detail] [aria-label="原文定位"]', scaffold.workspaceCwd), MODE)
  await evidence.getByRole('button', { name: '阅读全文' }).click()
  const marked = panel.getByRole('region', { name: '阅读全文' }).locator('mark')
  await marked.waitFor()
  expect(await marked.textContent()).toBe('限额另见附表。')
  await expect.poll(() => marked.evaluate((node) => {
    const box = node.getBoundingClientRect()
    return node === document.activeElement && box.top > 100 && box.bottom < window.innerHeight
  })).toBe(true)
  await panel.getByRole('button', { name: '返回原文定位' }).click()
  await evidence.getByText('第 5 页 · 第 84 行', { exact: true }).waitFor()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await evidence.getByRole('button', { name: '复制引用' }).click()
  await evidence.getByText('已复制', { exact: true }).waitFor()
  expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'))
    .toBe('虚构差旅办法 · 第 5 页 · 第 84 行\noriginals/虚构差旅办法.txt\n\n限额另见附表。')
  await panel.getByRole('button', { name: '关闭资料详情' }).click()
  await panel.getByRole('checkbox', { name: '选择 虚构差旅办法' }).check()
  await search(page, '不存在的条目')
  await panel.getByRole('button', { name: '查看无正文的资料' }).click()
  await panel.getByRole('button', { name: '查看 无正文附件' }).waitFor()
  await panel.getByText('已选择 1 份资料', { exact: true }).click()
  await panel.getByRole('button', { name: '从已选资料移除 虚构差旅办法' }).click()
  expect(await panel.getByRole('button', { name: '问所选资料' }).count()).toBe(0)
  expect(tripwire.pageErrors).toEqual([])
})

it('distinguishes a current policy number from other documents citing it', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const service = scaffold.ctx.meridianKnowledge
  const originals = join(dirname(policyPath), '..', 'originals')
  const documentNumber = '样例财〔2099〕17号'
  const line = '样例机关发布 ' + documentNumber + '，于2099年3月1日印发并注明试行。'
  await mkdir(originals)
  await writeFile(join(originals, '示例住宿规定.txt'), '示例住宿规定\n' + line + '\n')
  await writeFile(join(dirname(projectPath), '差旅引用清单.md'), '依据 ' + documentNumber + ' 编制。')
  await service.refresh()
  const [policy] = service.search({ query: '示例住宿规定', field: 'title' }).items
  if (policy === undefined) throw new Error('Missing the numbered policy fixture.')
  const { id, collectionId } = policy
  const guide = await service.openCollection(collectionId)
  await service.saveCollectionSettings({ ...guide.settings, profile: 'policy' })
  const draft = await service.saveCuration({ id, fields: [
    { key: 'documentNumber', value: documentNumber }, { key: 'issuer', value: '样例机关' },
    { key: 'issueDate', value: '2099年3月1日' }, { key: 'validity', value: '试行' },
    { key: 'documentType', value: '政策依据' }, { key: 'budgetClauses', value: '相关条款参阅附件。' },
    { key: 'sourceLocation', value: '第2行' },
  ], evidence: [{ id, line: 2, endLine: 2, quote: line }], calculations: [], note: '' })
  await service.completeCuration({ id, revision: draft.record!.revision })
  const panel = page.locator('[data-knowledge]')
  const fields = panel.getByLabel('检索范围', { exact: true })
  const results = panel.locator('[data-knowledge-document]')
  const query = panel.getByRole('searchbox')
  const searchButton = panel.getByRole('button', { name: '搜索', exact: true })
  await fields.selectOption('number')
  await panel.getByText('匹配整编文号', { exact: true }).waitFor()
  await query.fill('样例财〔2099〕18号')
  await searchButton.click()
  await expect.poll(() => results.count()).toBe(0)
  await query.fill('样例财 【２０９９】 １７号')
  await searchButton.click()
  await panel.getByRole('button', { name: '查看 示例住宿规定' }).waitFor()
  await expect.poll(() => results.count()).toBe(1)
  await fields.selectOption('all')
  await panel.getByRole('button', { name: '查看 差旅引用清单' }).waitFor()
  await expect.poll(() => results.count()).toBe(2)
  expect(await results.first().innerText()).toContain('示例住宿规定')
  expect(await results.last().innerText()).toContain('依据 ' + documentNumber + ' 编制。')
  expect(tripwire.pageErrors).toEqual([])
})

it('keeps filters, selection and keyboard search usable in a narrow library', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const panel = page.locator('[data-knowledge]')
  const rows = panel.locator('[data-knowledge-document]')
  await page.keyboard.press('/')
  const input = panel.getByRole('searchbox')
  await expect.poll(() => input.evaluate(node => node === document.activeElement)).toBe(true)
  await input.fill('特殊依据词')
  await input.press('Enter')
  await expect.poll(() => rows.count()).toBe(1)
  await input.press('Escape')
  await expect.poll(() => rows.count()).toBe(2)
  await panel.getByRole('button', { name: '筛选条件', exact: true }).click()
  await panel.getByLabel('财政领域', { exact: true }).selectOption('绩效管理')
  await expect.poll(() => rows.count()).toBe(1)
  await panel.getByRole('button', { name: '移除筛选「绩效管理」' }).click()
  await expect.poll(() => rows.count()).toBe(2)
  await panel.getByLabel('财政领域', { exact: true }).press('Escape')
  await panel.getByRole('button', { name: '紧凑列表' }).click()
  const all = panel.getByRole('checkbox', { name: '选择本页全部资料' })
  await all.check()
  await panel.getByText('已选择 2 份资料', { exact: true }).waitFor()
  await panel.getByRole('checkbox', { name: '选择 项目甲', exact: true }).uncheck()
  expect(await all.evaluate(node => node instanceof HTMLInputElement && node.indeterminate)).toBe(true)
  await page.setViewportSize({ width: 390, height: 844 })
  const directory = panel.getByRole('navigation', { name: '知识库目录' })
  await directory.getByRole('button', { name: '切换知识库，当前为「全部知识库」' }).click()
  await directory.getByRole('button', { name: /^项目库/u }).click()
  await directory.getByRole('button', { name: '切换知识库，当前为「项目库」' }).waitFor()
  await expect.poll(() => rows.count()).toBe(1)
  expect(await all.isChecked()).toBe(false)
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'mobile-library.expected.md'),
    await captureStableAria(page, '[data-knowledge]', scaffold.workspaceCwd), MODE)
  expect(tripwire.pageErrors).toEqual([])
})

it('switches search fields, copies source evidence and asks from the selected policy', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const host = scaffold.ctx
  const [project] = host.meridianKnowledge.search({ query: '项目甲' }).items
  const [policy] = host.meridianKnowledge.search({ query: '政策乙' }).items
  if (project === undefined || policy === undefined) throw new Error('The knowledge question fixtures are missing.')
  host.llm.registerAdapter(['knowledge-question-test'], new KnowledgeQuestionModel(policy.id, project.id))
  await host.agentDefaultModel.saveSelection({ provider: 'knowledge-question-test', model: 'question' })

  const panel = page.locator('[data-knowledge]')
  const collections = panel.getByRole('navigation', { name: '知识库目录' })
  await collections.getByRole('button', { name: /^项目库/ }).click()
  await panel.getByRole('checkbox', { name: '选择 项目甲', exact: true }).check()
  await collections.getByRole('button', { name: /^政策库/ }).click()
  await panel.getByRole('checkbox', { name: '选择 政策乙', exact: true }).waitFor()
  expect(await panel.getByRole('checkbox', { name: '选择 项目甲', exact: true }).count()).toBe(0)
  const ask = panel.getByRole('button', { name: '问知识库', exact: true })
  await ask.click()
  await panel.getByText('本次提问将检索「政策库」', { exact: true }).waitFor()
  await ask.click()

  const fields = panel.getByLabel('检索范围', { exact: true })
  const query = panel.getByRole('searchbox')
  await fields.selectOption('title')
  await query.fill('特殊依据词')
  const submit = panel.getByRole('button', { name: '搜索', exact: true })
  await submit.click()
  await expect.poll(() => panel.locator('[data-knowledge-document]').count()).toBe(0)
  await expect.poll(() => submit.isEnabled()).toBe(true)
  await fields.selectOption('all')
  await panel.getByRole('button', { name: '查看 政策乙', exact: true }).click()
  const detail = panel.locator('[data-knowledge-detail]')
  const evidence = detail.getByRole('region', { name: '原文定位' })
  await evidence.getByText('特殊依据词：项目申报应附绩效目标。', { exact: true }).waitFor()
  await evidence.getByText('第 8 行', { exact: true }).waitFor()
  await mkdir(EVIDENCE_ROOT, { recursive: true })
  const workbenchEvidence = await mkdtemp(join(EVIDENCE_ROOT, 'workbench-'))
  await page.screenshot({ path: join(workbenchEvidence, 'source-passage.png'), animations: 'disabled' })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await evidence.getByRole('button', { name: '复制引用', exact: true }).click()
  await evidence.getByText('已复制', { exact: true }).waitFor()
  expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'))
    .toContain('政策乙 · 第 8 行\nwiki/政策乙.md\n\n特殊依据词：项目申报应附绩效目标。')
  await detail.getByRole('button', { name: '关闭资料详情', exact: true }).click()

  await panel.getByRole('checkbox', { name: '选择 政策乙', exact: true }).check()
  await ask.click()
  await panel.getByText('本次提问使用已选的 1 份资料', { exact: true }).waitFor()
  await panel.getByLabel('你的问题', { exact: true }).fill('申报要附什么材料？')
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'scoped-question.expected.md'),
    await captureStableAria(page, '[data-knowledge]', scaffold.workspaceCwd), MODE)
  await page.screenshot({ path: join(workbenchEvidence, 'scoped-question.png'), animations: 'disabled' })
  await panel.getByRole('button', { name: '开始提问', exact: true }).click()
  await page.getByText('项目申报应附绩效目标。依据《政策乙》第 8 行。', { exact: true }).waitFor()
  expect(tripwire.pageErrors).toEqual([])
})

it('searches imported Wiki text and follows cross-collection references in both directions', async () => {
  const panel = page.locator('[data-knowledge]')
  await search(page, '特殊依据词')
  await expect.poll(() => panel.locator('[data-knowledge-document]').count()).toBe(1)
  await panel.getByRole('button', { name: '查看 政策乙', exact: true }).click()
  const detail = page.locator('[data-knowledge-detail]')
  await detail.getByRole('region', { name: '原文定位' }).getByText('特殊依据词：项目申报应附绩效目标。', { exact: true }).waitFor()
  await detail.getByRole('heading', { name: '引用此资料', exact: true }).waitFor()
  await detail.getByRole('button', { name: '项目甲', exact: true }).waitFor()
  if (scaffold === undefined) throw new Error('Knowledge test Host stopped unexpectedly.')
  const sourceLink = detail.getByRole('link', { name: '下载原文件', exact: true })
  const sourceHref = await sourceLink.getAttribute('href')
  if (sourceHref === null) throw new Error('Knowledge source link has no download URL.')
  const downloadReady = page.waitForEvent('download')
  await sourceLink.click()
  const download = await downloadReady
  expect(download.suggestedFilename()).toBe('政策乙.md')
  const downloadedPath = await download.path()
  if (downloadedPath === null) throw new Error('Knowledge source download has no saved file.')
  expect(await readFile(downloadedPath, 'utf8')).toBe(policyText)
  // Host/Origin admission does not require a machine-specific DNS alias.
  const remoteAuthority = `knowledge.localhost:${new URL(scaffold.baseUrl).port}`
  const remoteHeaders = { host: remoteAuthority, origin: `http://${remoteAuthority}` }
  // BrowserAuth signs each authority separately, including the cookie's name.
  const remoteLogin = await page.request.get(scaffold.authenticatedUrl, { headers: { host: remoteAuthority }, maxRedirects: 0 })
  expect(remoteLogin.status()).toBe(303)
  const cookie = remoteLogin.headers()['set-cookie']?.split(';', 1)[0]
  if (cookie === undefined) throw new Error('Remote knowledge login did not issue its authority-bound cookie.')
  const remoteSource = await page.request.get(new URL(sourceHref, scaffold.baseUrl).href, { headers: { ...remoteHeaders, cookie } })
  expect(remoteSource.status()).toBe(200)
  expect(await remoteSource.text()).toBe(policyText)
  expect((await page.request.get(`${scaffold.baseUrl}/api/knowledge/source?id=unknown`)).status()).toBe(404)
  if (browser === undefined) throw new Error('Knowledge test browser stopped unexpectedly.')
  const unauthenticated = await browser.newContext()
  try {
    expect((await unauthenticated.request.get(new URL(sourceHref, scaffold.baseUrl).href, { headers: remoteHeaders })).status()).toBe(401)
  } finally { await unauthenticated.close() }
  await compareOrRefreshGolden(EXPECTED, await captureStableAria(page, '[data-knowledge-detail]', scaffold.workspaceCwd), MODE)
  await mkdir(EVIDENCE_ROOT, { recursive: true })
  const evidenceDir = await mkdtemp(join(EVIDENCE_ROOT, 'run-'))
  await page.screenshot({ path: join(evidenceDir, 'details.png'), animations: 'disabled' })
  await detail.getByRole('button', { name: '项目甲', exact: true }).click()
  await detail.getByRole('button', { name: '政策乙', exact: true }).waitFor()
  await detail.getByRole('button', { name: '返回「政策乙」', exact: true }).click()
  await detail.getByRole('region', { name: '原文定位' }).getByText('第 8 行', { exact: true }).waitFor()
  await detail.getByRole('button', { name: '关闭资料详情', exact: true }).click()
  await search(page, '')
  await panel.getByRole('button', { name: '知识图谱', exact: true }).click()
  const graph = page.locator('[data-knowledge-graph]')
  await graph.getByText('2 个节点 · 1 条关联', { exact: true }).waitFor()
  await expect.poll(() => graph.locator('canvas').count()).toBeGreaterThan(0)
  await page.screenshot({ path: join(evidenceDir, 'graph.png'), animations: 'disabled' })
  await graph.getByRole('region', { name: '图谱中的资料', exact: true }).getByRole('button', { name: /^政策乙/u }).click()
  await graph.getByRole('region', { name: '关系详情', exact: true }).getByRole('button', { name: '打开资料', exact: true }).click()
  await detail.getByText('特殊依据词：项目申报应附绩效目标。', { exact: true }).waitFor()
  await classifySelected(page)
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })
  await panel.getByRole('navigation', { name: '知识库视图' }).getByRole('button', { name: '资料列表', exact: true }).click()
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'views.expected.md'),
    await captureStableAria(page, '[aria-label="知识库视图"]', scaffold.workspaceCwd), MODE)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => panel.evaluate(element => element.getBoundingClientRect().left)).toBeLessThan(100)
  const collectionNavigation = panel.getByRole('navigation', { name: '知识库目录' })
  await expect.poll(() => collectionNavigation.evaluate(element => element.getBoundingClientRect().height)).toBeLessThan(180)
  await collectionNavigation.getByRole('button', { name: /^切换知识库/u }).click()
  await collectionNavigation.getByRole('button', { name: /^政策库/ }).click()
  await expect.poll(() => panel.locator('[data-knowledge-document]').count()).toBe(1)
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.screenshot({ path: join(evidenceDir, 'mobile.png'), animations: 'disabled' })
  expect(await readFile(projectPath, 'utf8')).toBe(projectText)
  expect(await readFile(policyPath, 'utf8')).toBe(policyText)
  expect(tripwire.pageErrors).toEqual([])
})

it('explores verified graph links by depth, direction and type with keyboard-accessible nodes', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const library = scaffold.ctx.meridianKnowledge
  const [project] = library.search({ query: '项目甲' }).items
  if (project === undefined) throw new Error('The graph project fixture is missing.')
  await writeFile(policyPath, `${policyText}\n实施细节见 [[执行细则]]。\n`)
  await writeFile(join(dirname(policyPath), '执行细则.md'), '# 执行细则\n\n示例项目年度材料。\n')
  await writeFile(join(dirname(policyPath), '独立归档.md'), '# 独立归档\n\n未引用其他资料的备查件。\n')
  await library.refresh()
  await library.writeWiki({ collectionId: project.collectionId, title: '编制说明 Wiki',
    content: '这篇整编页直接使用项目原文。', sourceIds: [project.id] })

  const panel = page.locator('[data-knowledge]')
  await panel.getByRole('button', { name: '刷新', exact: true }).click()
  await panel.getByText(/^5 份资料 ·/u).waitFor()
  await panel.getByRole('navigation', { name: '知识库视图' }).getByRole('button', { name: '知识图谱', exact: true }).click()
  const graph = panel.locator('[data-knowledge-graph]')
  await graph.getByText('5 个节点 · 3 条关联', { exact: true }).waitFor()
  await graph.getByRole('checkbox', { name: '仅显示有关联的资料', exact: true }).check()
  await graph.getByText('4 个节点 · 3 条关联', { exact: true }).waitFor()
  const documents = graph.getByRole('region', { name: '图谱中的资料', exact: true })
  await documents.getByRole('searchbox', { name: '在当前图谱中找资料', exact: true }).fill('项目甲')
  await documents.getByRole('button', { name: /^项目甲/u }).focus()
  await page.keyboard.press('Enter')
  const relations = graph.getByRole('region', { name: '关系详情', exact: true })
  await relations.getByRole('button', { name: '打开资料', exact: true }).waitFor()
  expect(await panel.locator('[data-knowledge-detail]').count()).toBe(0)
  await relations.getByText('政策乙', { exact: true }).waitFor()
  await relations.getByText('编制说明 Wiki', { exact: true }).waitFor()
  await relations.getByRole('button', { name: '聚焦关联', exact: true }).click()
  await graph.getByText('3 个节点 · 2 条关联', { exact: true }).waitFor()
  const direction = graph.getByRole('combobox', { name: '关系方向', exact: true })
  const depth = graph.getByRole('combobox', { name: '关联深度', exact: true })
  const kind = graph.getByRole('combobox', { name: '关系类型', exact: true })
  await direction.selectOption('outgoing')
  await graph.getByText('2 个节点 · 1 条关联', { exact: true }).waitFor()
  await depth.selectOption('2')
  await graph.getByText('3 个节点 · 2 条关联', { exact: true }).waitFor()
  await graph.getByRole('button', { name: '图谱中的资料', exact: true }).click()
  await documents.getByRole('searchbox', { name: '在当前图谱中找资料', exact: true }).fill('')
  await documents.getByRole('button', { name: /^执行细则/u }).waitFor()
  await graph.getByRole('button', { name: '关系详情', exact: true }).click()
  await compareOrRefreshGolden(join(dirname(EXPECTED), 'graph-inspector.expected.md'),
    await captureStableAria(page, '[data-knowledge-graph]', scaffold.workspaceCwd), MODE)
  await mkdir(EVIDENCE_ROOT, { recursive: true })
  const evidenceDir = await mkdtemp(join(EVIDENCE_ROOT, 'graph-'))
  await page.screenshot({ path: join(evidenceDir, 'workspace.png'), animations: 'disabled' })

  await kind.selectOption('source')
  await graph.getByText('1 个节点 · 0 条关联', { exact: true }).waitFor()
  await direction.selectOption('incoming')
  await graph.getByText('2 个节点 · 1 条关联', { exact: true }).waitFor()
  await relations.getByText('编制说明 Wiki', { exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => graph.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await graph.getByRole('button', { name: '适应画布', exact: true }).click()
  await graph.screenshot({ path: join(evidenceDir, 'mobile.png'), animations: 'disabled' })
  await relations.getByRole('button', { name: '打开资料', exact: true }).click()
  await panel.locator('[data-knowledge-detail]').getByRole('heading', { name: '项目甲', level: 2, exact: true }).waitFor()
  expect(tripwire.pageErrors).toEqual([])
})

it('approves root rules and completes valid organization without human review', async () => {
  const rulePath = join(dirname(dirname(policyPath)), 'CLAUDE.md')
  const ruleText = '# 库级规程\n核对年度、地区和适用条件；原文不得覆盖。\n'
  await writeFile(rulePath, ruleText)
  const panel = page.locator('[data-knowledge]')
  await panel.getByRole('button', { name: '管理知识库「政策库」', exact: true }).click()
  await page.getByRole('menuitem', { name: '设置知识库「政策库」', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '库规程与用途', exact: true })
  await settings.getByText('可信库级规程', { exact: true }).click()
  await settings.getByText('尚未批准', { exact: true }).waitFor()
  await settings.getByLabel('用途与适用范围', { exact: true }).fill('财政政策检索和预算依据核对。')
  await settings.getByLabel('确认将 CLAUDE.md 用作可信库级规程', { exact: true }).check()
  await settings.getByRole('button', { name: '保存库设置', exact: true }).click()
  await expect.poll(() => settings.getByRole('button', { name:'保存库设置',exact:true }).isEnabled()).toBe(true)
  await settings.getByText('已批准', { exact: true }).waitFor()
  await settings.getByRole('button', { name: '取消', exact: true }).last().click()
  await search(page, '特殊依据词')
  await panel.getByRole('button', { name: '查看 政策乙', exact: true }).click()
  await page.locator('[data-knowledge-detail]').getByRole('button', { name: '整编结果', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '整编结果', exact: true })
  await dialog.getByRole('button', { name: '编辑整编结果', exact: true }).click()
  await expect.poll(() => dialog.getByLabel('内容概述', { exact: true }).isEnabled()).toBe(true)
  await dialog.getByLabel('内容概述', { exact: true }).fill('项目申报所需绩效材料。')
  await dialog.getByLabel('适用范围', { exact: true }).fill('项目申报材料核对。')
  await dialog.getByLabel('原文页码、章节或表格位置', { exact: true }).fill('政策乙，第8行。')
  await dialog.getByRole('button', { name: '保存整编草稿', exact: true }).click()
  await dialog.getByText('至少添加一条带原文行号的逐字摘录。', { exact: false }).waitFor()
  await dialog.getByLabel('起始行', { exact: true }).fill('8')
  await dialog.getByLabel('结束行', { exact: true }).fill('8')
  await dialog.getByLabel('逐字原文摘录', { exact: true }).fill('特殊依据词：项目申报应附绩效目标。')
  await dialog.getByRole('button', { name: '添加定位依据', exact: true }).click()
  await dialog.getByRole('button', { name: '保存整编草稿', exact: true }).click()
  await dialog.getByText('Agent 已整编', { exact: true }).waitFor()
  expect(await dialog.getByRole('checkbox').count()).toBe(0)
  if (scaffold === undefined) throw new Error('Knowledge test Host stopped unexpectedly.')
  await compareOrRefreshGolden(fileURLToPath(new URL('./expected/knowledge/curation.expected.md', import.meta.url)),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), MODE)
  expect(await readFile(policyPath, 'utf8')).toBe(policyText)
  expect(await readFile(rulePath, 'utf8')).toBe(ruleText)
  expect(await readdir(join(dataDir, 'curation'))).toHaveLength(3)
  expect(tripwire.pageErrors).toEqual([])
})

async function bootWithAutomaticOrganization(): Promise<WebScaffold> {
  await closeHost()
  const overlay = JSON.parse(await readFile(overlayPath, 'utf8')) as { insert?: { id: string; config?: { autoOrganizeUploads?: boolean } }[] }[]
  const entry = overlay.flatMap(item => item.insert ?? []).find(item => item.id === 'meridian-knowledge')
  if (entry?.config === undefined) throw new Error('Knowledge test overlay missing.')
  entry.config.autoOrganizeUploads = true
  await writeFile(overlayPath, JSON.stringify(overlay))
  await boot()
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  return scaffold
}

it('runs batch subagents concurrently without chats, retains invalid evidence as failed, and retries only unfinished work', async () => {
  const { ctx: host, workspaceCwd } = await bootWithAutomaticOrganization()
  const entered = new Set<string>()
  const release = Promise.withResolvers<undefined>()
  let retryAllowed = false
  const foreign = host.meridianKnowledge.search({ query: '项目甲' }).items[0]!
  host.llm.registerAdapter(['knowledge-batch-test'], new KnowledgeIngestionModel(foreign.id, async (source) => {
    entered.add(source.id)
    await release.promise
  }, (title, quote) => title === '批量乙' && !retryAllowed ? '不存在的原文摘录。' : quote))
  await host.agentDefaultModel.saveSelection({ provider: 'knowledge-batch-test', model: 'batch' })
  const ordinaryBefore = await host.sessionController.list({}, new AbortController().signal)
  const added: string[] = []
  host.on('api-session/added', (summary) => { added.push(summary.sessionId) })
  try {
    await page.getByRole('button', { name: '上传资料', exact: true }).click()
    const upload = page.getByRole('dialog', { name: '上传原始资料', exact: true })
    await upload.getByLabel('存入知识库', { exact: true }).selectOption('policies')
    await upload.getByLabel('选择文件', { exact: true }).setInputFiles(['批量甲', '批量乙'].map(name => ({
      name: `${name}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`${uploadText}${name}的补充说明。\n`),
    })))
    expect(await upload.getByLabel('使用 subagent 批量整编', { exact: true }).isChecked()).toBe(true)
    await upload.getByRole('button', { name: '上传并整编', exact: true }).click()
    await expect.poll(() => host.meridianKnowledge.batches({}).items[0]?.failures[0]?.error ?? entered.size).toBe(2)
    const tasks = page.locator('[data-knowledge-batches]')
    await page.getByRole('heading', { name: '整编中心', exact: true }).waitFor()
    await tasks.locator('summary').click()
    const batch = host.meridianKnowledge.batches({}).items[0]!
    expect(batch).toMatchObject({ uploadedFiles: 2, running: 2, parallel: true })
    expect(added).toEqual([])
    await page.goto('about:blank')
    release.resolve(undefined)
    await expect.poll(() => host.meridianKnowledge.batches({}).items[0]?.completed).toBe(1)
    await expect.poll(() => host.meridianKnowledge.batches({}).items[0]?.failed).toBe(1)
    const first = host.meridianKnowledge.search({ query: '批量甲', kind: 'source' }).items[0]!
    const firstRevision = host.meridianKnowledge.curation(first.id).record!.revision
    const second = host.meridianKnowledge.search({ query: '批量乙', kind: 'source' }).items[0]!
    expect(host.meridianKnowledge.curation(second.id).state).toBe('draft')
    const childIds = [first, second].map(document => host.meridianKnowledge.curation(document.id).ingestion!.sessionId!)
    const stored = await host.sessionPersistence.list()
    const children = stored.filter(record => childIds.includes(record.header.id))
    expect(children).toHaveLength(2)
    expect(children.every(record => record.header.origin === 'subagent' && record.header.cwd === undefined)).toBe(true)
    expect(new Set(children.map(record => record.header.parentSession)).size).toBe(1)
    expect(await readdir(join(dataDir, 'runs'))).toEqual([])
    const visible = await host.sessionController.list({}, new AbortController().signal)
    expect(visible.items.map(item => item.sessionId)).toEqual(ordinaryBefore.items.map(item => item.sessionId))
    retryAllowed = true
    await openLibrary(page)
    await page.getByRole('button', { name: '整编中心', exact: true }).click()
    await tasks.locator('summary').click()
    await tasks.getByRole('button', { name: '处理未完成项', exact: true }).click()
    await expect.poll(() => host.meridianKnowledge.batches({}).items[0]?.completed).toBe(2)
    expect(host.meridianKnowledge.batches({}).items[0]?.failed).toBe(0)
    expect(host.meridianKnowledge.curation(first.id).record?.revision).toBe(firstRevision)
    await tasks.getByText('已收录 2 · 选中文件 2 · 已整编 2 · 运行中 0 · 排队 0 · 异常 0 · 待处理 0', { exact: true }).waitFor()
    await compareOrRefreshGolden(fileURLToPath(new URL('./expected/knowledge/background-batch.expected.md', import.meta.url)),
      await captureStableAria(page, '[data-knowledge-batches]', workspaceCwd), MODE)
    await page.getByText('当前没有需要整编的资料。', { exact: true }).waitFor()
    await page.getByRole('tab', { name: /^已完成整编/ }).click()
    await page.getByLabel('搜索整编文件', { exact: true }).fill('批量乙')
    const detail = page.locator('[data-organization-document]').filter({ hasText: '批量乙' })
    await detail.getByRole('button', { name: '查看任务记录', exact: true }).click()
    await detail.locator('[data-knowledge-task-log]').getByText('调用工具 · knowledge_read', { exact: true }).waitFor()
    expect(await page.getByRole('dialog').count()).toBe(0)
    await detail.getByRole('button', { name: '查看任务记录', exact: true }).first().click()
    expect(await detail.locator('[data-knowledge-task-log]').count()).toBe(0)
    await detail.getByRole('button', { name: '整编结果', exact: true }).click()
    await detail.getByRole('button', { name: '收起「批量乙」', exact: true }).click()
    expect(await detail.getByRole('heading', { name: '整编结果', exact: true }).count()).toBe(0)
    expect(tripwire.pageErrors).toEqual([])
  } finally { release.resolve(undefined) }
})

it('skips renamed local originals and duplicate batch uploads and shows every file in the organization center', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  const host = scaffold.ctx
  await writeFile(join(dirname(projectPath), '历史原件.txt'), '从未提交整编的历史原件。')
  await writeFile(join(dirname(projectPath), '历史扫描件.bin'), Buffer.from([0, 1, 2]))
  await host.meridianKnowledge.refresh()
  expect(host.meridianKnowledge.organizationTasks({ tab: 'needed' }).total).toBe(0)
  const before = host.meridianKnowledge.catalog().collections.reduce((total, item) => total + item.documents, 0)
  await page.getByRole('button', { name: '上传资料', exact: true }).click()
  const upload = page.getByRole('dialog', { name: '上传原始资料', exact: true })
  await upload.getByLabel('存入知识库', { exact: true }).selectOption('projects')
  await upload.getByLabel('选择文件', { exact: true }).setInputFiles([
    { name: '改名政策.md', mimeType: 'text/markdown', buffer: Buffer.from(policyText) },
    { name: uploadName, mimeType: 'text/plain', buffer: Buffer.from(uploadText) },
    { name: '同一份新材料.txt', mimeType: 'text/plain', buffer: Buffer.from(uploadText) },
  ])
  await upload.getByRole('button', { name: '上传并解析', exact: true }).click()
  await upload.getByText('已跳过「改名政策.md」：政策库 已有「政策乙」，未重复收录。', { exact: true }).waitFor()
  await upload.getByText('已跳过「同一份新材料.txt」', { exact: false }).waitFor()
  await upload.getByRole('button', { name: '取消', exact: true }).last().click()
  const center = page.locator('[data-knowledge-organization]')
  await center.getByRole('heading', { name: '整编中心', exact: true }).waitFor()
  expect(host.meridianKnowledge.catalog().collections.reduce((total, item) => total + item.documents, 0)).toBe(before + 1)
  expect(host.meridianKnowledge.batches({}).items[0]).toMatchObject({ uploadedFiles: 1, skippedFiles: 2, unfinishedUploads: 0 })
  expect(await readdir(join(dataDir, 'records'))).toHaveLength(1)
  const batches = center.locator('[data-knowledge-batches]')
  await batches.locator('summary').click()
  await batches.getByText('已跳过重复文件 2 份', { exact: true }).waitFor()
  await batches.getByRole('button', { name: '查看批次文件', exact: true }).click()
  await expect.poll(() => center.locator('[data-organization-document]').count()).toBe(1)
  const uploaded = host.meridianKnowledge.search({ query: '共享检索验证词' }).items[0]!
  const time = center.locator('time[data-upload-time]').first()
  expect(await time.getAttribute('datetime')).toBe(uploaded.uploadedAt)
  expect(new Date(uploaded.uploadedAt!).toISOString()).toBe(uploaded.uploadedAt)
  const uploadTime = await time.innerText()
  await compareOrRefreshGolden(fileURLToPath(new URL('./expected/knowledge/organization-center.expected.md', import.meta.url)),
    await captureStableAria(page, '[data-knowledge-organization]', scaffold.workspaceCwd, {
      replacements: [[uploadTime, '<UPLOAD_TIME>']],
    }), MODE)
  const row = center.locator('[data-organization-document]').first()
  await row.getByRole('button', { name: '查看任务记录', exact: true }).click()
  await row.getByText('暂时没有可显示的运行记录。', { exact: true }).waitFor()
  expect(await page.getByRole('dialog').count()).toBe(0)
  expect(await readFile(policyPath, 'utf8')).toBe(policyText)
  expect(tripwire.pageErrors).toEqual([])
})

it('keeps uploaded originals and retries their organization after a queue write failure', async () => {
  const { ctx: host } = await bootWithAutomaticOrganization()
  const foreign = host.meridianKnowledge.search({ query: '项目甲' }).items[0]!
  host.llm.registerAdapter(['knowledge-queue-retry-test'], new KnowledgeIngestionModel(foreign.id))
  await host.agentDefaultModel.saveSelection({ provider: 'knowledge-queue-retry-test', model: 'organization' })
  const queue = join(dataDir, 'ingestions.json')
  // A directory at the registry path blocks only replacement of the queue file in this store.
  await mkdir(queue)
  const names = ['批次原件甲', '批次原件乙']
  await page.getByRole('button', { name: /^项目库/u }).click()
  await page.getByRole('button', { name: '上传资料', exact: true }).click()
  const upload = page.getByRole('dialog', { name: '上传原始资料', exact: true })
  await upload.getByLabel('存入知识库', { exact: true }).selectOption('policies')
  await upload.getByLabel('选择文件', { exact: true }).setInputFiles(names.map(name => ({
    name: `${name}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`${name}的虚构年度计划。\n`),
  })))
  await upload.getByRole('button', { name: '上传并整编', exact: true }).click()
  for (const name of names) {
    await upload.getByRole('status').getByText(`「${name}.txt」已保存，自动整编排队失败`, { exact: false }).waitFor()
    expect(host.meridianKnowledge.search({ query: name, kind: 'source' }).items).toHaveLength(1)
  }
  expect(host.meridianKnowledge.batches({}).items[0]).toMatchObject({ uploadedFiles: 2, skippedFiles: 0, pending: 2 })
  await rmdir(queue)
  await upload.getByRole('button', { name: '前往整编中心重试', exact: true }).click()
  await upload.waitFor({ state: 'hidden' })
  const center = page.locator('[data-knowledge-organization]')
  await center.getByRole('heading', { name: '整编中心', exact: true }).waitFor()
  const batches = center.locator('[data-knowledge-batches]')
  await batches.locator('summary').click()
  await batches.getByRole('button', { name: '处理未完成项', exact: true }).click()
  await expect.poll(() => host.meridianKnowledge.batches({}).items[0]?.completed).toBe(2)
  expect(host.meridianKnowledge.batches({}).items[0]).toMatchObject({ uploadedFiles: 2, skippedFiles: 0, unfinishedUploads: 0 })
  expect(tripwire.pageErrors).toEqual([])
})

it('automatically organizes an upload and adds a cited Wiki to search and the collection index', async () => {
  const { ctx: host, workspaceCwd } = await bootWithAutomaticOrganization()
  const foreign = host.meridianKnowledge.search({ query: '项目甲' }).items[0]!
  host.llm.registerAdapter(['knowledge-organization-test'], new KnowledgeIngestionModel(foreign.id))
  await host.agentDefaultModel.saveSelection({ provider: 'knowledge-organization-test', model: 'organization' })
  await uploadSource(page, undefined, true)
  const uploaded = host.meridianKnowledge.search({ query: '共享检索验证词', kind: 'source' }).items[0]!
  await expect.poll(() => ingestionResult(host.meridianKnowledge.curation(uploaded.id).ingestion)).toBe('completed')
  await search(page, '共享检索验证词')
  await page.getByRole('button', { name: '查看 年度预算说明', exact: true }).click()
  await page.locator('[data-knowledge-detail]').getByRole('button', { name: '整编结果', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '整编结果', exact: true })
  await dialog.getByText('新增项目应填写年度绩效目标。', { exact: true }).waitFor()
  expect(await dialog.getByRole('button', { name: '复核通过', exact: true }).count()).toBe(0)
  expect(await dialog.getByLabel('内容概述', { exact: true }).count()).toBe(0)
  await dialog.getByText(uploadText.trimEnd(), { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '查看任务记录', exact: true }).waitFor()
  const curation = host.meridianKnowledge.curation(uploaded.id)
  expect(curation.state).toBe('organized')
  expect(curation.issues).toEqual([])
  expect(curation.ingestion?.sessionId).toBeDefined()
  const wiki = host.meridianKnowledge.search({ query: '随新增项目一并填写', kind: 'wiki' }).items[0]!
  expect(wiki).toMatchObject({ title: '年度预算说明 Wiki', collectionId: uploaded.collectionId })
  expect((await host.meridianKnowledge.readCollectionIndex({ id: uploaded.collectionId })).content).toContain(wiki.title)
  expect(host.meridianKnowledge.graph({ collectionId: uploaded.collectionId }).edges)
    .toContainEqual(expect.objectContaining({ source: wiki.id, target: uploaded.id }))
  const persisted = await readFile(join(dataDir, 'ingestions.json'), 'utf8')
  expect(persisted).toContain('completed')
  expect(host.meridianKnowledge.search({ query: '项目甲' }).items[0]?.category).toBe(foreign.category)
  const logs = await readdir(join(dataDir, 'curation'))
  expect(logs).toHaveLength(2)
  const current = await host.meridianKnowledge.sourceFile(uploaded.id)
  expect(await readFile(current.path, 'utf8')).toBe(uploadText)
  await using sessionLog = await host.sessionPersistence.open(curation.ingestion!.sessionId!, 'read')
  const { events } = await sessionLog.read(0, 300)
  expect(events.length).toBeLessThan(300)
  const log = JSON.stringify(events)
  expect(log).toContain('Organization writes are limited to the selected document.')
  expect(log).toContain('knowledge_save_upload_wiki')
  expect(log).toContain('"plugin":"meridian-knowledge"')
  const prompt = events.find(event => event.type === 'user/message')?.data.content.find(block => block.type === 'text')?.text
  if (prompt === undefined) throw new Error('Organization instructions were not logged.')
  const normalizedPrompt = prompt.replace(JSON.stringify({ id: uploaded.id, collectionId: uploaded.collectionId, title: uploaded.title }),
    JSON.stringify({ id: '<uploaded-document>', collectionId: uploaded.collectionId, title: uploaded.title }))
  await expect(`${normalizedPrompt}\n`)
    .toMatchFileSnapshot('./expected/knowledge/organization-prompt.expected.md')
  await expect.poll(() => dialog.getByRole('button', { name: '让 Agent 重新整理', exact: true }).isEnabled()).toBe(true)
  await compareOrRefreshGolden(fileURLToPath(new URL('./expected/knowledge/automatic-organization.expected.md', import.meta.url)),
    await captureStableAria(page, '[role="dialog"]', workspaceCwd), MODE)
  expect(tripwire.pageErrors).toEqual([])
})

it('sends an uploaded image to the vision route and indexes its linked Wiki', async () => {
  const { ctx: host } = await bootWithAutomaticOrganization()
  host.llm.registerAdapter(['knowledge-image-test'], new KnowledgeImageModel())
  await host.agentDefaultModel.saveSelection({ provider: 'knowledge-image-test', model: 'vision' })
  await page.getByRole('button', { name: '上传资料', exact: true }).click()
  const upload = page.getByRole('dialog', { name: '上传原始资料', exact: true })
  await upload.getByLabel('存入知识库', { exact: true }).selectOption('policies')
  await upload.getByLabel('选择文件', { exact: true }).setInputFiles({ name: '图表原件.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') })
  await upload.getByRole('button', { name: '上传并整编', exact: true }).click()
  await upload.getByRole('status').getByText('已收录「图表原件.png」', { exact: false }).waitFor()
  await upload.getByRole('button', { name: '取消', exact: true }).last().click()
  await upload.waitFor({ state: 'hidden' })

  const source = host.meridianKnowledge.search({ query: '图表原件', kind: 'source' }).items[0]!
  const curation = () => host.meridianKnowledge.curation(source.id)
  await expect.poll(() => ingestionResult(curation().ingestion)).toBe('completed')
  const wiki = host.meridianKnowledge.search({ query: '图中标明', kind: 'wiki' }).items[0]!
  expect((await host.meridianKnowledge.readCollectionIndex({ id: source.collectionId })).content).toContain(wiki.title)
  expect(host.meridianKnowledge.graph({ collectionId: source.collectionId }).edges)
    .toContainEqual(expect.objectContaining({ source: wiki.id, target: source.id }))
  await using log = await host.sessionPersistence.open(curation().ingestion!.sessionId!, 'read')
  const { events } = await log.read(0, 300)
  expect(events.some(event => event.type === 'tool/result' && JSON.stringify(event.data).includes('"type":"image"'))).toBe(true)
  expect(tripwire.pageErrors).toEqual([])
})

it('shares parsed uploads across authenticated browsers and retains originals after Host restart', async () => {
  const panel = page.locator('[data-knowledge]')
  for (const name of ['空知识库', '政府采购库']) {
    await panel.getByRole('button', { name: '新建知识库', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建知识库', exact: true })
    await dialog.getByLabel('知识库名称', { exact: true }).fill(name)
    await dialog.getByRole('button', { name: '创建', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('dialog', { name: '库规程与用途', exact: true }).getByRole('button', { name: '取消', exact: true }).last().click()
    await expect.poll(() => panel.getByRole('navigation', { name: '知识库目录' }).getByRole('button', { name: new RegExp(`^${name}`) }).getAttribute('aria-pressed')).toBe('true')
  }
  await uploadSource(page, '政府采购库')
  await panel.getByRole('button', { name: '资料列表', exact: true }).click()
  await search(page, '共享检索验证词')
  const uploaded = panel.locator('[data-knowledge-document]')
  await expect.poll(() => uploaded.count()).toBe(1)
  await uploaded.getByText('正文可检索', { exact: true }).waitFor()
  const fileDirectories = await readdir(join(dataDir, 'files'))
  expect(fileDirectories).toHaveLength(1)
  const revisions = await readdir(join(dataDir, 'files', fileDirectories[0]!))
  expect(revisions).toHaveLength(1)
  const original = join(dataDir, 'files', fileDirectories[0]!, revisions[0]!, uploadName)
  expect(await readFile(original, 'utf8')).toBe(uploadText)

  if (browser === undefined) throw new Error('Knowledge test browser stopped unexpectedly.')
  secondPage = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  secondTripwire = watchConsole(secondPage)
  await openLibrary(secondPage)
  await secondPage.getByRole('navigation', { name: '知识库目录' }).getByRole('button', { name: /^空知识库/ }).waitFor()
  await search(secondPage, '共享检索验证词')
  await expect.poll(() => secondPage.locator('[data-knowledge-document]').count()).toBe(1)
  await secondPage.locator('[data-knowledge-document]').getByRole('button').first().click()
  await secondPage.getByRole('region', { name: '原文定位' }).getByText(uploadText.trim(), { exact: true }).waitFor()
  await classifySelected(secondPage)
  const sourceHref = await secondPage.locator('[data-knowledge-detail]').getByRole('link', { name: '下载原文件', exact: true }).getAttribute('href')
  if (sourceHref === null || scaffold === undefined) throw new Error('Uploaded source has no authenticated download URL.')
  await secondPage.locator('[data-knowledge-detail]').getByRole('button', { name: '删除资料', exact: true }).click()
  const deletion = secondPage.getByRole('dialog', { name: '删除资料', exact: true })
  expect(await deletion.getByRole('button', { name: '确认移入回收站', exact: true }).isDisabled()).toBe(true)
  await deletion.getByRole('checkbox').check()
  await deletion.getByRole('button', { name: '确认移入回收站', exact: true }).click()
  await deletion.waitFor({ state: 'hidden' })
  expect((await secondPage.request.get(new URL(sourceHref, scaffold.baseUrl).href)).status()).toBe(404)
  await secondPage.getByRole('button', { name: '管理知识库「政府采购库」', exact: true }).click()
  await secondPage.getByRole('menuitem', { name: '删除知识库「政府采购库」', exact: true }).click()
  const collectionDeletion = secondPage.getByRole('dialog', { name: '删除知识库', exact: true })
  await collectionDeletion.getByRole('checkbox').check()
  await collectionDeletion.getByLabel('输入知识库完整名称以确认', { exact: true }).fill('政府采购')
  expect(await collectionDeletion.getByRole('button', { name: '确认移入回收站', exact: true }).isDisabled()).toBe(true)
  await collectionDeletion.getByLabel('输入知识库完整名称以确认', { exact: true }).fill('政府采购库')
  await collectionDeletion.getByRole('button', { name: '确认移入回收站', exact: true }).click()
  await collectionDeletion.waitFor({ state: 'hidden' })
  await panel.getByRole('button', { name: '刷新', exact: true }).click()
  await search(page, '共享检索验证词')
  await expect.poll(() => panel.locator('[data-knowledge-document]').count()).toBe(0)
  expect(secondTripwire.pageErrors).toEqual([])
  expect(tripwire.pageErrors).toEqual([])

  await closeHost()
  await boot()
  await page.getByRole('navigation', { name: '知识库目录' }).getByRole('button', { name: /^空知识库/ }).waitFor()
  expect(await page.getByRole('button', { name: /^政府采购库/ }).count()).toBe(0)
  await page.getByRole('button', { name: '回收站', exact: true }).click()
  const trash = page.getByRole('dialog', { name: '回收站', exact: true })
  await trash.getByRole('button', { name: '恢复「政府采购库」', exact: true }).waitFor()
  expect(await trash.getByRole('button', { name: `恢复「${uploadName}」`, exact: true }).isDisabled()).toBe(true)
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  await compareOrRefreshGolden(fileURLToPath(new URL('./expected/knowledge/trash.expected.md', import.meta.url)),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), MODE)
  await trash.getByRole('button', { name: '恢复「政府采购库」', exact: true }).click()
  await expect.poll(() => trash.getByRole('button', { name: `恢复「${uploadName}」`, exact: true }).isEnabled()).toBe(true)
  await trash.getByRole('button', { name: `恢复「${uploadName}」`, exact: true }).click()
  await trash.getByText('回收站为空。', { exact: true }).waitFor()
  await trash.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('navigation', { name: '知识库目录' }).getByRole('button', { name: /^政府采购库/ }).click()
  await search(page, '共享分类')
  await expect.poll(() => page.locator('[data-knowledge-document]').count()).toBe(1)
  await page.getByRole('button', { name: '查看 年度预算说明', exact: true }).waitFor()
  await search(page, '共享检索验证词')
  await expect.poll(() => page.locator('[data-knowledge-document]').count()).toBe(1)
  await page.locator('[data-knowledge-document]').getByRole('button').first().click()
  await page.getByRole('region', { name: '原文定位' }).getByText(uploadText.trim(), { exact: true }).waitFor()
  expect(await readFile(original, 'utf8')).toBe(uploadText)
  expect(await readFile(projectPath, 'utf8')).toBe(projectText)
  expect(await readFile(policyPath, 'utf8')).toBe(policyText)
  expect(tripwire.pageErrors).toEqual([])
})

it.skipIf(MODE !== 'record')('builds a cited Wiki through an ordinary live-model chat', async () => {
  if (scaffold === undefined) throw new Error('Knowledge test Host is not running.')
  await uploadSource(page)
  await search(page, '共享检索验证词')
  await page.getByRole('button', { name: '查看 年度预算说明', exact: true }).click()
  const detail = page.locator('[data-knowledge-detail]')
  const sourceHref = await detail.getByRole('link', { name: '下载原文件', exact: true }).getAttribute('href')
  if (sourceHref === null) throw new Error('Uploaded source has no download URL.')
  const sourceId = new URL(sourceHref, scaffold.baseUrl).searchParams.get('id')
  if (sourceId === null) throw new Error('Uploaded source has no document identity.')
  await detail.getByRole('button', { name: '让智能体构建 Wiki', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '让智能体构建 Wiki', exact: true })
  await dialog.getByLabel('整理要求（可选）', { exact: true }).fill(
    '仅根据选定资料创建一篇标题为“年度预算说明测试”的 Wiki。必须先调用 knowledge_read，再调用 knowledge_write_wiki；'
    + '正文保留“年度绩效目标”的要求并引用选定资料 ID。只创建这一篇，不调用其他文件写入工具。完成后回复“知识整理完成”。',
  )
  const settled = scaffold.whenTurnSettled()
  await dialog.getByRole('button', { name: '开始整理', exact: true }).click()
  const sessionId = await settled
  const session = scaffold.ctx.agents.get(sessionId)?.session
  if (session === undefined) throw new Error('Wiki construction did not retain its ordinary chat.')
  const events = session.snapshotEvents()
  expect(events.some(event => event.type === 'tool/call' && event.data.name === 'knowledge_read')).toBe(true)
  expect(events.some(event => event.type === 'tool/call' && event.data.name === 'knowledge_write_wiki')).toBe(true)
  expect(events.filter(event => event.type === 'turn/end').at(-1)?.data.reason.kind).toBe('completed')
  const records = await Promise.all((await readdir(join(dataDir, 'records')))
    .map(async name => JSON.parse(await readFile(join(dataDir, 'records', name), 'utf8')) as {
      document: { title: string; kind: string; readOnly: boolean }
      sourceIds: string[]
      fileRelative?: string
    }))
  const wikiRecords = records.filter(record => record.document.kind === 'wiki')
  expect(wikiRecords).toHaveLength(1)
  expect(wikiRecords[0]?.document).toMatchObject({ title: '年度预算说明测试', kind: 'wiki', readOnly: false })
  expect(wikiRecords[0]?.sourceIds).toEqual([sourceId])
  const wikiPath = wikiRecords[0]?.fileRelative
  if (wikiPath === undefined) throw new Error('The committed Wiki record does not name its saved Markdown.')
  const wikiText = await readFile(join(dataDir, wikiPath), 'utf8')
  expect(wikiText).toContain('年度绩效目标')
  expect(wikiText).toContain(sourceId)
  const sourceRevisions = await readdir(join(dataDir, 'files', sourceId))
  expect(sourceRevisions).toHaveLength(1)
  expect(await readFile(join(dataDir, 'files', sourceId, sourceRevisions[0]!, uploadName), 'utf8')).toBe(uploadText)
  await openLibrary(page)
  await search(page, '年度预算说明测试')
  await page.getByRole('button', { name: '查看 年度预算说明测试', exact: true }).waitFor()
  expect(await readFile(projectPath, 'utf8')).toBe(projectText)
  expect(await readFile(policyPath, 'utf8')).toBe(policyText)
  expect(tripwire.pageErrors).toEqual([])
})
