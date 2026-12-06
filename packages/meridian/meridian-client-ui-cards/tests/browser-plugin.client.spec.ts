// @vitest-environment jsdom
import { Context, Service } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardDef, CardSummary, RunRecord } from '@deepseek-ai/dsh-meridian-cards/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CardsPage } from '../src/client/CardsPage.tsx'
import { CardsPanelIcon } from '../src/client/CardsPanelIcon.tsx'
import { createCardsStore, type CardsActions, type CardsFace } from '../src/client/cards-store.ts'
import { failureText, missingRequired } from '../src/client/form.ts'
import { inject, mountMeridianCardsUi, PANEL_ID } from '../src/client/mount.ts'
import { apply as hostApply } from '../src/index.ts'

usePinnedBrowserLanguages('zh-CN')

const REMOTE: TypertRemoteContribution = { package: '@deepseek-ai/dsh-meridian-cards', descriptors: [] }

const summary: CardSummary = {
  id: 'gongwen', title: '公文写作', description: '写公文', icon: '📝', kind: 'form', fields: [], hasContract: true,
}

const card: CardDef = {
  id: 'gongwen',
  title: '公文写作',
  description: '写公文',
  icon: '📝',
  kind: 'form',
  fields: [
    { key: 'doc_type', label: '文种', type: 'select', required: true, options: ['通知', '请示'], default: '通知' },
    { key: 'subject', label: '主题', type: 'text', required: true },
    { key: 'points', label: '要点', type: 'textarea', required: false, default: '无' },
    { key: 'materials', label: '材料', type: 'files', required: true },
    { key: 'cover', label: '封面', type: 'file', required: false },
  ],
  promptTemplate: '{{doc_type}} {{subject}} {{points}} {{materials}}',
}

const run: RunRecord = {
  runId: 'r1', cardId: 'gongwen', cardTitle: '公文写作', sessionId: 'meridian-r1' as SessionId, cwd: '/runs/r1',
  status: 'running', attempts: 0, createdAt: '2026-09-18T00:00:00.000Z',
}

type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } }

interface BenchOptions {
  readonly failures?: Partial<Record<'list' | 'get' | 'run' | 'listRuns', boolean>>
  readonly registrationFailure?: boolean
  /** Hold every Remote answer until the test releases it. */
  readonly gated?: boolean
}

const contexts: Context[] = []
afterEach(async () => {
  vi.useRealTimers()
  await Promise.allSettled(contexts.splice(0).map(context => context.fiber.dispose()))
})

