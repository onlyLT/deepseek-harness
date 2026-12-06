/** Source-safe registration and teardown of the knowledge Remote, sidebar entry and page. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { KnowledgeController } from './controller.ts'
import { KnowledgePage } from './KnowledgePage.tsx'
import { KnowledgePanelIcon } from './KnowledgePanelIcon.tsx'
import { en, NS, zh, type KnowledgeLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Fiscal knowledge page copy. */
    meridianKnowledge: KnowledgeLocaleKey
  }
}

/** Shared identity of the sidebar action and main page. */
export const PANEL_ID = 'meridian-knowledge' as MainPanelId

/** Services needed before mounting the generated Remote. */
export const inject = ['slots', 'locale', 'remote', 'uiWorkspace']

function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'knowledge: dictionaries')
  const t = ctx.locale.bind(NS)
  const controller = new KnowledgeController(ctx)
  ctx.effect(() => () => { controller.dispose() }, 'knowledge: pending reads')
  ctx.on('connection/reset', () => { controller.refreshIfLoaded() })
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: PANEL_ID, locale: NS, inject: () => controller.face(),
  }, KnowledgePage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: PANEL_ID, order: 6, locale: NS, label: () => t('panel'),
  }, KnowledgePanelIcon))
}

/**
 * Mount generated Remote methods before registering the page that uses them.
 * @param ctx - Client context carrying Remote, locale, navigation and Slots.
 * @param contribution - generated knowledge Remote descriptors.
 * @returns disposer for UI registrations followed by the Remote namespace.
 */
export async function mountKnowledgeUi(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['slots', 'locale', 'remote', 'remote.meridianKnowledge', 'uiWorkspace'], registerUi)
  try { await ui }
  catch (error) { await ui.dispose(); await disposeRemote(); throw error }
  return async () => { await ui.dispose(); await disposeRemote() }
}
