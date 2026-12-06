/** Source-safe Cards browser registration, controller, and Remote mount lifecycle. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { CardSummary, RunCardRequest, RunFileInput, RunRecord } from '@deepseek-ai/dsh-meridian-cards/client'
import type {} from '@deepseek-ai/dsh-meridian-cards/remote'
// Type-only: the ctx.remote Context merge, `$on`'s forwarded-event face with
// the `api-session/status` declaration, and the `connection/reset` Client event.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the root `main` keyed slot with its panel id brand (ui-layout)
// and the `sidebar.panellist` list (ui-sidebar).
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { CardsPage } from './CardsPage.tsx'
import { CardsPanelIcon } from './CardsPanelIcon.tsx'
import {
  createCardsStore, type CardsActions, type CardsFace, type FormFiles, type FormValues,
} from './cards-store.ts'
import { failureText } from './form.ts'
import { en, NS, zh, type MeridianCardsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** dsh-meridian Cards page copy. */
    meridianCards: MeridianCardsKey
  }
}

/** The id shared by the sidebar entry and the main panel it opens. */
export const PANEL_ID = 'meridian-cards' as MainPanelId

/** Required browser services for slots, localized copy, the Remote, and navigation. */
export const inject = ['slots', 'locale', 'remote', 'uiWorkspace']

/** How long a burst of Session status changes waits before one run-history read. */
const RUNS_REFRESH_DEBOUNCE_MS = 300

/** A Remote answer as the generated client returns it. */
type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

/** Uploaded drafts flattened into the wire shape. */
function fileInputs(files: FormFiles): RunFileInput[] {
  return Object.entries(files).flatMap(([fieldKey, drafts]) => drafts.map(draft => ({ fieldKey, ...draft })))
}

/**
 * Drives the store through the `meridianCards` Remote. The store's write set
 * arrives with the page's inject factory; until the page first binds, there
 * is nothing to refresh.
 */
class CardsController {
  private actions: CardsActions | undefined
  private loadedOnce = false
  private listGeneration = 0
  private selectGeneration = 0
  private runsGeneration = 0
  private disposed = false
  private refreshTimer: ReturnType<typeof setTimeout> | undefined

  /** @param ctx - the plugin context, whose `remote.meridianCards` namespace answers and whose `uiWorkspace` navigates. */
  constructor(private readonly ctx: ClientContext) {}

  /** Stop writing and drop every late settlement. */
  dispose(): void {
    this.disposed = true
    if (this.refreshTimer !== undefined) clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
  }

  /**
   * Build the face the page's registration injects.
   * @param actions - the declared store's baked write set.
   * @returns the page's callbacks.
   */
  face(actions: CardsActions): CardsFace {
    this.actions = actions
    return {
      ensure: () => { if (!this.loadedOnce) void this.load() },
      refresh: () => { void this.load() },
      select: (cardId) => { void this.select(cardId) },
      submit: (cardId, values, files) => { void this.submit(cardId, values, files) },
      refreshRuns: () => { void this.refreshRuns() },
      openRun: (sessionId) => { this.ctx.uiWorkspace.openSession(sessionId) },
    }
  }

  /** Read the run history once a burst of Host status changes settles. */
  scheduleRunsRefresh(): void {
    if (this.disposed || this.actions === undefined) return
    if (this.refreshTimer !== undefined) clearTimeout(this.refreshTimer)
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      void this.refreshRuns()
    }, RUNS_REFRESH_DEBOUNCE_MS)
  }

  private get writes(): CardsActions | undefined {
    return this.disposed ? undefined : this.actions
  }

  /** Read the card list and, with it, the run history. */
  private async load(): Promise<void> {
    const actions = this.writes
    if (actions === undefined) return
    this.loadedOnce = true
    const generation = ++this.listGeneration
    actions.loading()
    const runs = this.refreshRuns()
    const answer: Answer<readonly CardSummary[]> = await this.ctx.remote.meridianCards.list()
    if (generation !== this.listGeneration || this.writes === undefined) return
    if (answer.ok) actions.loaded(answer.value)
    else actions.loadFailed(failureText(answer.error))
    await runs
  }

  private async select(cardId: string): Promise<void> {
    const actions = this.writes
    if (actions === undefined) return
    const generation = ++this.selectGeneration
    actions.select(cardId)
    const answer = await this.ctx.remote.meridianCards.get(cardId)
    if (generation !== this.selectGeneration || this.writes === undefined) return
    if (answer.ok) actions.cardLoaded(answer.value)
    else actions.cardLoadFailed(cardId, failureText(answer.error))
  }

  private async submit(cardId: string, values: FormValues, files: FormFiles): Promise<void> {
    const actions = this.writes
    if (actions === undefined) return
    actions.submitting()
    const request: RunCardRequest = { cardId, values, files: fileInputs(files) }
    const answer = await this.ctx.remote.meridianCards.run(request)
    if (this.writes === undefined) return
    if (!answer.ok) {
      actions.submitFailed(failureText(answer.error))
      return
    }
    actions.submitted()
    void this.refreshRuns()
    this.ctx.uiWorkspace.openSession(answer.value.sessionId)
  }

  private async refreshRuns(): Promise<void> {
    const actions = this.writes
    if (actions === undefined) return
    const generation = ++this.runsGeneration
    const answer: Answer<readonly RunRecord[]> = await this.ctx.remote.meridianCards.listRuns()
    if (generation !== this.runsGeneration || this.writes === undefined) return
    if (answer.ok) actions.runsLoaded(answer.value, Date.now())
    else actions.runsFailed(failureText(answer.error))
  }
}

function registerUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'client-ui-cards: dictionaries')
  const t = ctx.locale.bind(NS)
  const controller = new CardsController(ctx)
  ctx.effect(() => () => { controller.dispose() }, 'client-ui-cards: controller')
  // A run's status settles through its Session: any Session status change,
  // and a reconnect, re-reads the run history once the page has bound.
  ctx.effect(() => {
    const refresh = (): void => { controller.scheduleRunsRefresh() }
    const disposers = [
      ctx.remote.$on('api-session/status', refresh),
      ctx.on('connection/reset', refresh),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'client-ui-cards: host invalidations')

  // The page is a global panel selected by the sidebar entry; it belongs to
  // no Session. The store carries its viewing state; the face its callbacks.
  const store = createCardsStore()
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    store,
    inject: actions => controller.face(actions),
  }, CardsPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 5,
    label: () => t('panel'),
    locale: NS,
  }, CardsPanelIcon))
}

/**
 * Mount one generated `meridianCards` Remote contribution, then register the
 * sidebar entry and its page.
 * @param ctx - Client Context carrying navigation, locale, slot, and Remote services.
 * @param contribution - generated Cards descriptors selected by the browser entry.
 * @returns disposer for both the UI registrations and the Remote namespace.
 */
export async function mountMeridianCardsUi(
  ctx: ClientContext,
  contribution: TypertRemoteContribution,
): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['slots', 'locale', 'remote', 'remote.meridianCards', 'uiWorkspace'], registerUi)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await disposeRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await disposeRemote()
  }
}