async function bench(options: BenchOptions = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  const calls: { method: string; args: unknown[] }[] = []
  const failure: Answer = { ok: false, error: { code: 'gateway/internal', message: 'offline' } }
  let release = (): void => {}
  const gate = options.gated === true ? new Promise<void>((resolve) => { release = resolve }) : Promise.resolve()
  const answer = (method: 'list' | 'get' | 'run' | 'listRuns', value: unknown) => async (...args: unknown[]): Promise<Answer> => {
    calls.push({ method, args })
    await gate
    return options.failures?.[method] === true ? failure : { ok: true, value }
  }
  const forwarded = new Map<string, (...args: unknown[]) => void>()
  class RemoteService extends Service {
    readonly disposeMount = vi.fn(() => Promise.resolve())
    readonly mount = vi.fn((_contribution: unknown) => Promise.resolve(this.disposeMount))
    constructor(serviceCtx: Context) {
      super(serviceCtx, 'remote')
    }

    $mount(contribution: unknown): Promise<() => Promise<void>> {
      return this.mount(contribution)
    }

    $on(event: string, listener: (...args: unknown[]) => void): () => void {
      forwarded.set(event, listener)
      return () => { forwarded.delete(event) }
    }
  }
  const remote = new RemoteService(ctx)
  ctx.provide('remote.meridianCards', {
    list: answer('list', [summary]),
    get: answer('get', card),
    run: answer('run', { runId: 'r2', sessionId: 'meridian-r2' }),
    listRuns: answer('listRuns', [run]),
  })
  const openSession = vi.fn()
  ctx.provide('uiWorkspace', { openSession } as never)
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({
    name: 'root',
    children: {
      'main': { kind: 'keyed', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
  if (options.registrationFailure === true) {
    vi.spyOn(slots, 'inject').mockImplementationOnce(() => { throw new Error('slot registration failed') })
    const activation = mountMeridianCardsUi(ctx, REMOTE).catch((error: unknown) => error)
    return { ctx, calls, remote, activation, openSession, forwarded, locale, slots, fiber: undefined, release }
  }
  const fiber = ctx.plugin({ inject: [...inject], apply: clientCtx => mountMeridianCardsUi(clientCtx, REMOTE) })
  await fiber.await()
  return { ctx, calls, remote, activation: undefined, openSession, forwarded, locale, slots, fiber, release }
}

/** The page's store instance and the face the plugin injects for it. */
function bind(b: Awaited<ReturnType<typeof bench>>) {
  const entry = b.slots.entries('main').find(candidate => candidate.component === CardsPage)
  if (entry === undefined) throw new Error('main panel not registered')
  const store = (entry.store as ReturnType<typeof createCardsStore>).create()
  const face = (entry.inject as unknown as (actions: CardsActions) => CardsFace)(store.actions)
  return { entry, store, face }
}

async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
}

describe('meridian cards browser plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('registers the sidebar entry and the page with localized copy, and mounts the Remote once', async () => {
    const b = await bench()
    expect(inject).toEqual(['slots', 'locale', 'remote', 'uiWorkspace'])
    expect(b.remote.mount).toHaveBeenCalledWith(REMOTE)
    const side = b.slots.entries('sidebar.panellist').find(candidate => candidate.component === CardsPanelIcon)
    expect(side?.options).toMatchObject({ id: PANEL_ID, order: 5 })
    expect(resolveSlotLabel(side?.options.label)).toBe('卡片')
    b.locale.setLocale('en')
    expect(resolveSlotLabel(b.slots.entries('sidebar.panellist').find(c => c.component === CardsPanelIcon)?.options.label)).toBe('Cards')
    const { entry } = bind(b)
    expect(entry.options).toMatchObject({ key: PANEL_ID })
    await b.fiber?.dispose()
    expect(b.slots.entries('main').find(candidate => candidate.component === CardsPage)).toBeUndefined()
    expect(b.remote.disposeMount).toHaveBeenCalledOnce()
  })

  it('unmounts the Remote contribution when later registration fails', async () => {
    const b = await bench({ registrationFailure: true })
    await expect(b.activation).resolves.toMatchObject({ message: 'slot registration failed' })
    expect(b.remote.disposeMount).toHaveBeenCalledOnce()
  })

  it('loads cards and runs once, selects a card, submits, and opens the new Session', async () => {
    const b = await bench()
    const { store, face } = bind(b)
    face.ensure()
    face.ensure()
    await settle()
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', cards: [summary], runs: [run], loadError: null })
    expect(b.calls.map(call => call.method)).toEqual(['listRuns', 'list'])

    face.select('gongwen')
    expect(store.getSnapshot().selectedCardId).toBe('gongwen')
    await settle()
    expect(store.getSnapshot().selectedCard).toEqual(card)
    expect(store.getSnapshot().values).toEqual({ doc_type: '通知', subject: '', points: '无' })

    store.actions.setValue('subject', '年度总结')
    store.actions.setFiles('materials', [{ name: 'a.docx', data: 'QQ==' }])
    face.submit('gongwen', store.getSnapshot().values, store.getSnapshot().files)
    expect(store.getSnapshot().submitting).toBe(true)
    await settle()
    expect(b.calls.at(-2)).toEqual({
      method: 'run',
      args: [{
        cardId: 'gongwen',
        values: { doc_type: '通知', subject: '年度总结', points: '无' },
        files: [{ fieldKey: 'materials', name: 'a.docx', data: 'QQ==' }],
      }],
    })
    expect(b.openSession).toHaveBeenCalledWith('meridian-r2')
    expect(store.getSnapshot()).toMatchObject({ submitting: false, selectedCardId: null, selectedCard: undefined })

    face.refresh()
    face.refreshRuns()
    face.openRun('meridian-r1' as SessionId)
    await settle()
    expect(b.openSession).toHaveBeenLastCalledWith('meridian-r1')
  })

  it('surfaces Remote failures on the list, the card, the run, and the history', async () => {
    const b = await bench({ failures: { list: true, get: true, run: true, listRuns: true } })
    const { store, face } = bind(b)
    face.ensure()
    await settle()
    expect(store.getSnapshot()).toMatchObject({ status: 'error', loadError: 'offline (gateway/internal)', runsError: 'offline (gateway/internal)' })
    face.select('gongwen')
    await settle()
    expect(store.getSnapshot().cardError).toBe('offline (gateway/internal)')
    face.submit('gongwen', {}, {})
    await settle()
    expect(store.getSnapshot()).toMatchObject({ submitting: false, submitError: 'offline (gateway/internal)' })
    expect(b.openSession).not.toHaveBeenCalled()
  })

  it('re-reads the run history after a burst of Session status changes and on reconnect', async () => {
    vi.useFakeTimers()
    const b = await bench()
    const { face } = bind(b)
    b.forwarded.get('api-session/status')?.('s1', true)
    b.forwarded.get('api-session/status')?.('s1', false)
    ;(b.ctx.emit as unknown as (name: string) => void)('connection/reset')
    await vi.advanceTimersByTimeAsync(400)
    expect(b.calls.filter(call => call.method === 'listRuns')).toHaveLength(1)
    face.ensure()
    await vi.advanceTimersByTimeAsync(0)
    expect(b.calls.map(call => call.method)).toEqual(['listRuns', 'listRuns', 'list'])
  })

  it('ignores triggers before the page binds and after disposal', async () => {
    vi.useFakeTimers()
    const b = await bench({ gated: true })
    b.forwarded.get('api-session/status')?.('s1', true)
    await vi.advanceTimersByTimeAsync(400)
    expect(b.calls).toEqual([])
    const { store, face } = bind(b)
    face.ensure()
    face.select('gongwen')
    face.submit('gongwen', {}, {})
    b.forwarded.get('api-session/status')?.('s1', true)
    await b.fiber?.dispose()
    b.release()
    await vi.advanceTimersByTimeAsync(400)
    expect(store.getSnapshot()).toMatchObject({ status: 'loading', selectedCard: undefined, submitting: true, runs: [] })
    const before = b.calls.length
    face.refresh()
    face.select('gongwen')
    face.submit('gongwen', {}, {})
    face.refreshRuns()
    await vi.advanceTimersByTimeAsync(400)
    expect(b.calls).toHaveLength(before)
  })

  it('drops stale answers when a newer read superseded them', async () => {
    const b = await bench()
    const { store, face } = bind(b)
    face.select('gongwen')
    face.select('other')
    await settle()
    expect(store.getSnapshot()).toMatchObject({ selectedCardId: 'other', selectedCard: undefined })
    face.refresh()
    face.refresh()
    face.refreshRuns()
    face.refreshRuns()
    await settle()
    expect(store.getSnapshot().status).toBe('ready')
    expect(b.calls.filter(call => call.method === 'listRuns')).toHaveLength(4)
  })
})

