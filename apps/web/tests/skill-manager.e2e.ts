/** Skill management through the shipping Web composition, with real file intake and no model calls. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, strToU8 } from 'fflate'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, expect, it, onTestFailed } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { ZH_BROWSER_LOCALE, saveFailureShot } from './support.ts'

let scaffold: WebScaffold
let browser: Browser
let page: Page
let tripwire: ReturnType<typeof watchConsole>
const MODE = webSnapshotMode()
const EXPECTED = fileURLToPath(new URL('./expected/skill-manager/manager.expected.md', import.meta.url))
const markdown = (name: string) => `---\nname: ${name}\ndescription: 用于验证 Skill 管理与资源导入。\n---\nRead references/guide.md before starting.\n`

beforeAll(async () => {
  scaffold = await launchWebScaffold({ profile: { packages: [] } })
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.waitForSelector('[class*="frame"]')
  await page.getByRole('navigation', { name: '全局面板' }).getByRole('button', { name: '插件', exact: true }).click()
  await page.locator('[data-skill-manager]').getByRole('button', { name: '上传 Skill', exact: true }).waitFor()
})

afterAll(async () => {
  await browser?.close()
  await scaffold?.close()
})

it('imports Markdown, ZIP resources, and a whole folder, then previews, filters, disables, and uninstalls', async () => {
  onTestFailed(() => saveFailureShot(page, 'web-skill-manager'))
  const manager = page.locator('[data-skill-manager]')
  const openUpload = async () => {
    await manager.getByRole('button', { name: '上传 Skill', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '上传 Skill', exact: true })
    await dialog.waitFor()
    return dialog
  }
  const importFile = async (name: string, buffer: Buffer) => {
    const dialog = await openUpload()
    await dialog.locator('input[type="file"][accept]').setInputFiles({ name, mimeType: name.endsWith('.zip') ? 'application/zip' : 'text/markdown', buffer })
    await dialog.getByRole('button', { name: '导入', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await importFile('notes.md', Buffer.from(markdown('upload-markdown')))
  expect(await readFile(join(scaffold.harnessHome, 'skills/upload-markdown/SKILL.md'), 'utf8')).toBe(markdown('upload-markdown'))
  const archive = zipSync({ 'example/SKILL.md': strToU8(markdown('upload-zip')), 'example/references/guide.md': strToU8('ZIP resource.\n') })
  await importFile('example.zip', Buffer.from(archive))
  expect(await readFile(join(scaffold.harnessHome, 'skills/upload-zip/references/guide.md'), 'utf8')).toBe('ZIP resource.\n')
  const folder = join(scaffold.workspaceCwd, 'folder-skill')
  await mkdir(join(folder, 'references'), { recursive: true })
  await writeFile(join(folder, 'SKILL.md'), markdown('upload-folder'))
  await writeFile(join(folder, 'references/guide.md'), 'Folder resource.\n')
  const dialog = await openUpload()
  await dialog.locator('input[webkitdirectory]').setInputFiles(folder)
  await dialog.getByRole('button', { name: '导入', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  expect(await readFile(join(scaffold.harnessHome, 'skills/upload-folder/references/guide.md'), 'utf8')).toBe('Folder resource.\n')

  await manager.getByRole('button', { name: '查看 Skill upload-folder', exact: true }).click()
  const preview = page.getByRole('dialog', { name: 'upload-folder', exact: true })
  await expect.poll(() => preview.locator('pre').textContent()).toBe(markdown('upload-folder'))
  await page.keyboard.press('Escape')
  const search = manager.getByRole('searchbox', { name: '搜索 Skill 名称或描述' })
  await search.fill('upload-folder')
  expect(await manager.locator('[data-managed-skill]').count()).toBe(1)
  await search.fill('')
  const toggle = manager.getByRole('switch', { name: '启用 Skill upload-folder', exact: true })
  await toggle.click()
  await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('false')
  expect(await readFile(join(scaffold.harnessHome, 'skills/.disabled/upload-folder/references/guide.md'), 'utf8')).toBe('Folder resource.\n')
  const snapshot = await captureStableAria(page, '[data-skill-manager]', scaffold.workspaceCwd)
  await compareOrRefreshGolden(EXPECTED, snapshot, MODE)
  const evidence = fileURLToPath(new URL('../../../.playwright-mcp/skill-manager/', import.meta.url))
  await mkdir(evidence, { recursive: true })
  await manager.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(evidence, 'manager.png') })
  await toggle.click()
  await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('true')

  const duplicate = await openUpload()
  await duplicate.locator('input[type="file"][accept]').setInputFiles({ name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown('upload-folder')) })
  await duplicate.getByRole('button', { name: '导入', exact: true }).click()
  await duplicate.getByText('同名 Skill 已存在。请先卸载已有版本，再导入。', { exact: true }).waitFor()
  await duplicate.getByRole('button', { name: '关闭', exact: true }).last().click()
  for (const name of ['upload-folder', 'upload-markdown', 'upload-zip']) {
    await manager.getByRole('button', { name: `卸载 Skill ${name}`, exact: true }).click()
    const confirmation = page.getByRole('dialog', { name: `卸载 Skill「${name}」？`, exact: true })
    await confirmation.getByRole('button', { name: '卸载', exact: true }).click()
    await confirmation.waitFor({ state: 'hidden' })
    await expect(readFile(join(scaffold.harnessHome, 'skills', name, 'SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  }
  expect(await manager.locator('[data-managed-skill]').count()).toBe(0)
  expect(tripwire.pageErrors).toEqual([])
})
