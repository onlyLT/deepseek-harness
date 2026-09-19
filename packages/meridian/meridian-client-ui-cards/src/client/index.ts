/**
 * dsh-meridian Cards, browser half: the **Cards** entry of the sidebar and
 * the page it opens in the main column, where a card's form is filled in,
 * uploads are attached, a run is started through the `meridianCards`
 * Remote, and the run history is followed.
 */

import meridianCardsRemote from '@deepseek-ai/dsh-meridian-cards/remote'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { mountMeridianCardsUi } from './mount.ts'

export { inject } from './mount.ts'
export type { CardsPageProps } from './CardsPage.tsx'
export type { CardsFace, CardsState, FileDraft, FormFiles, FormValues } from './cards-store.ts'
export type { MeridianCardsKey } from './locales.ts'

/** Mount the generated Cards Remote contribution and its browser UI. */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  return await mountMeridianCardsUi(ctx, meridianCardsRemote)
}
