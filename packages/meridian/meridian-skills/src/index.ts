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
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { BUNDLED_SKILL_RANK, type SkillCandidate, type SkillProvider } from '@deepseek-ai/dsh-skill'
import { defaultAssetRoot } from './assets.ts'
import { parseSkill, SKILL_NAMES } from './bundled.ts'

/** One bundled skill name. */
export type MeridianSkillName = typeof SKILL_NAMES[number]

/** Provider identity recorded on every candidate. */
const PROVIDER_NAME = 'dsh-meridian'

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
