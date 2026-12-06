/** The bundled catalog and the parser for its shipped skill files. */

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

/**
 * Read the description and instructions from one bundled skill file.
 * @param raw - complete skill file text.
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
