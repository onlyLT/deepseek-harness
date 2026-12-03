/** Deployment-only source roots and resource limits for the shared library. */
import { isAbsolute } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { Config } from './index.ts'

/**
 * Resolve the private writable directory without changing source locations.
 * @param config - validated deployment fields.
 * @returns absolute server-owned directory.
 */
export function knowledgeDataDirectory(config: Config): string {
  const path = config.dataDir ?? dshHomePath('knowledge')
  if (!isAbsolute(path)) throw new Error('meridian-knowledge: dataDir must be an absolute path')
  const ids = new Set<string>()
  for (const root of config.roots) {
    if (!isAbsolute(root.path)) throw new Error(`meridian-knowledge: source root ${root.id} must be absolute`)
    if (ids.has(root.id)) throw new Error(`meridian-knowledge: duplicate collection id ${root.id}`)
    ids.add(root.id)
  }
  return path
}
