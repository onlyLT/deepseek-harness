/**
 * The Cards page's view state: the card list, the selected card and its form
 * draft, the run in flight, and the run history. Every fact comes from the
 * Host through the `meridianCards` Remote; the apply-side controller writes
 * it here through the declared actions and the page reads it via `useStore`.
 */

import type { CardDef, CardSummary, RunRecord } from '@deepseek-ai/dsh-meridian-cards/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineStore, type ActionsDecl, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

/** One uploaded file of a `file`/`files` field, held as canonical base64 until submission. */
export interface FileDraft {
  readonly name: string
  readonly data: string
}

/** Form values keyed by field key; `files` fields may hold string arrays. */
export type FormValues = Record<string, string | string[]>

/** Uploaded files keyed by field key. */
export type FormFiles = Record<string, readonly FileDraft[]>

/** What the page renders. */
export interface CardsState {
  /** Card list read state; `error` keeps the last list. */
  status: 'idle' | 'loading' | 'ready' | 'error'
  cards: readonly CardSummary[]
  /** The list read's failure text, verbatim from the Remote. */
  loadError: string | null
  /** The card whose form is open, or null on the list. */
  selectedCardId: string | null
  /** The full definition once the Host answered `get`. */
  selectedCard: CardDef | undefined
  /** The `get` failure text, shown on the form view. */
  cardError: string | null
  values: FormValues
  files: FormFiles
  submitting: boolean
  submitError: string | null
  runs: readonly RunRecord[]
  /** Epoch ms of the last run-history read; the page dates rows against it. */
  runsAt: number
  /** The run-history read's failure text. */
  runsError: string | null
}

/** Field defaults as the initial form draft of one card. */
function defaultValues(card: CardDef): FormValues {
  const values: FormValues = {}
  for (const field of card.fields) {
    if (field.type === 'file' || field.type === 'files') continue
    values[field.key] = field.default ?? (field.type === 'select' ? field.options?.[0] ?? '' : '')
  }
  return values
}

/** Initial view state: nothing read yet. */
const init = (): CardsState => ({
  status: 'idle',
  cards: [],
  loadError: null,
  selectedCardId: null,
  selectedCard: undefined,
  cardError: null,
  values: {},
  files: {},
  submitting: false,
  submitError: null,
  runs: [],
  runsAt: 0,
  runsError: null,
})

/** The declared write set; every mutation of the view state lives here. */
const actions = {
  /** The list read started; the first read shows the loading state. */
  loading: (d: CardsState) => {
    if (d.status === 'idle') d.status = 'loading'
  },
  /** The list read answered. */
  loaded: (d: CardsState, cards: readonly CardSummary[]) => {
    d.status = 'ready'
    d.cards = cards
    d.loadError = null
  },
  /** The list read failed; an earlier list stays visible. */
  loadFailed: (d: CardsState, reason: string) => {
    d.status = 'error'
    d.loadError = reason
  },
  /** Open one card's form; the definition arrives with {@link cardLoaded}. */
  select: (d: CardsState, cardId: string) => {
    d.selectedCardId = cardId
    d.selectedCard = undefined
    d.cardError = null
    d.values = {}
    d.files = {}
    d.submitError = null
    d.submitting = false
  },
  /** The selected card's definition answered; the draft starts from its defaults. */
  cardLoaded: (d: CardsState, card: CardDef) => {
    if (d.selectedCardId !== card.id) return
    d.selectedCard = card
    d.cardError = null
    d.values = defaultValues(card)
    d.files = {}
  },
  /** The selected card's definition could not be read. */
  cardLoadFailed: (d: CardsState, cardId: string, reason: string) => {
    if (d.selectedCardId !== cardId) return
    d.cardError = reason
  },
  /** Leave the form for the list, dropping the draft. */
  back: (d: CardsState) => {
    d.selectedCardId = null
    d.selectedCard = undefined
    d.cardError = null
    d.values = {}
    d.files = {}
    d.submitError = null
    d.submitting = false
  },
  /** Edit one text-like field. */
  setValue: (d: CardsState, key: string, value: string | string[]) => {
    d.values[key] = value
  },
  /** Replace one file field's uploads. */
  setFiles: (d: CardsState, key: string, files: readonly FileDraft[]) => {
    d.files[key] = files
  },
  /** The run request is on the wire. */
  submitting: (d: CardsState) => {
    d.submitting = true
    d.submitError = null
  },
  /** The Host refused or the transport failed. */
  submitFailed: (d: CardsState, reason: string) => {
    d.submitting = false
    d.submitError = reason
  },
  /** The Host started the run; the page returns to the list. */
  submitted: (d: CardsState) => {
    d.submitting = false
    d.submitError = null
    d.selectedCardId = null
    d.selectedCard = undefined
    d.values = {}
    d.files = {}
  },
  /** The run-history read answered. */
  runsLoaded: (d: CardsState, runs: readonly RunRecord[], at: number) => {
    d.runs = runs
    d.runsAt = at
    d.runsError = null
  },
  /** The run-history read failed; the earlier rows stay. */
  runsFailed: (d: CardsState, reason: string) => {
    d.runsError = reason
  },
} satisfies ActionsDecl<CardsState>

/**
 * Build the Cards page store handle. Called once in `apply` and passed to the
 * `main` registration; tests call `.create()` directly.
 * @returns the store handle.
 */
export function createCardsStore(): EngineStoreHandle<CardsState, typeof actions> {
  return defineStore({ init, actions })
}

/** The store handle type, for the page's `PropsStore` share. */
export type CardsStoreHandle = ReturnType<typeof createCardsStore>

/** The baked write set the controller and the page share. */
export type CardsActions = ReturnType<CardsStoreHandle['create']>['actions']

/** Business callbacks the browser plugin injects beside the store. */
export interface CardsFace {
  /** Read the card list the first time the page renders. */
  ensure: () => void
  /** Read the card list again. */
  refresh: () => void
  /** Open one card and read its definition. */
  select: (cardId: string) => void
  /** Start a run of the open card with the draft the page holds. */
  submit: (cardId: string, values: FormValues, files: FormFiles) => void
  /** Read the run history again. */
  refreshRuns: () => void
  /** Show a run's conversation. */
  openRun: (sessionId: SessionId) => void
}
