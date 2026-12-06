/** Bounded skill imports and user-home management; all imported resources become regular files. */
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import type { Context } from '@deepseek-ai/cordis'
import { isSkillName } from '@deepseek-ai/dsh-skill'
import { parseSkillMarkdown } from '@deepseek-ai/dsh-skill-filesystem/markdown'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ManagedSkill, SkillProblem, SkillUpload } from './types.ts'

/** Import limits applied to encoded input, expanded bytes, and file count. */
export interface SkillImportLimits {
  bytes: number
  files: number
}

function refuse(reason: SkillProblem, message: string): never {
  throw new RemoteError('skills/refused', message, { reason })
}

async function info(path: string) {
  try { return await lstat(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

function validName(name: string): void {
  if (!isSkillName(name)) refuse('invalid', `Invalid skill name: ${name}`)
}

function validPath(path: string): void {
  if (path === '' || path.split('/').some(part => part === '' || part === '.' || part === '..'
    || /[<>:"\\|?*\x00-\x1f]/u.test(part) || /[. ]$/u.test(part)
    || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part))) {
    refuse('invalid', `Unsafe resource path: ${path}`)
  }
}

/** Canonicalize the configured user root; internal containers must never follow links. */
async function roots(home: string): Promise<{ active: string; disabled: string; staging: string }> {
  await mkdir(join(home, 'skills'), { recursive: true, mode: 0o700 })
  const active = await realpath(join(home, 'skills'))
  for (const name of ['.disabled', '.staging']) {
    const path = join(active, name)
    await mkdir(path, { recursive: true, mode: 0o700 })
    const entry = await lstat(path)
    if (!entry.isDirectory() || entry.isSymbolicLink()) refuse('read-only', `Skill container must be a directory: ${path}`)
  }
  return { active, disabled: join(active, '.disabled'), staging: join(active, '.staging') }
}

async function localSkill(path: string, name: string, enabled: boolean): Promise<ManagedSkill> {
  const entry = await lstat(path)
  const file = entry.isDirectory() ? join(path, 'SKILL.md') : path
  const mutable = !entry.isSymbolicLink() && (entry.isDirectory() || entry.isFile())
  try {
    const parsed = parseSkillMarkdown(await readFile(file, 'utf8'))
    return { name, description: parsed.description, path: file, source: 'user-dsh', managed: mutable, enabled,
      ...parsed.name === name ? {} : { error: `Directory name differs from skill name: ${parsed.name}` } }
  } catch (error) {
    return { name, description: '', path: file, source: 'user-dsh', managed: mutable, enabled,
      error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * List mutable user-home entries and the registry's remaining winning skills.
 * @param ctx - context with an optional skill registry.
 * @param home - current profile's Harness home.
 * @returns skills sorted by name, retaining invalid local entries for removal.
 */
export async function listManagedSkills(ctx: Context, home: string): Promise<ManagedSkill[]> {
  const root = await roots(home)
  const skills: ManagedSkill[] = []
  for (const [enabled, dir] of [[true, root.active], [false, root.disabled]] as const) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const name = entry.isFile() ? entry.name.replace(/\.md$/u, '') : entry.name
      if (!isSkillName(name) || (entry.isFile() && !entry.name.endsWith('.md'))) continue
      skills.push(await localSkill(join(dir, entry.name), name, enabled))
    }
  }
  for (const skill of skills) {
    if (skills.some(other => other !== skill && other.name === skill.name && other.enabled === skill.enabled)) {
      skill.managed = false
      skill.error = `Multiple user entries have this skill name: ${skill.name}`
    }
  }
  const discovered = await ctx.get('skills')?.list() ?? []
  for (const skill of discovered) {
    if (skills.some(local => local.path === skill.path)) continue
    skills.push({ name: skill.name, description: skill.description, source: skill.source,
      managed: false, enabled: true, ...skill.path === undefined ? {} : { path: skill.path } })
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source))
}

async function target(home: string, name: string, enabled: boolean): Promise<string> {
  validName(name)
  const root = await roots(home)
  const parent = enabled ? root.active : root.disabled
  const directory = join(parent, name)
  const flat = join(parent, `${name}.md`)
  const directoryInfo = await info(directory)
  if (directoryInfo !== undefined && await info(flat) !== undefined) refuse('conflict', `Multiple user entries have this skill name: ${name}`)
  const path = directoryInfo === undefined ? flat : directory
  const entry = await info(path)
  if (entry === undefined) refuse('not-found', `Skill not found: ${name}`)
  if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) refuse('read-only', `Skill is not a managed regular file or directory: ${name}`)
  return path
}

/**
 * Read a user-home skill without accepting a caller-supplied filesystem path.
 * @param home - current Harness home.
 * @param name - validated directory or flat-file name.
 * @param enabled - selects the active or disabled user directory.
 * @returns complete Markdown including frontmatter.
 */
export async function readManagedSkill(home: string, name: string, enabled: boolean): Promise<string> {
  const path = await target(home, name, enabled)
  const file = (await lstat(path)).isDirectory() ? join(path, 'SKILL.md') : path
  if ((await lstat(file)).isSymbolicLink()) refuse('read-only', `Linked skill instructions cannot be managed: ${name}`)
  return readFile(file, 'utf8')
}

function decode(data: string, limit: number): Uint8Array {
  if (data.length > Math.ceil(limit / 3) * 4) refuse('limit', 'Skill upload exceeds the byte limit')
  const bytes = Buffer.from(data, 'base64')
  if (bytes.toString('base64') !== data) refuse('invalid', 'Skill upload contains invalid base64')
  if (bytes.length > limit) refuse('limit', 'Skill upload exceeds the byte limit')
  return bytes
}

function unpack(upload: SkillUpload, limits: SkillImportLimits): Map<string, Uint8Array> {
  if (upload.files.length === 0 || upload.files.length > limits.files) refuse('limit', 'Skill upload exceeds the file limit or is empty')
  let files: Map<string, Uint8Array>
  if (upload.kind === 'zip') {
    const archive = upload.files[0]
    if (upload.files.length !== 1 || archive === undefined) refuse('invalid', 'Select one ZIP archive')
    let total = 0
    const seen = new Set<string>()
    try {
      files = new Map(Object.entries(unzipSync(decode(archive.data, limits.bytes), { filter: (entry) => {
        const path = entry.name.endsWith('/') ? entry.name.slice(0, -1) : entry.name
        validPath(path)
        if (entry.name.endsWith('/')) return false
        if (seen.has(path.toLowerCase())) refuse('invalid', `Duplicate archive path: ${path}`)
        seen.add(path.toLowerCase())
        total += entry.originalSize
        if (seen.size > limits.files || total > limits.bytes) refuse('limit', 'Expanded skill exceeds import limits')
        return true
      } })))
    } catch (error) {
      if (error instanceof RemoteError) throw error
      refuse('invalid', 'Cannot read the ZIP archive')
    }
  } else {
    if (upload.kind === 'markdown' && upload.files.length !== 1) refuse('invalid', 'Select one Markdown file')
    files = new Map()
    let total = 0
    for (const file of upload.files) {
      const path = upload.kind === 'markdown' ? 'SKILL.md' : file.path
      validPath(path)
      if ([...files.keys()].some(key => key.toLowerCase() === path.toLowerCase())) refuse('invalid', `Duplicate resource path: ${path}`)
      const bytes = decode(file.data, limits.bytes - total)
      total += bytes.length
      files.set(path, bytes)
    }
  }
  for (const path of files.keys()) {
    if (path.startsWith('__MACOSX/') || path.endsWith('/.DS_Store') || path === '.DS_Store') files.delete(path)
  }
  if (!files.has('SKILL.md')) {
    const prefix = [...files.keys()][0]?.split('/')[0]
    if (prefix === undefined || !files.has(`${prefix}/SKILL.md`) || [...files.keys()].some(path => !path.startsWith(`${prefix}/`))) {
      refuse('invalid', 'Select one skill with SKILL.md at its root')
    }
    files = new Map([...files].map(([path, bytes]) => [path.slice(prefix.length + 1), bytes]))
  }
  if ([...files.keys()].some(path => path !== 'SKILL.md' && path.endsWith('/SKILL.md'))) refuse('invalid', 'Import one skill at a time')
  if ([...files.values()].reduce((sum, bytes) => sum + bytes.length, 0) > limits.bytes) refuse('limit', 'Expanded skill exceeds the byte limit')
  return files
}

/**
 * Validate a complete import before publishing its directory; existing names are never replaced.
 * @param home - current Harness home.
 * @param upload - browser-selected Markdown, ZIP, or directory bytes.
 * @param limits - maximum encoded/expanded bytes and files.
 * @param signal - service disposal cancels before publication.
 * @returns the installed skill metadata.
 */
export async function importManagedSkill(
  home: string, upload: SkillUpload, limits: SkillImportLimits, signal: AbortSignal,
): Promise<ManagedSkill> {
  const files = unpack(upload, limits)
  let parsed
  try { parsed = parseSkillMarkdown(new TextDecoder('utf-8', { fatal: true }).decode(files.get('SKILL.md'))) }
  catch (error) { refuse('invalid', (error as Error).message) }
  const root = await roots(home)
  for (const dir of [root.active, root.disabled]) {
    if (await info(join(dir, parsed.name)) !== undefined || await info(join(dir, `${parsed.name}.md`)) !== undefined) {
      refuse('conflict', `Skill already installed: ${parsed.name}`)
    }
  }
  const staging = await mkdtemp(join(root.staging, 'import-'))
  try {
    for (const [path, bytes] of files) {
      signal.throwIfAborted()
      const dest = join(staging, ...path.split('/'))
      await mkdir(dirname(dest), { recursive: true, mode: 0o700 })
      await writeFile(dest, bytes, { flag: 'wx', mode: path.startsWith('scripts/') ? 0o700 : 0o600 })
    }
    signal.throwIfAborted()
    await rename(staging, join(root.active, parsed.name))
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  return localSkill(join(root.active, parsed.name), parsed.name, true)
}

/**
 * Move a skill between the scanned user root and its unscanned disabled container.
 * @param home - current Harness home.
 * @param name - user-owned skill name.
 * @param enabled - desired discovery state.
 */
export async function setManagedSkillEnabled(home: string, name: string, enabled: boolean): Promise<void> {
  const path = await target(home, name, !enabled)
  const root = await roots(home)
  const parent = enabled ? root.active : root.disabled
  if (await info(join(parent, name)) !== undefined || await info(join(parent, `${name}.md`)) !== undefined) refuse('conflict', `Skill already exists: ${name}`)
  const filename = (await lstat(path)).isDirectory() ? name : `${name}.md`
  await rename(path, join(parent, filename))
}

/**
 * Remove only a validated user-home entry and its resources.
 * @param home - current Harness home.
 * @param name - user-owned skill name.
 * @param enabled - current location in the active or disabled user root.
 */
export async function removeManagedSkill(home: string, name: string, enabled: boolean): Promise<void> {
  const path = await target(home, name, enabled)
  if ((await lstat(path)).isDirectory()) await rm(path, { recursive: true })
  else await unlink(path)
}
