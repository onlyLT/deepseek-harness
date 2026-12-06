// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountKnowledgeUi, inject, PANEL_ID } from '../src/client/mount.ts'
import { apply as hostApply } from '../src/index.ts'
import { catalog, detail } from './fixtures.client.ts'

usePinnedBrowserLanguages('zh-CN')
const contexts: Context[] = []
afterEach(async () => { await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })
const contribution: TypertRemoteContribution = { package: '@deepseek-ai/dsh-meridian-knowledge', descriptors: [] }

async function bench() {
  const ctx = new Context()
  contexts.push(ctx)
  class Remote extends Service {
    readonly unmount = vi.fn(async () => {})
    readonly $mount = vi.fn(async () => this.unmount)
    constructor(owner: Context) { super(owner, 'remote') }
  }
  const remote = new Remote(ctx)
  const api = {
    catalog: vi.fn(async () => ({ ok: true, value: catalog })),
    search: vi.fn(async () => ({ ok: true, value: { items: [], total: 0 } })),
    read: vi.fn(async () => ({ ok: true, value: detail })),
  }
  ctx.provide('remote.meridianKnowledge', api)
  ctx.provide('uiWorkspace', { openSession: vi.fn() } as never)
  ctx.provide('locale', new LocaleRuntime(ctx))
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  const declaration = slots.register({ name: 'root', children: {
    main: { kind: 'keyed', scope: 'root' }, 'sidebar.panellist': { kind: 'list', scope: 'root' },
  } } as never, () => null)
  return { ctx, slots, declaration, remote, api }
}

describe('knowledge plugin lifetime', () => {
  it('mounts its Remote before exposing a localized sidebar page and removes both on disposal', async () => {
    const b = await bench()
    expect(hostApply).not.toThrow()
    const fiber = b.ctx.plugin({ inject, apply: ctx => mountKnowledgeUi(ctx, contribution) })
    await fiber.await()
    expect(b.remote.$mount).toHaveBeenCalledWith(contribution)
    expect(b.slots.entries('main')[0]?.options).toMatchObject({ key: PANEL_ID })
    const sidebar = b.slots.entries('sidebar.panellist')[0]!
    expect(resolveSlotLabel(sidebar.options.label)).toBe('知识库')
    const { ensure, hooks } = b.slots.entries('main')[0]!.inject?.() ?? {}
    assert(typeof ensure === 'function')
    assert(typeof hooks === 'object' && hooks !== null && 'knowledge' in hooks)
    const { knowledge } = hooks
    assert(typeof knowledge === 'object' && knowledge !== null && 'getSnapshot' in knowledge)
    const { getSnapshot } = knowledge
    assert(typeof getSnapshot === 'function')
    expect(b.api.catalog).not.toHaveBeenCalled()
    Reflect.apply(ensure, undefined, [])
    await vi.waitFor(() => { expect(getSnapshot.call(knowledge)).toMatchObject({ status: 'ready' }) })
    await fiber.dispose()
    expect(b.slots.entries('main')).toHaveLength(0)
    expect(b.slots.entries('sidebar.panellist')).toHaveLength(0)
    expect(b.remote.unmount).toHaveBeenCalledOnce()
    b.ctx.emit('connection/reset')
    expect(b.api.catalog).toHaveBeenCalledOnce()
  })

  it('unmounts the generated Remote when page registration fails', async () => {
    const b = await bench()
    vi.spyOn(b.slots, 'inject').mockImplementationOnce(() => { throw new Error('registration failed') })
    await expect(mountKnowledgeUi(b.ctx, contribution)).rejects.toThrow('registration failed')
    expect(b.remote.unmount).toHaveBeenCalledOnce()
    expect(b.slots.entries('sidebar.panellist')).toHaveLength(0)
  })
})
