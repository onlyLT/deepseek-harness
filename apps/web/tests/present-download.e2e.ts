/** Cold recorded deliveries download through the shipped Web graph without a Host desktop. */
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  acknowledgeReloadConnectionLoss, captureStableAria, compareOrRefreshGolden,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/present/session.v3.jsonl', import.meta.url))
const EXPECTED = fileURLToPath(new URL('./expected/present-download/cards.expected.md', import.meta.url))
const MODE = webSnapshotMode()

describe('web e2e: delivered file downloads', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({ extraOverlayPath: fileURLToPath(new URL('./present-download.overlay.yml', import.meta.url)) })
    await seedSession(scaffold, await readFile(FIXTURE, 'utf8'), 'present-download')
    await writeFile(join(scaffold.workspaceCwd, 'report.txt'), 'CURRENT_REPORT\n')
    await writeFile(join(scaffold.workspaceCwd, '说明.txt'), Uint8Array.of(80, 75, 0, 255))
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.getByRole('treeitem').first().click()
    await page.getByRole('treeitem').nth(1).click()
    await page.locator('[data-presented-files-row]').waitFor()
  })

  afterAll(async () => {
    try { await browser?.close() }
    finally { await scaffold?.close() }
  })

  it('saves current bytes and Unicode names after reload, then retries a removed source', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-present-download'))
    const unauthenticated = await fetch(new URL('/api/present.download?sessionId=present-download&seq=7&index=0', scaffold.authenticatedUrl))
    expect(unauthenticated.status).toBe(401)
    await unauthenticated.arrayBuffer()
    await page.getByText('This Host has no desktop available to open files or folders in external apps. Files can still be previewed in the sidebar.', { exact: true }).waitFor()
    await compareOrRefreshGolden(EXPECTED, await captureStableAria(page, '[data-presented-files-row]', scaffold.workspaceCwd), MODE)
    for (const reload of [false, true]) {
      if (reload) {
        const warningStart = tripwire.warnings.length
        await page.reload({ waitUntil: 'load' })
        acknowledgeReloadConnectionLoss(tripwire, warningStart)
      }
      for (const name of ['report.txt', '说明.txt']) {
        const downloaded = page.waitForEvent('download')
        await page.getByRole('button', { name: `Download ${name}`, exact: true }).click()
        const file = await downloaded
        expect(file.suggestedFilename()).toBe(name)
        const path = await file.path()
        if (path === null) throw new Error('browser did not save the delivered file')
        expect(await readFile(path)).toEqual(await readFile(join(scaffold.workspaceCwd, name)))
        await expect.poll(() => page.getByRole('button', { name: `Download ${name}`, exact: true }).isEnabled()).toBe(true)
      }
      await writeFile(join(scaffold.workspaceCwd, 'report.txt'), 'EDITED_REPORT\n')
    }
    await unlink(join(scaffold.workspaceCwd, 'report.txt'))
    const missing = page.waitForResponse(response => response.url().includes('/api/present.download?'))
    await page.getByRole('button', { name: 'Download report.txt', exact: true }).click()
    expect((await missing).status()).toBe(404)
    await page.getByText('Could not download. Try again.', { exact: true }).waitFor()
    await writeFile(join(scaffold.workspaceCwd, 'report.txt'), 'RESTORED_REPORT\n')
    const restored = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download report.txt', exact: true }).click()
    const restoredPath = await (await restored).path()
    if (restoredPath === null) throw new Error('browser did not save the restored file')
    expect(await readFile(restoredPath, 'utf8')).toBe('RESTORED_REPORT\n')
    await page.mouse.move(10, 10)
    await page.screenshot({ path: fileURLToPath(new URL('../../../.artifacts/present-download.png', import.meta.url)) })
    await page.setViewportSize({ width: 480, height: 900 })
    const row = page.locator('[data-presented-files-row]')
    await row.scrollIntoViewIfNeeded()
    for (const button of await row.getByRole('button').all()) {
      const bounds = await button.boundingBox()
      expect(bounds).not.toBeNull()
      expect(bounds!.x).toBeGreaterThanOrEqual(0)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(480)
    }
    expect(page.context().pages()).toHaveLength(1)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  })
})
