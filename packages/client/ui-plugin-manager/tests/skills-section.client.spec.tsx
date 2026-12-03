// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import type { ManagedSkill } from '@deepseek-ai/dsh-plugin-manager/types'
import { SkillsSection } from '../src/client/SkillsSection.tsx'
import type { SkillsFace } from '../src/client/skills-controller.ts'
import { en, type PluginManagerLocaleKey } from '../src/client/locales.ts'

afterEach(cleanup)
type State = ReturnType<SkillsFace['hooks']['skills']['getSnapshot']>
const USER: ManagedSkill = { name: 'example', description: 'Example instructions.', source: 'user-dsh', managed: true, enabled: true, path: '/skills/example/SKILL.md' }
const READY: State = { status: 'ready', catalog: { skills: [USER], uploadBytes: 1024 * 1024, uploadFiles: 10 }, busy: false,
  failure: null, selected: null, content: null, confirm: null, uploaded: null }

function bench(initial: Partial<State> = {}) {
  const store = createSnapshotStore<State>({ ...READY, ...initial })
  const actions = {
    ensureSkills: vi.fn(), refreshSkills: vi.fn(), uploadSkill: vi.fn(), previewSkill: vi.fn(), closeSkill: vi.fn(),
    toggleSkill: vi.fn(), askRemoveSkill: vi.fn(), cancelRemoveSkill: vi.fn(), confirmRemoveSkill: vi.fn(),
  }
  const t = ((key: PluginManagerLocaleKey, params: Record<string, string> = {}) =>
    Object.entries(params).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), en[key])) as Parameters<typeof SkillsSection>[0]['t']
  render(<SkillsSection {...{ ...actions, useSkills: bindSnapshotSelector(store), t } as Parameters<typeof SkillsSection>[0]} />)
  return { actions, set: (patch: Partial<State>) => { act(() => { store.set({ ...store.getSnapshot(), ...patch }) }) } }
}

function selectedFile(name: string, content: string, relativePath = ''): File {
  const file = new File([content], name)
  Object.defineProperty(file, 'arrayBuffer', { configurable: true, value: async () => new TextEncoder().encode(content).buffer })
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath })
  return file
}

function openUpload() {
  fireEvent.click(screen.getByRole('button', { name: en.skillUpload }))
  return screen.getByRole('dialog', { name: en.skillUpload })
}

it('searches metadata, previews instructions, and routes controls only for user-owned entries', () => {
  const readonly: ManagedSkill = { name: 'bundled', source: 'bundled', managed: false, enabled: true, description: '' }
  const b = bench({ catalog: { ...READY.catalog!, skills: [USER, readonly, { ...USER, name: 'disabled', enabled: false, error: 'Invalid metadata' }] } })
  expect(b.actions.ensureSkills).toHaveBeenCalledOnce()
  expect(screen.getByText(en.skillReadOnlyTag)).toBeTruthy()
  expect(screen.getByText(en.skillDisabled)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'View skill example' }))
  expect(b.actions.previewSkill).toHaveBeenCalledWith(USER)
  fireEvent.click(screen.getByRole('switch', { name: 'Enable skill example' }))
  expect(b.actions.toggleSkill).toHaveBeenCalledWith(USER)
  fireEvent.click(screen.getByRole('button', { name: 'Uninstall skill example' }))
  expect(b.actions.askRemoveSkill).toHaveBeenCalledWith(USER)
  fireEvent.click(screen.getByRole('button', { name: en.skillRefresh }))
  expect(b.actions.refreshSkills).toHaveBeenCalledOnce()
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'instructions' } })
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.change(search, { target: { value: 'unmatched' } })
  expect(screen.getByText(en.skillNoMatches)).toBeTruthy()
  b.set({ catalog: { ...READY.catalog!, skills: [] } })
  fireEvent.change(search, { target: { value: '' } })
  expect(screen.getByText(en.skillEmpty)).toBeTruthy()
  b.set({ catalog: { ...READY.catalog!, skills: [{ ...USER, source: 'remote-provider', managed: false }] } })
  expect(screen.getByText(en.skillSourceOther)).toBeTruthy()
})

