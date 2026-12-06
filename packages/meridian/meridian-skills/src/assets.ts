/** Packaged assets shared by the skill and card providers. */

import { fileURLToPath } from 'node:url'

/**
 * Locate the assets shipped with this package.
 * @returns the absolute directory containing the bundled skill and card files.
 */
export function defaultAssetRoot(): string {
  const manifest = import.meta.resolve('@deepseek-ai/dsh-meridian-skills/package.json')
  return fileURLToPath(new URL('assets/', manifest))
}
