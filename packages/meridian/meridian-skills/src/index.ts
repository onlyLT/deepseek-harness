/**
 * Bundled dsh-meridian government-affairs skills. Each asset folder carries a
 * Claude-Code-style `SKILL.md` (name + description frontmatter), an optional
 * `references/` corpus the instructions cite by relative path, and a
 * `card.json` the cards plugin reads; this provider ignores `card.json`.
 * @module @deepseek-ai/dsh-meridian-skills
 */

import { readFileSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { BUNDLED_SKILL_RANK, type SkillCandidate, type SkillProvider } from '@deepseek-ai/dsh-skill'
import { parse as parseYaml } from 'yaml'

/** The bundled skill folder names, which double as card ids. */
export const SKILL_NAMES = [
  'zero-budget-review',
  'egov-review',
  'drone-review',
  'fund-measure',
  'gongwen',
  'wechat-article',
  'web-article',
] as const

/** One bundled skill name. */
export type MeridianSkillName = typeof SKILL_NAMES[number]

/** Provider identity recorded on every candidate. */
export const PROVIDER_NAME = 'dsh-meridian'

/** Skill resource location. */
export interface Config {
  /** Absolute assets directory containing one folder per skill; defaults to packaged assets. */
  assetRoot?: string
}

/** Validated resource configuration. */
export const Config: z<Config> = z.object({ assetRoot: z.string().min(1) })

/** Cordis plugin identity. */
export const name = 'meridian-skills'
/** Registry used by the bundled provider. */
export const inject = ['skills']

/**
 * The packaged assets directory.
 * @returns the absolute path of the assets folder shipped with this package.
 */
export function defaultAssetRoot(): string {
  return fileURLToPath(new URL('../assets/', import.meta.url))
}

/**
 * Split one SKILL.md into its frontmatter description and instruction body.
 * @param raw - file text.
 * @param path - file path for diagnostics.
 * @returns the description and the body after the frontmatter.
 */
export function parseSkill(raw: string, path: string): { description: string; content: string } {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (frontmatter?.[1] === undefined) throw new Error(`meridian-skills: ${path} has no YAML frontmatter`)
  const metadata: unknown = parseYaml(frontmatter[1])
  const description = typeof metadata === 'object' && metadata !== null && 'description' in metadata
    ? metadata.description : undefined
  if (typeof description !== 'string' || description.length === 0) {
    throw new Error(`meridian-skills: ${path} has no description`)
  }
  return { description, content: raw.slice(frontmatter[0].length).trim() }
}

/**
 * Register the bundled skills as one provider.
 * @param ctx - Context carrying the skill registry.
 * @param config - Optional external assets directory.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const assetRoot = config.assetRoot ?? defaultAssetRoot()
  if (!isAbsolute(assetRoot)) throw new Error('meridian-skills: assetRoot must be an absolute directory')
  const candidates: SkillCandidate[] = SKILL_NAMES.map((skillName) => {
    const directory = join(assetRoot, skillName)
    const path = join(directory, 'SKILL.md')
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`meridian-skills: assets must contain ${skillName}/SKILL.md`)
    }
    const { description } = parseSkill(readFileSync(path, 'utf8'), path)
    return {
      name: skillName, description,
      invocation: { modelInvocable: true, userInvocable: true },
      provider: PROVIDER_NAME, source: 'bundled', rank: BUNDLED_SKILL_RANK,
      resourceBase: { kind: 'directory', path: directory }, locator: path,
    }
  })
  const provider: SkillProvider = {
    name: PROVIDER_NAME,
    list: () => Promise.resolve(candidates),
    async get(candidate, options) {
      const { rank: _rank, locator, ...summary } = candidate
      const raw = await readFile(locator as string, { encoding: 'utf8', signal: options.signal })
      return { ...summary, content: parseSkill(raw, locator as string).content }
    },
  }
  ctx.skills.registerProvider(() => provider)
}