it('shows unavailable reads, errors, preview content, and confirmed removal', () => {
  const b = bench({ status: 'loading', catalog: null })
  expect(screen.getByRole('status').textContent).toBe(en.skillLoading)
  expect(screen.getByRole('button', { name: en.skillUpload })).toHaveProperty('disabled', true)
  b.set({ ...READY, selected: USER })
  const preview = screen.getByRole('dialog', { name: USER.name })
  expect(within(preview).getByText(USER.path!)).toBeTruthy()
  b.set({ content: 'Complete instructions.' })
  expect(within(preview).getByText('Complete instructions.')).toBeTruthy()
  fireEvent.click(within(preview).getByRole('button', { name: en.close }))
  expect(b.actions.closeSkill).toHaveBeenCalledOnce()
  b.set({ selected: null, content: null, confirm: USER, failure: { reason: 'unknown', diagnostic: 'Disconnected' } })
  const confirmation = screen.getByRole('dialog', { name: 'Uninstall skill “example”?' })
  expect(within(confirmation).getByRole('alert').textContent).toBe(en.skillOperationError)
  fireEvent.click(within(confirmation).getByRole('button', { name: en.skillRemove }))
  expect(b.actions.confirmRemoveSkill).toHaveBeenCalledOnce()
  fireEvent.click(within(confirmation).getByRole('button', { name: en.cancel }))
  expect(b.actions.cancelRemoveSkill).toHaveBeenCalledOnce()
})

it.each(['markdown', 'zip', 'directory'] as const)('reads a selected %s into a JSON upload and closes on successful import', async (kind) => {
  const b = bench()
  const dialog = openUpload()
  const folder = kind === 'directory'
  const file = selectedFile(kind === 'zip' ? 'example.zip' : 'SKILL.md', '中文', folder ? 'example/SKILL.md' : '')
  const input = dialog.querySelector<HTMLInputElement>(folder ? 'input[webkitdirectory]' : 'input[accept]')!
  fireEvent.change(input, { target: { files: [file] } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.skillImport }))
  await vi.waitFor(() => { expect(b.actions.uploadSkill).toHaveBeenCalledWith({ kind, files: [{ path: folder ? 'example/SKILL.md' : file.name, data: Buffer.from('中文').toString('base64') }] }) })
  b.set({ uploaded: 'example' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('Imported skill: example')
})

it('enforces selection limits, supports both picker buttons, and clears selections when closed', () => {
  const b = bench({ catalog: { skills: [], uploadBytes: 1, uploadFiles: 1 } })
  const dialog = openUpload()
  const input = dialog.querySelector<HTMLInputElement>('input[accept]')!
  const folder = dialog.querySelector<HTMLInputElement>('input[webkitdirectory]')!
  const clickFile = vi.spyOn(input, 'click').mockImplementation(() => {})
  const clickFolder = vi.spyOn(folder, 'click').mockImplementation(() => {})
  fireEvent.click(within(dialog).getByRole('button', { name: en.skillChooseFile }))
  fireEvent.click(within(dialog).getByRole('button', { name: en.skillChooseFolder }))
  expect(clickFile).toHaveBeenCalledOnce()
  expect(clickFolder).toHaveBeenCalledOnce()
  fireEvent.change(input, { target: { files: [selectedFile('big.md', 'too big')] } })
  expect(within(dialog).getByRole('alert').textContent).toBe(en.skillLimit)
  fireEvent.change(folder, { target: { files: [selectedFile('a', ''), selectedFile('b', '')] } })
  expect(within(dialog).getByRole('alert').textContent).toBe(en.skillLimit)
  fireEvent.change(input, { target: { files: [] } })
  expect(within(dialog).getByRole('button', { name: en.skillImport })).toHaveProperty('disabled', true)
  fireEvent.click(within(dialog).getAllByRole('button', { name: en.close }).at(-1)!)
  expect(screen.queryByRole('dialog')).toBeNull()
  b.set({ failure: { reason: 'invalid', diagnostic: 'Bad metadata' } })
  expect(screen.getByRole('alert').textContent).toBe(en.skillInvalid)
})

it('reports unreadable files and holds the upload dialog while the Host is busy', async () => {
  const b = bench()
  const dialog = openUpload()
  const file = selectedFile('SKILL.md', 'body')
  Object.defineProperty(file, 'arrayBuffer', { configurable: true, value: async () => { throw new Error('Gone') } })
  fireEvent.change(dialog.querySelector('input[accept]')!, { target: { files: [file] } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.skillImport }))
  await vi.waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe(en.skillFileReadError) })
  expect(b.actions.uploadSkill).not.toHaveBeenCalled()
  b.set({ busy: true, failure: { reason: 'conflict', diagnostic: 'Already installed' } })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(within(dialog).getByText('Already installed')).toBeTruthy()
  b.set({ busy: false })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})
