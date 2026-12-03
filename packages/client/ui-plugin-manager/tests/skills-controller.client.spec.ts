/** Skill-manager remote failures, mutation ownership, and stale preview settlement. */
import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { SkillsController } from '../src/client/skills-controller.ts'
import type { ManagedSkill } from '@deepseek-ai/dsh-plugin-manager/types'

const SKILL: ManagedSkill = { name: 'example', description: 'Example.', source: 'user-dsh', managed: true, enabled: true }
const CATALOG = { skills: [SKILL], uploadBytes: 1024, uploadFiles: 10 }
const ok = <T>(value: T) => ({ ok: true as const, value })
const failed = { ok: false as const, error: { message: 'Already installed', details: { reason: 'conflict' } } }
type Answer<T> = ReturnType<typeof ok<T>> | typeof failed
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { resolve, promise }
}
function bench() {
  const remote = {
    listSkills: vi.fn(async (): Promise<Answer<typeof CATALOG>> => ok(CATALOG)),
    uploadSkill: vi.fn(async (): Promise<Answer<ManagedSkill>> => ok(SKILL)),
    readSkill: vi.fn(async (): Promise<Answer<string>> => ok('Instructions.')),
    setSkillEnabled: vi.fn(async () => ok(undefined)), removeSkill: vi.fn(async () => ok(undefined)),
  }
  const controller = new SkillsController({ remote: { pluginManager: remote } } as unknown as Context)
  const face = controller.inject()
  return { controller, face, remote, state: () => face.hooks.skills.getSnapshot() }
}

it('loads only when rendered, coalesces invalidations, and stops publication after disposal', async () => {
  const b = bench()
  b.controller.refreshIfLoaded()
  expect(b.remote.listSkills).not.toHaveBeenCalled()
  const gate = deferred<ReturnType<typeof ok<typeof CATALOG>>>()
  b.remote.listSkills.mockReturnValueOnce(gate.promise)
  b.face.ensureSkills()
  b.face.ensureSkills()
  await Promise.resolve()
  b.controller.refreshIfLoaded()
  gate.resolve(ok(CATALOG))
  await vi.waitFor(() => { expect(b.remote.listSkills).toHaveBeenCalledTimes(2) })
  expect(b.state().catalog).toEqual(CATALOG)
  b.face.ensureSkills()
  b.controller.dispose()
  const snapshot = b.state()
  b.face.refreshSkills()
  b.face.uploadSkill({ kind: 'directory', files: [] })
  expect(b.state()).toBe(snapshot)
  expect(b.remote.listSkills).toHaveBeenCalledTimes(2)
})

it('presents remote refusal answers and ignores failures from a preview already closed', async () => {
  const b = bench()
  b.remote.uploadSkill.mockResolvedValueOnce(failed)
  b.face.uploadSkill({ kind: 'directory', files: [] })
  await vi.waitFor(() => { expect(b.state().failure?.reason).toBe('conflict') })
  b.remote.readSkill.mockResolvedValueOnce(failed)
  b.face.previewSkill(SKILL)
  await vi.waitFor(() => { expect(b.state().failure?.diagnostic).toBe('Already installed') })
  b.remote.readSkill.mockRejectedValueOnce('Offline')
  b.face.previewSkill(SKILL)
  await vi.waitFor(() => { expect(b.state().failure?.diagnostic).toBe('Offline') })
  const stale = deferred<Answer<string>>()
  b.remote.readSkill.mockReturnValueOnce(stale.promise)
  b.face.previewSkill(SKILL)
  b.face.closeSkill()
  stale.resolve(failed)
  await Promise.resolve()
  expect(b.state().failure).toBeNull()
})

