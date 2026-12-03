/** Exercise a disposable installed deployment: recovery, upload, disconnect, and completed activation. */
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

if (process.env.MERIDIAN_UPGRADE_ACCEPTANCE !== 'disposable-deployment') {
  throw new Error('This test restores live data. Run only against a disposable deployment.');
}
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const config = JSON.parse(await readFile('/var/lib/dsh-meridian-updater/config.json', 'utf8'));
const token = (await readFile('/var/lib/dsh-meridian-updater/admin-token', 'utf8')).trim();
const base = `http://${config.authority}`;
const directory = process.env.MERIDIAN_ACCEPTANCE_OUTPUT;
await mkdir(directory, { recursive: true });
const status = async () => {
  const response = await fetch(`${base}/api/status`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  return response.json();
};
async function waitFor(phase) {
  const end = Date.now() + 600_000;
  while (Date.now() < end) {
    const value = await status();
    if (value.phase === phase) return value;
    if (['failed', 'recovery-failed', 'aborted'].includes(value.phase)) throw new Error(JSON.stringify(value));
    await delay(1000);
  }
  throw new Error(`Timed out waiting for ${phase}`);
}
const browser = await chromium.launch();
const errors = [];
try {
  let page = await browser.newPage({ viewport: { width: 1100, height: 1100 } });
  const connect = async () => {
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(base);
    await page.getByLabel('升级管理员凭据', { exact: true }).fill(token);
    await page.getByRole('button', { name: '进入升级管理' }).click();
    await page.locator('#controls').waitFor({ state: 'visible' });
  };
  await connect();
  assert.equal((await status()).currentVersion, '2026.11.12.1');
  await page.locator('#confirm').check();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '恢复升级前版本', exact: true }).click();
  await waitFor('rolled-back');
  assert.equal((await status()).currentVersion, 'ubuntu24-usb-initial');
  console.log('Real browser rollback restored the original release');
  await page.locator('#package').setInputFiles(process.env.MERIDIAN_ACCEPTANCE_PACKAGE);
  await page.getByRole('button', { name: '上传并验证', exact: true }).click();
  await page.locator('#release').waitFor({ state: 'visible', timeout: 600_000 });
  const ready = await page.locator('body').ariaSnapshot();
  const expected = new URL('./expected/ready.txt', import.meta.url);
  if (process.env.RECORD_UPDATER_PAGE === '1') await writeFile(expected, ready + '\n');
  else assert.equal(ready + '\n', await readFile(expected, 'utf8'));
  await page.screenshot({ path: `${directory}/updater-ready.png`, fullPage: true });
  await page.locator('#confirm').check();
  await page.getByRole('button', { name: '一键升级', exact: true }).click();
  await page.waitForFunction(() => !document.getElementById('confirm').checked);
  await page.close();
  const result = await waitFor('succeeded');
  assert.equal(result.currentVersion, '2026.11.12.1');
  console.log('Signed package uploaded and installed after the browser disconnected');
  page = await browser.newPage({ viewport: { width: 1100, height: 1100 } });
  await connect();
  await page.screenshot({ path: `${directory}/updater-complete.png`, fullPage: true });
  assert.equal((await fetch(`${base}/api/status`)).status, 403);
  assert.equal((await fetch(`${base}/api/status`, { headers: { Authorization: `Bearer ${token}`, Origin: 'http://untrusted.test' } })).status, 403);
  assert.deepEqual(errors, []);
  console.log('Reconnected administrator sees completion; unauthenticated and cross-site requests refused');
} finally {
  await browser.close();
}
