/** Resolve the directories that supply cards and hold their runs. */

import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { defaultAssetRoot } from '@deepseek-ai/dsh-meridian-skills/assets'
import type { Config } from './index.ts'

/**
 * Resolve card roots in built-in, user, then extra order.
 * @param config - deployment paths.
 * @returns absolute roots in precedence order.
 */
export function resolveCardRoots(config: Config): string[] {
  return [
    ...(config.includeBuiltinCards ?? true) ? [defaultAssetRoot()] : [],
    config.userCardsRoot ?? dshHomePath('meridian', 'cards'),
    ...config.cardRoots ?? [],
  ]
}

/**
 * Resolve the directory that holds run working directories.
 * @param config - deployment paths.
 * @returns the absolute runs root.
 */
export function resolveRunsRoot(config: Config): string {
  return config.runsRoot ?? dshHomePath('meridian', 'runs')
}