it('refreshes after an upload and refuses duplicate gestures while the Host owns it', async () => {
  const b = bench()
  const gate = deferred<ReturnType<typeof ok<ManagedSkill>>>()
  b.remote.uploadSkill.mockReturnValueOnce(gate.promise)
  const upload = { kind: 'markdown' as const, files: [{ path: 'SKILL.md', data: '' }] }
  b.face.uploadSkill(upload)
  b.face.uploadSkill(upload)
  expect(b.remote.uploadSkill).toHaveBeenCalledTimes(1)
  expect(b.state().busy).toBe(true)
  gate.resolve(ok(SKILL))
  await vi.waitFor(() => { expect(b.state().busy).toBe(false) })
  expect(b.state().uploaded).toBe('example')
  expect(b.remote.listSkills).toHaveBeenCalledOnce()
  b.face.toggleSkill(SKILL)
  await vi.waitFor(() => { expect(b.state().busy).toBe(false) })
  expect(b.remote.setSkillEnabled).toHaveBeenCalledWith('example', false)
})

it('keeps mutation errors localizable and releases the busy state', async () => {
  const b = bench()
  b.remote.uploadSkill.mockImplementationOnce(async () => {
    throw Object.assign(new Error(failed.error.message), { details: failed.error.details })
  })
  b.face.uploadSkill({ kind: 'directory', files: [] })
  await vi.waitFor(() => { expect(b.state().failure).toEqual({ reason: 'conflict', diagnostic: 'Already installed' }) })
  expect(b.state().busy).toBe(false)
})

it('reports list failures without an unhandled rejection and allows retry', async () => {
  const b = bench()
  b.remote.listSkills.mockImplementationOnce(async () => { throw new Error('Connection lost') })
  b.face.ensureSkills()
  await vi.waitFor(() => { expect(b.state().status).toBe('error') })
  expect(b.state().failure?.diagnostic).toBe('Connection lost')
  b.face.refreshSkills()
  await vi.waitFor(() => { expect(b.state().status).toBe('ready') })
})

it('drops stale and closed previews and reads other sources through registry lookup', async () => {
  const b = bench()
  const first = deferred<ReturnType<typeof ok<string>>>()
  b.remote.readSkill.mockReturnValueOnce(first.promise)
  b.face.previewSkill(SKILL)
  b.face.previewSkill({ ...SKILL, name: 'bundled', managed: false })
  await vi.waitFor(() => { expect(b.state().content).toBe('Instructions.') })
  first.resolve(ok('Stale instructions'))
  await Promise.resolve()
  expect(b.state().content).toBe('Instructions.')
  expect(b.remote.readSkill).toHaveBeenLastCalledWith('bundled', undefined)
  const closed = deferred<ReturnType<typeof ok<string>>>()
  b.remote.readSkill.mockReturnValueOnce(closed.promise)
  b.face.previewSkill(SKILL)
  b.face.closeSkill()
  closed.resolve(ok('Closed'))
  await Promise.resolve()
  expect(b.state().selected).toBeNull()
  expect(b.state().content).toBeNull()
})

it('confirms removal of user-owned skills and keeps a pending confirmation while busy', async () => {
  const b = bench()
  b.face.askRemoveSkill({ ...SKILL, managed: false })
  expect(b.state().confirm).toBeNull()
  b.face.confirmRemoveSkill()
  expect(b.remote.removeSkill).not.toHaveBeenCalled()
  b.face.askRemoveSkill(SKILL)
  b.face.cancelRemoveSkill()
  expect(b.state().confirm).toBeNull()
  const gate = deferred<ReturnType<typeof ok<undefined>>>()
  b.remote.removeSkill.mockReturnValueOnce(gate.promise)
  b.face.askRemoveSkill(SKILL)
  b.face.confirmRemoveSkill()
  b.face.cancelRemoveSkill()
  expect(b.state().confirm).toEqual(SKILL)
  gate.resolve(ok(undefined))
  await vi.waitFor(() => { expect(b.state().busy).toBe(false) })
  expect(b.state().confirm).toBeNull()
  expect(b.remote.removeSkill).toHaveBeenCalledWith('example', true)
})

it('does not publish a read after teardown', async () => {
  const b = bench()
  const gate = deferred<ReturnType<typeof ok<typeof CATALOG>>>()
  b.remote.listSkills.mockReturnValueOnce(gate.promise)
  b.face.ensureSkills()
  b.controller.dispose()
  const snapshot = b.state()
  gate.resolve(ok(CATALOG))
  await Promise.resolve()
  await Promise.resolve()
  expect(b.state()).toBe(snapshot)
})
