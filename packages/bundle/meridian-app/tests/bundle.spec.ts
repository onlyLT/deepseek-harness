/** The meridian bundle must carry one parseable layer naming every meridian plugin. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEntryYaml, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'

describe('dsh-meridian bundle', () => {
  it('declares a public parseable layer inserting the Meridian plugins', () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      private?: boolean
      publishConfig?: { access?: string }
      dependencies?: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.private).toBeUndefined()
    expect(manifest.publishConfig?.access).toBe('public')
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dependencies).toEqual({
      '@deepseek-ai/dsh-meridian-cards': 'workspace:*',
      '@deepseek-ai/dsh-meridian-client-ui-cards': 'workspace:*',
      '@deepseek-ai/dsh-meridian-client-ui-knowledge': 'workspace:*',
      '@deepseek-ai/dsh-meridian-knowledge': 'workspace:*',
      '@deepseek-ai/dsh-meridian-output-contract': 'workspace:*',
      '@deepseek-ai/dsh-meridian-skills': 'workspace:*',
    })

    const parsed = parseEntryYaml(readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8'))
    expect(Array.isArray(parsed)).toBe(true)
    expect((parsed as PatchOptions[]).flatMap(patch => patch.insert ?? [])).toEqual([
      { id: 'meridian-skills', name: '@deepseek-ai/dsh-meridian-skills' },
      { id: 'meridian-cards', name: '@deepseek-ai/dsh-meridian-cards' },
      { id: 'meridian-output-contract', name: '@deepseek-ai/dsh-meridian-output-contract' },
      { id: 'ui-meridian-cards', name: '@deepseek-ai/dsh-meridian-client-ui-cards' },
      { id: 'meridian-knowledge', name: '@deepseek-ai/dsh-meridian-knowledge' },
      { id: 'meridian-knowledge-tools', name: '@deepseek-ai/dsh-meridian-knowledge/tools' },
      { id: 'meridian-knowledge-download', name: '@deepseek-ai/dsh-meridian-knowledge/download' },
      { id: 'ui-meridian-knowledge', name: '@deepseek-ai/dsh-meridian-client-ui-knowledge' },
    ])
  })
})