describe('cards store', () => {
  it('folds every action into the view state', () => {
    const store = createCardsStore().create()
    const { actions } = store
    actions.loading()
    expect(store.getSnapshot().status).toBe('loading')
    actions.loaded([summary])
    actions.loading()
    expect(store.getSnapshot().status).toBe('ready')
    actions.loadFailed('x')
    expect(store.getSnapshot()).toMatchObject({ status: 'error', loadError: 'x', cards: [summary] })
    actions.select('gongwen')
    actions.cardLoaded({ ...card, id: 'other' })
    actions.cardLoadFailed('other', 'nope')
    expect(store.getSnapshot()).toMatchObject({ selectedCard: undefined, cardError: null })
    actions.cardLoadFailed('gongwen', 'bad')
    expect(store.getSnapshot().cardError).toBe('bad')
    actions.cardLoaded({ ...card, fields: [{ key: 'pick', label: 'p', type: 'select', required: true }] })
    expect(store.getSnapshot().values).toEqual({ pick: '' })
    actions.setValue('pick', ['a', 'b'])
    actions.submitting()
    actions.submitFailed('no')
    expect(store.getSnapshot()).toMatchObject({ submitting: false, submitError: 'no', values: { pick: ['a', 'b'] } })
    actions.back()
    expect(store.getSnapshot()).toMatchObject({ selectedCardId: null, values: {}, files: {} })
    actions.submitted()
    actions.runsLoaded([run], 5)
    actions.runsFailed('r')
    expect(store.getSnapshot()).toMatchObject({ runs: [run], runsAt: 5, runsError: 'r' })
  })
})

describe('form helpers', () => {
  it('lists empty required fields in card order', () => {
    expect(missingRequired(card, {}, {}).map(field => field.key)).toEqual(['doc_type', 'subject', 'materials'])
    expect(missingRequired(card, { doc_type: '通知', subject: '  ' }, { materials: [{ name: 'a', data: '' }] }).map(field => field.key))
      .toEqual(['subject'])
    expect(missingRequired(card, { doc_type: ['x'], subject: 'y' }, { materials: [] }).map(field => field.key)).toEqual(['materials'])
    expect(missingRequired(card, { doc_type: [], subject: 'y' }, { materials: [{ name: 'a', data: '' }] }).map(field => field.key))
      .toEqual(['doc_type'])
  })

  it('renders a Remote failure with its code', () => {
    expect(failureText({ code: 'gateway/bad-request', message: '未知卡片：x' })).toBe('未知卡片：x (gateway/bad-request)')
  })
})
