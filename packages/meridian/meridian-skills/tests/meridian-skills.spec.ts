import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as MeridianSkills from '@deepseek-ai/dsh-meridian-skills'
import { defaultAssetRoot } from '@deepseek-ai/dsh-meridian-skills/assets'
import { describe, expect, it } from 'vitest'
import { parseSkill, SKILL_NAMES } from '../src/bundled.ts'

const assets = fileURLToPath(new URL('../assets/', import.meta.url))
const names = [
  'zero-budget-review', 'egov-review', 'drone-review', 'fund-measure', 'gongwen', 'wechat-article', 'web-article',
]

describe('bundled meridian skills', () => {
  it('exposes the packaged assets directory', () => {
    expect(defaultAssetRoot()).toBe(assets)
    expect([...SKILL_NAMES]).toEqual(names)
  })

  it('loads each packaged body and removes all candidates on disposal', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(SkillRegistry)
      const fiber = await ctx.plugin(MeridianSkills)
      const catalog = await ctx.skills.list()
      expect(catalog.map(skill => skill.name)).toEqual([...names].sort())
      for (const skill of catalog) {
        expect(skill.description.length).toBeGreaterThan(0)
        expect(skill).toMatchObject({
          source: 'bundled', provider: 'dsh-meridian', invocation: { modelInvocable: true, userInvocable: true },
        })
        const loaded = await ctx.skills.get(skill.name)
        expect(loaded?.resourceBase).toEqual({ kind: 'directory', path: join(assets, skill.name) })
        const raw = await readFile(join(assets, skill.name, 'SKILL.md'), 'utf8')
        expect(loaded?.content).toBe(parseSkill(raw, 'x').content)
        expect(loaded?.content.length).toBeGreaterThan(0)
      }
      await fiber.dispose()
      expect(await ctx.skills.list()).toEqual([])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reads relocated assets and honours CRLF frontmatter', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-meridian-skills-'))
    const ctx = new Context()
    try {
      await cp(assets, root, { recursive: true })
      const body = '# 公文写作\n\ndescription: instruction text'
      await writeFile(join(root, 'gongwen', 'SKILL.md'), `---\r\nname: gongwen\r\ndescription: 写公文\r\n---\r\n\r\n${body}\r\n`)
      await ctx.plugin(SkillRegistry)
      await ctx.plugin(MeridianSkills, { assetRoot: root })
      const skill = await ctx.skills.get('gongwen')
      expect(skill?.description).toBe('写公文')
      expect(skill?.content).toBe(body)
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects relative roots, missing folders, and skills without a description', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-meridian-invalid-'))
    const ctx = new Context()
    try {
      await ctx.plugin(SkillRegistry)
      expect(() => { MeridianSkills.apply(ctx, { assetRoot: 'assets' }) }).toThrow('absolute directory')
      await cp(assets, root, { recursive: true })
      await rm(join(root, 'gongwen'), { recursive: true })
      expect(() => { MeridianSkills.apply(ctx, { assetRoot: root }) }).toThrow('gongwen/SKILL.md')
      await cp(join(assets, 'gongwen'), join(root, 'gongwen'), { recursive: true })
      await writeFile(join(root, 'gongwen', 'SKILL.md'), '# Missing frontmatter\ndescription: body text\n')
      expect(() => { MeridianSkills.apply(ctx, { assetRoot: root }) }).toThrow('has no YAML frontmatter')
      for (const header of ['', 'null', 'scalar', 'name: gongwen', 'description: 3', 'description: ""']) {
        await writeFile(join(root, 'gongwen', 'SKILL.md'), `---\n${header}\n---\n# Instructions\n`)
        expect(() => { MeridianSkills.apply(ctx, { assetRoot: root }) }).toThrow('has no description')
      }
      expect(await ctx.skills.list()).toEqual([])
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
})
