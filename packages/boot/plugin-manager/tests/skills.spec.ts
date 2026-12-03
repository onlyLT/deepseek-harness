/** Skill imports preserve resources and refuse paths outside the user-owned installation. */
import { lstat, mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { importManagedSkill, listManagedSkills, readManagedSkill, removeManagedSkill, setManagedSkillEnabled } from '../src/skills.ts'
import type { SkillUpload } from '../src/types.ts'

vi.mock('node:fs/promises', { spy: true })
vi.mock('fflate', { spy: true })
afterEach(() => { vi.restoreAllMocks() })

const MARKDOWN = '---\nname: example-skill\ndescription: A complete example.\n---\nRead references/guide.md.\n'
const LIMITS = { bytes: 1024 * 1024, files: 20 }
const signal = new AbortController().signal
const file = (path: string, content: string) => ({ path, data: Buffer.from(content).toString('base64') })
const markdown = (content = MARKDOWN): SkillUpload => ({ kind: 'markdown', files: [file('download.md', content)] })

async function fixture() {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'skill-management-')))
  onTestFinished(() => rm(home, { recursive: true, force: true }))
  return home
}

it('imports Markdown, preserves its bytes, disables discovery by moving the directory, and removes the disabled skill', async () => {
  const home = await fixture()
  const ctx = new Context()
  expect(await importManagedSkill(home, markdown(), LIMITS, signal)).toMatchObject({ name: 'example-skill', managed: true, enabled: true })
  expect(await readManagedSkill(home, 'example-skill', true)).toBe(MARKDOWN)
  await setManagedSkillEnabled(home, 'example-skill', false)
  expect(await listManagedSkills(ctx, home)).toMatchObject([{ name: 'example-skill', enabled: false }])
  await expect(readFile(join(home, 'skills/example-skill/SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  await setManagedSkillEnabled(home, 'example-skill', true)
  expect(await readManagedSkill(home, 'example-skill', true)).toBe(MARKDOWN)
  await setManagedSkillEnabled(home, 'example-skill', false)
  await removeManagedSkill(home, 'example-skill', false)
  expect(await listManagedSkills(ctx, home)).toEqual([])
})

it.each(['directory', 'zip'] as const)('preserves binary resources from a %s with one wrapper directory', async (kind) => {
  const home = await fixture()
  const bytes = new Uint8Array([0, 255, 128, 10])
  const entries = { 'example/SKILL.md': strToU8(MARKDOWN), 'example/assets/data.bin': bytes, 'example/scripts/run.sh': strToU8('echo example\n') }
  const upload: SkillUpload = kind === 'zip'
    ? { kind, files: [{ path: 'example.zip', data: Buffer.from(zipSync(entries)).toString('base64') }] }
    : { kind, files: Object.entries(entries).map(([path, content]) => ({ path, data: Buffer.from(content).toString('base64') })) }
  await importManagedSkill(home, upload, LIMITS, signal)
  expect(await readFile(join(home, 'skills/example-skill/assets/data.bin'))).toEqual(Buffer.from(bytes))
  expect(await readFile(join(home, 'skills/example-skill/scripts/run.sh'), 'utf8')).toBe('echo example\n')
})

it('keeps existing active and disabled skills byte-identical on duplicate imports', async () => {
  const home = await fixture()
  await importManagedSkill(home, markdown(), LIMITS, signal)
  const replacement = markdown(MARKDOWN.replace('Read references/guide.md.', 'Changed.'))
  await expect(importManagedSkill(home, replacement, LIMITS, signal)).rejects.toMatchObject({ details: { reason: 'conflict' } })
  expect(await readManagedSkill(home, 'example-skill', true)).toBe(MARKDOWN)
  await setManagedSkillEnabled(home, 'example-skill', false)
  await expect(importManagedSkill(home, replacement, LIMITS, signal)).rejects.toMatchObject({ details: { reason: 'conflict' } })
  expect(await readManagedSkill(home, 'example-skill', false)).toBe(MARKDOWN)
})

it.each(['../escape', '/escape', 'C:/escape', 'assets/../../escape', 'assets\\escape', 'NUL.txt', 'assets/name.'])('refuses unsafe import path %s', async (path) => {
  const home = await fixture()
  await expect(importManagedSkill(home, { kind: 'directory', files: [file('SKILL.md', MARKDOWN), file(path, 'unsafe')] }, LIMITS, signal))
    .rejects.toMatchObject({ details: { reason: 'invalid' } })
  expect(await readdir(home)).toEqual([])
})

it.each(['missing metadata', '---\nname: ../escape\ndescription: Invalid\n---\nBody.', MARKDOWN.replace('description:', 'invalid:'), MARKDOWN.replace('---\nRead', 'user-invocable: maybe\n---\nRead')])('refuses malformed instructions before writing: %s', async (content) => {
  const home = await fixture()
  await expect(importManagedSkill(home, markdown(content), LIMITS, signal)).rejects.toMatchObject({ details: { reason: 'invalid' } })
  expect(await readdir(home)).toEqual([])
})

it('bounds expanded ZIP bytes and directory file count before publishing', async () => {
  const home = await fixture()
  const archive = zipSync({ 'SKILL.md': strToU8(MARKDOWN), 'assets/large': new Uint8Array(5000) })
  await expect(importManagedSkill(home, { kind: 'zip', files: [{ path: 'skill.zip', data: Buffer.from(archive).toString('base64') }] }, { bytes: 1000, files: 20 }, signal))
    .rejects.toMatchObject({ details: { reason: 'limit' } })
  await expect(importManagedSkill(home, { kind: 'directory', files: [file('SKILL.md', MARKDOWN), file('extra', 'x')] }, { bytes: 1000, files: 1 }, signal))
    .rejects.toMatchObject({ details: { reason: 'limit' } })
  expect(await readdir(home)).toEqual([])
})

it('accepts exact multibyte byte limits and rejects the first byte over', async () => {
  const home = await fixture()
  const text = `${MARKDOWN}中文`
  const bytes = Buffer.byteLength(text)
  await expect(importManagedSkill(home, markdown(text), { bytes: bytes - 1, files: 1 }, signal)).rejects.toMatchObject({ details: { reason: 'limit' } })
  await importManagedSkill(home, markdown(text), { bytes, files: 1 }, signal)
  expect(await readManagedSkill(home, 'example-skill', true)).toBe(text)
})

it('retains invalid local entries for uninstall and never removes a linked directory target', async () => {
  const home = await fixture()
  const outside = join(home, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'SKILL.md'), MARKDOWN)
  await mkdir(join(home, 'skills/broken'), { recursive: true })
  await writeFile(join(home, 'skills/broken/SKILL.md'), 'invalid')
  await symlink(outside, join(home, 'skills/linked'), 'junction')
  const list = await listManagedSkills(new Context(), home)
  expect(list.find(skill => skill.name === 'broken')).toMatchObject({ managed: true, error: 'missing YAML frontmatter' })
  expect(list.find(skill => skill.name === 'linked')?.managed).toBe(false)
  await expect(removeManagedSkill(home, 'linked', true)).rejects.toMatchObject({ details: { reason: 'read-only' } })
  await expect(removeManagedSkill(home, '../outside', true)).rejects.toMatchObject({ details: { reason: 'invalid' } })
  await removeManagedSkill(home, 'broken', true)
  expect(await readFile(join(outside, 'SKILL.md'), 'utf8')).toBe(MARKDOWN)
})

it('cleans unpublished files after a resource path collision and after cancellation', async () => {
  const home = await fixture()
  const upload: SkillUpload = { kind: 'directory', files: [file('SKILL.md', MARKDOWN), file('assets', 'file'), file('assets/data', 'collision')] }
  await expect(importManagedSkill(home, upload, LIMITS, signal)).rejects.toBeDefined()
  expect(await readdir(join(home, 'skills/.staging'))).toEqual([])
  const abort = new AbortController()
  abort.abort(new Error('Disposed'))
  await expect(importManagedSkill(home, markdown(), LIMITS, abort.signal)).rejects.toThrow('Disposed')
  expect(await readdir(join(home, 'skills/.staging'))).toEqual([])
  await expect(readFile(join(home, 'skills/example-skill/SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('manages existing flat skills and refuses ambiguous flat and directory names', async () => {
  const home = await fixture()
  await mkdir(join(home, 'skills'))
  await writeFile(join(home, 'skills/example-skill.md'), MARKDOWN)
  await expect(importManagedSkill(home, markdown(), LIMITS, signal)).rejects.toMatchObject({ details: { reason: 'conflict' } })
  expect(await readManagedSkill(home, 'example-skill', true)).toBe(MARKDOWN)
  await setManagedSkillEnabled(home, 'example-skill', false)
  expect(await readManagedSkill(home, 'example-skill', false)).toBe(MARKDOWN)
  await setManagedSkillEnabled(home, 'example-skill', true)
  await mkdir(join(home, 'skills/example-skill'))
  await writeFile(join(home, 'skills/example-skill/SKILL.md'), MARKDOWN)
  expect((await listManagedSkills(new Context(), home)).every(skill => !skill.managed)).toBe(true)
  await expect(removeManagedSkill(home, 'example-skill', true)).rejects.toMatchObject({ details: { reason: 'conflict' } })
  await rm(join(home, 'skills/example-skill'), { recursive: true })
  await removeManagedSkill(home, 'example-skill', true)
  await expect(readManagedSkill(home, 'example-skill', true)).rejects.toMatchObject({ details: { reason: 'not-found' } })
})

it('lists other registry sources without duplicating a discovered user installation', async () => {
  const home = await fixture()
  await importManagedSkill(home, markdown(), LIMITS, signal)
  const ctx = new Context()
  await ctx.plugin(SkillRegistry)
  onTestFinished(() => ctx.fiber.dispose())
  ctx.skills.register({ name: 'example-skill', description: 'Discovered user skill.', content: 'Body.', source: 'user-dsh', path: join(home, 'skills/example-skill/SKILL.md') })
  ctx.skills.register({ name: 'virtual-skill', description: 'Virtual.', content: 'Body.', source: 'bundled' })
  ctx.skills.register({ name: 'custom-skill', description: 'Custom.', content: 'Body.', source: 'custom', path: join(home, 'custom/SKILL.md') })
  const listed = await listManagedSkills(ctx, home)
  expect(listed.filter(skill => skill.name === 'example-skill')).toHaveLength(1)
  expect(listed.find(skill => skill.name === 'virtual-skill')).toMatchObject({ managed: false, source: 'bundled' })
  expect(listed.find(skill => skill.name === 'custom-skill')?.path).toBe(join(home, 'custom/SKILL.md'))
})

it('rejects a linked management container and linked instruction-file reads', async () => {
  const home = await fixture()
  await importManagedSkill(home, markdown(), LIMITS, signal)
  const path = join(home, 'skills/example-skill/SKILL.md')
  const stats = await lstat(path)
  const original = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(lstat).mockImplementation((async candidate => String(candidate) === path
    ? Object.assign(stats, { isSymbolicLink: () => true }) : original.lstat(candidate)))
  await expect(readManagedSkill(home, 'example-skill', true)).rejects.toMatchObject({ details: { reason: 'read-only' } })
  vi.mocked(lstat).mockRestore()
  await rm(join(home, 'skills/.disabled'), { recursive: true })
  await mkdir(join(home, 'outside'))
  await symlink(join(home, 'outside'), join(home, 'skills/.disabled'), 'junction')
  await expect(listManagedSkills(new Context(), home)).rejects.toMatchObject({ details: { reason: 'read-only' } })
})

it('preserves filesystem diagnostics and retains malformed metadata for removal', async () => {
  const home = await fixture()
  await importManagedSkill(home, markdown(), LIMITS, signal)
  const directory = await lstat(join(home, 'skills/.disabled'))
  const denied = Object.assign(new Error('Permission denied'), { code: 'EACCES' })
  vi.mocked(lstat).mockResolvedValueOnce(directory).mockResolvedValueOnce(directory).mockRejectedValueOnce(denied)
  await expect(readManagedSkill(home, 'example-skill', true)).rejects.toBe(denied)
  vi.mocked(readFile).mockRejectedValueOnce('File unavailable')
  expect((await listManagedSkills(new Context(), home))[0]?.error).toBe('File unavailable')
  await mkdir(join(home, 'skills/different-name'))
  await writeFile(join(home, 'skills/different-name/SKILL.md'), MARKDOWN)
  expect((await listManagedSkills(new Context(), home)).find(skill => skill.name === 'different-name')?.error).toContain('Directory name differs')
})

it('ignores archive metadata and directory entries while preserving regular resources', async () => {
  const home = await fixture()
  const archive = zipSync({ 'SKILL.md': strToU8(MARKDOWN), 'assets/': new Uint8Array(), 'assets/data': strToU8('data'),
    '__MACOSX/junk': strToU8('metadata'), '.DS_Store': strToU8('metadata'), 'assets/.DS_Store': strToU8('metadata') })
  await importManagedSkill(home, { kind: 'zip', files: [{ path: 'example.zip', data: Buffer.from(archive).toString('base64') }] }, LIMITS, signal)
  expect((await readdir(join(home, 'skills/example-skill'))).sort()).toEqual(['SKILL.md', 'assets'])
  expect(await readdir(join(home, 'skills/example-skill/assets'))).toEqual(['data'])
})

it('checks actual expanded bytes independently of archive metadata and refuses conflicting enablement', async () => {
  const home = await fixture()
  vi.mocked(unzipSync).mockReturnValueOnce({ 'SKILL.md': new Uint8Array(2000) })
  await expect(importManagedSkill(home, { kind: 'zip', files: [file('bad.zip', 'small input')] }, { bytes: 1000, files: 10 }, signal))
    .rejects.toMatchObject({ details: { reason: 'limit' } })
  await expect(importManagedSkill(home, markdown(), { bytes: 1, files: 1 }, signal)).rejects.toMatchObject({ details: { reason: 'limit' } })
  await expect(importManagedSkill(home, { kind: 'zip', files: [file('one.zip', ''), file('two.zip', '')] }, LIMITS, signal))
    .rejects.toMatchObject({ details: { reason: 'invalid' } })
  await importManagedSkill(home, markdown(), LIMITS, signal)
  await setManagedSkillEnabled(home, 'example-skill', false)
  await mkdir(join(home, 'skills/example-skill'))
  await expect(setManagedSkillEnabled(home, 'example-skill', true)).rejects.toMatchObject({ details: { reason: 'conflict' } })
})

it.each([
  { kind: 'zip' as const, files: [file('bad.zip', 'not a ZIP')] },
  { kind: 'markdown' as const, files: [{ path: 'SKILL.md', data: '@@@' }] },
  { kind: 'markdown' as const, files: [file('one.md', MARKDOWN), file('two.md', MARKDOWN)] },
  { kind: 'directory' as const, files: [file('SKILL.md', MARKDOWN), file('skill.MD', MARKDOWN)] },
  { kind: 'directory' as const, files: [file('one/SKILL.md', MARKDOWN), file('two/SKILL.md', MARKDOWN)] },
  { kind: 'directory' as const, files: [file('SKILL.md', MARKDOWN), file('nested/SKILL.md', MARKDOWN)] },
])('refuses malformed or multi-skill uploads %#', async (upload) => {
  const home = await fixture()
  await expect(importManagedSkill(home, upload, LIMITS, signal)).rejects.toMatchObject({ details: { reason: 'invalid' } })
  expect(await readdir(home)).toEqual([])
})

it('rejects ZIP traversal and case-colliding resources before extracting', async () => {
  const home = await fixture()
  for (const entries of [
    { 'SKILL.md': strToU8(MARKDOWN), '../escape': strToU8('escape') },
    { 'SKILL.md': strToU8(MARKDOWN), 'assets/A': strToU8('one'), 'assets/a': strToU8('two') },
  ]) {
    const archive = Buffer.from(zipSync(entries)).toString('base64')
    await expect(importManagedSkill(home, { kind: 'zip', files: [{ path: 'bad.zip', data: archive }] }, LIMITS, signal))
      .rejects.toMatchObject({ details: { reason: 'invalid' } })
  }
  expect(await readdir(home)).toEqual([])
})
