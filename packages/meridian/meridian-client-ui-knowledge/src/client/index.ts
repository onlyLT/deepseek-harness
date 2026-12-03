/** Shared knowledge page and its generated Host Remote contribution. */
import type { Context } from '@deepseek-ai/cordis'
import meridianKnowledgeRemote from '@deepseek-ai/dsh-meridian-knowledge/remote'
import { mountKnowledgeUi } from './mount.ts'

export { inject } from './mount.ts'
export type { KnowledgePageProps } from './KnowledgePage.tsx'

/**
 * Mount the knowledge Remote and its sidebar page.
 * @param ctx - Client context with Slots, locale, Remote and navigation services.
 * @returns disposer for the page and generated Remote namespace.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountKnowledgeUi(ctx, meridianKnowledgeRemote)
}
