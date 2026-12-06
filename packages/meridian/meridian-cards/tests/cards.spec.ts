import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defaultAssetRoot } from '@deepseek-ai/dsh-meridian-skills/assets'
import { SKILL_NAMES } from '@deepseek-ai/dsh-meridian-skills/src/bundled.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import { assemblePrompt, CONTRACT_POSTAMBLE, CONTRACT_PREAMBLE } from '../src/assemble.ts'
import { cardSummary, parseCardDef } from '../src/card-schema.ts'
import { RUN_STATUSES, runRecord } from '../src/domain.ts'
import * as cardsPlugin from '../src/index.ts'
import { resolveCardRoots, resolveRunsRoot } from '../src/paths.ts'
import { CardRegistry } from '../src/registry.ts'
import { applyFileValues, inputPathsOf, planInputFiles, prepareRunDirectory, sanitizeFileName } from '../src/run.ts'
import { MeridianRunStore } from '../src/run-store.ts'
import type { CardDef, RunRecord } from '../src/types.ts'

const directories: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(context => context.fiber.dispose()))
  await Promise.allSettled(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

async function tmp(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  directories.push(directory)
  return directory
}

const alpha: CardDef = {
  id: 'alpha',
  title: '阿尔法评审',
  description: '测试卡',
  icon: '🅰️',
  recommendedTier: '任意',
  kind: 'form',
  fields: [
    { key: 'name', label: '项目名称', type: 'text', required: true },
    { key: 'notes', label: '备注', type: 'textarea', required: false, placeholder: '选填' },
    { key: 'level', label: '级别', type: 'select', required: true, options: ['县级', '市级'], default: '县级' },
    { key: 'materials', label: '材料', type: 'files', required: false },
    { key: 'cover', label: '封面', type: 'file', required: false },
    { key: 'workdir', label: '目录', type: 'dir', required: false },
  ],
  promptTemplate: '/{{name}} 级别 {{level}}\n备注：{{notes}}\n材料：{{materials}}\n封面：{{cover}}',
  outputContract: { type: 'object', required: ['结论'], properties: { 结论: { type: 'string' } } },
  metricsMapping: { numeric: [{ key: '核减率', label: '核减率' }], category: [] },
}

async function writeCard(root: string, id: string, body: string): Promise<void> {
  await mkdir(join(root, id), { recursive: true })
  await writeFile(join(root, id, 'card.json'), body, 'utf8')
}

async function cardRoot(messy = false): Promise<string> {
  const root = await tmp('meridian-cards-root-')
  await writeCard(root, 'alpha', JSON.stringify(alpha))
  if (!messy) return root
  await writeCard(root, 'broken', '{ not json')
  await writeCard(root, 'chatty', JSON.stringify({ ...alpha, id: 'chatty', kind: 'chat' }))
  await mkdir(join(root, 'nocard'))
  await writeFile(join(root, 'stray.txt'), 'x')
  return root
}

describe('parseCardDef', () => {
  it('accepts a full card and drops absent optionals', () => {
    const parsed = parseCardDef(JSON.parse(JSON.stringify(alpha)))
    expect(parsed).toEqual(alpha)
    const minimal = parseCardDef({
      id: 'm', title: 't', description: '', icon: '', kind: 'form', fields: [{ key: 'k', label: 'l', type: 'text', required: false }],
      promptTemplate: 'p',
    })
    expect(minimal).toEqual({
      id: 'm', title: 't', description: '', icon: '', kind: 'form', fields: [{ key: 'k', label: 'l', type: 'text', required: false }],
      promptTemplate: 'p',
    })
    expect('recommendedTier' in minimal).toBe(false)
  })

  it('lists every violation with its path', () => {
    expect(() => parseCardDef({ ...alpha, id: 'Bad Id', fields: [{ key: '1x', label: 'l', type: 'select', required: true }] }))
      .toThrow(/card\.json 无效：id: .*; fields\.0\.key: .*; fields\.0\.options: select 字段必须提供非空 options/u)
    expect(() => parseCardDef(null)).toThrow('card.json 无效：')
  })

  it('projects a summary without the template', () => {
    const summary = cardSummary(alpha)
    expect(summary).toMatchObject({ id: 'alpha', hasContract: true })
    expect('promptTemplate' in summary).toBe(false)
    expect('outputContract' in summary).toBe(false)
    expect(cardSummary({ ...alpha, outputContract: undefined }).hasContract).toBe(false)
  })
})

describe('CardRegistry', () => {
  it('scans roots in order, skips invalid cards with a warning, and keeps the first id', async () => {
    const first = await cardRoot(true)
    const second = await tmp('meridian-cards-second-')
    await writeCard(second, 'alpha', JSON.stringify({ ...alpha, title: '影子' }))
    await writeCard(second, 'zeta', JSON.stringify({ ...alpha, id: 'zeta' }))
    const warn = vi.fn()
    const registry = new CardRegistry([first, join(first, 'missing'), second], { warn })
    expect(registry.list().map(card => [card.id, card.title])).toEqual([['alpha', '阿尔法评审'], ['zeta', '阿尔法评审']])
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls.map(call => String(call[0]))).toEqual([
      expect.stringContaining('broken'),
      expect.stringContaining('chatty'),
    ])
    expect(registry.get('zeta')?.id).toBe('zeta')
    expect(registry.get('nope')).toBeUndefined()
  })

  it('reads the bundled cards beside every bundled skill', () => {
    const registry = new CardRegistry([defaultAssetRoot()], { warn: vi.fn() })
    expect(registry.list().map(card => card.id).sort()).toEqual([...SKILL_NAMES].sort())
  })
})

describe('assemblePrompt', () => {
  it('interpolates, joins arrays, blanks empty optionals, and appends the contract tail', () => {
    const prompt = assemblePrompt(alpha, { name: '智慧园区', level: '市级', materials: ['inputs/a.pdf', 'inputs/b.pdf'] })
    expect(prompt.startsWith('/alpha\n/智慧园区 级别 市级\n备注：\n材料：inputs/a.pdf\ninputs/b.pdf\n封面：')).toBe(true)
    expect(prompt).toContain(`\n\n${CONTRACT_PREAMBLE}\n${JSON.stringify(alpha.outputContract, null, 2)}\n${CONTRACT_POSTAMBLE}`)
    expect(assemblePrompt({ ...alpha, outputContract: undefined, promptTemplate: '{{name}}' }, { name: 'x' })).toBe('/alpha\nx')
  })

  it('rejects unknown keys and empty required fields', () => {
    expect(() => assemblePrompt({ ...alpha, promptTemplate: '{{ghost}}' }, { name: 'x', level: 'y' }))
      .toThrow('模板中出现未知字段 {{ghost}}，card.fields 中没有对应定义')
    expect(() => assemblePrompt(alpha, { level: '县级' })).toThrow('必填字段缺失：项目名称（name）')
    expect(() => assemblePrompt(alpha, { name: '', level: '县级' })).toThrow('必填字段缺失：项目名称（name）')
    expect(() => assemblePrompt(alpha, { name: [], level: '县级' })).toThrow('必填字段缺失：项目名称（name）')
  })
})

describe('run directory', () => {
  it('sanitizes leaf names and numbers duplicates', () => {
    expect(sanitizeFileName('C:\\Users\\me\\报告.docx')).toBe('报告.docx')
    expect(sanitizeFileName('/tmp/a\u0000b\u007f.txt')).toBe('ab.txt')
    expect(sanitizeFileName('   ')).toBe('file')
    expect(sanitizeFileName('..')).toBe('file')
    expect(sanitizeFileName('')).toBe('file')
    const planned = planInputFiles([
      { fieldKey: 'materials', name: 'a.pdf', data: '' },
      { fieldKey: 'materials', name: 'a.pdf', data: '' },
      { fieldKey: 'materials', name: 'a.pdf', data: '' },
      { fieldKey: 'cover', name: 'README', data: '' },
      { fieldKey: 'cover', name: 'README', data: '' },
    ])
    expect(planned.map(entry => entry.relativePath)).toEqual([
      'inputs/a.pdf', 'inputs/a(1).pdf', 'inputs/a(2).pdf', 'inputs/README', 'inputs/README(1)',
    ])
    expect([...inputPathsOf(planned.map(entry => entry.file)).entries()]).toEqual([
      ['materials', ['inputs/a.pdf', 'inputs/a(1).pdf', 'inputs/a(2).pdf']],
      ['cover', ['inputs/README', 'inputs/README(1)']],
    ])
  })

  it('creates inputs/ and output/ and decodes uploads', async () => {
    const runsRoot = await tmp('meridian-runs-')
    const prepared = await prepareRunDirectory({
      runsRoot,
      runId: 'r1',
      files: [{ fieldKey: 'materials', name: 'a.txt', data: Buffer.from('你好').toString('base64') }],
    })
    expect(prepared.cwd).toBe(join(runsRoot, 'r1'))
    expect((await stat(join(prepared.cwd, 'output'))).isDirectory()).toBe(true)
    expect(await readFile(join(prepared.cwd, 'inputs', 'a.txt'), 'utf8')).toBe('你好')
    expect([...prepared.inputPaths.entries()]).toEqual([['materials', ['inputs/a.txt']]])
  })

  it('replaces file field values and refuses several uploads on a single-file field', () => {
    const paths = new Map<string, string[]>([
      ['materials', ['inputs/a.pdf', 'inputs/b.pdf']],
      ['cover', ['inputs/c.png']],
      ['name', ['inputs/ignored.txt']],
    ])
    expect(applyFileValues(alpha, { name: 'x', level: '县级' }, paths)).toEqual({
      name: 'x', level: '县级', materials: ['inputs/a.pdf', 'inputs/b.pdf'], cover: 'inputs/c.png',
    })
    expect(() => applyFileValues(alpha, {}, new Map([['cover', ['inputs/a', 'inputs/b']]]))).toThrow('字段 封面 只接受一个文件')
    expect(applyFileValues(alpha, { name: 'x' }, new Map())).toEqual({ name: 'x' })
  })
})

describe('config resolution', () => {
  it('defaults to the Harness home and honours overrides', () => {
    const previous = process.env['DSH_HOME']
    process.env['DSH_HOME'] = join(tmpdir(), 'meridian-home')
    try {
      expect(resolveCardRoots({})).toEqual([defaultAssetRoot(), join(tmpdir(), 'meridian-home', 'meridian', 'cards')])
      expect(resolveRunsRoot({})).toBe(join(tmpdir(), 'meridian-home', 'meridian', 'runs'))
      expect(resolveCardRoots({ includeBuiltinCards: false, userCardsRoot: '/u', cardRoots: ['/x', '/y'] }))
        .toEqual(['/u', '/x', '/y'])
      expect(resolveRunsRoot({ runsRoot: '/r' })).toBe('/r')
    } finally {
      if (previous === undefined) delete process.env['DSH_HOME']
      else process.env['DSH_HOME'] = previous
    }
  })
})

/** A Context with an in-memory storage domain. */
async function storageContext(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend())
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  return ctx
}

function record(runId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId,
    cardId: 'alpha',
    cardTitle: '阿尔法评审',
    sessionId: brandString<SessionId>(`meridian-${runId}`),
    cwd: `/runs/${runId}`,
    status: 'running',
    attempts: 0,
    createdAt: `2026-09-18T00:00:0${runId.length}.000Z`,
    ...overrides,
  }
}

describe('MeridianRunStore', () => {
  it('brands stored session ids when records are parsed at the durable boundary', () => {
    const parsed = runRecord.parse(JSON.parse(JSON.stringify(record('p'))))
    expect(parsed.sessionId).toBe('meridian-p')
    expect(RUN_STATUSES).toContain('incomplete-output')
  })

  it('stores, lists newest first, updates, and deletes records', async () => {
    const bare = new Context()
    contexts.push(bare)
    expect(() => new MeridianRunStore(bare).get('x')).toThrow('meridianRuns: store is not open')
    const ctx = await storageContext()
    await ctx.plugin(MeridianRunStore)
    const changed: RunRecord[] = []
    ctx.on('meridian/run-changed', (run) => { changed.push(run) })
    await ctx.meridianRuns.put(record('a'))
    await ctx.meridianRuns.put(record('bb', { contract: { type: 'object' } }))
    expect(ctx.meridianRuns.list().map(run => run.runId)).toEqual(['bb', 'a'])
    expect(ctx.meridianRuns.get('a')?.status).toBe('running')
    expect(ctx.meridianRuns.bySession(brandString<SessionId>('meridian-bb'))?.runId).toBe('bb')
    expect(ctx.meridianRuns.bySession(brandString<SessionId>('nope'))).toBeUndefined()
    const updated = await ctx.meridianRuns.update('a', { status: 'succeeded', endedAt: 'now', attempts: 1, error: 'e' })
    expect(updated).toMatchObject({ runId: 'a', status: 'succeeded', endedAt: 'now', attempts: 1, error: 'e' })
    expect(await ctx.meridianRuns.update('a', {})).toEqual(updated)
    await expect(ctx.meridianRuns.update('zzz', { status: 'failed' })).rejects.toThrow('meridianRuns: unknown run "zzz"')
    expect(changed.map(run => run.runId)).toEqual(['a', 'bb', 'a', 'a'])
    expect(await ctx.meridianRuns.delete('a')).toBe(true)
    expect(await ctx.meridianRuns.delete('a')).toBe(false)
    expect(ctx.meridianRuns.list().map(run => run.runId)).toEqual(['bb'])
  })
})

interface BenchOptions {
  readonly presets?: boolean
  readonly title?: 'ok' | 'throws' | 'absent'
  readonly seed?: readonly RunRecord[]
  readonly mount?: boolean
  readonly cardRoots?: readonly string[]
}

/** A Context whose Agent, Workspace, and model services are stubs around a real run store. */
async function bench(options: BenchOptions = {}) {
  const ctx = await storageContext()
  const runsRoot = await tmp('meridian-service-runs-')
  const root = await cardRoot()
  const live = new Map<string, unknown>()
  const followup = vi.fn<(message: unknown) => void>()
  const dispose = vi.fn<() => Promise<void>>(async () => {})
  const attachSession = vi.fn<(sessionId: SessionId) => Promise<void>>(async () => {})
  const detachSession = vi.fn<(sessionId: SessionId) => Promise<void>>(async () => {})
  const create = vi.fn(async (input: { sessionId: SessionId; setup: (agentCtx: Context) => Promise<void> }) => {
    await input.setup(ctx)
    const handle = { agent: { id: input.sessionId, session: { id: input.sessionId }, followup }, dispose }
    live.set(input.sessionId, handle.agent)
    return handle
  })
  const workspaceCreate = vi.fn(async (path: string) => ({ path, attachSession, detachSession }))
  ctx.provide('agents', { create, get: (id: string) => live.get(id) })
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'mock', model: 'mock-model' }) })
  ctx.provide('workspaceRegistry', { create: workspaceCreate })
  if (options.presets === true) {
    ctx.provide('agentPresets', { resolve: vi.fn(async () => ({ id: 'standard' })), mount: vi.fn(async () => {}) })
  }
  if (options.title === 'ok') ctx.provide('sessionTitle', { rename: vi.fn() })
  if (options.title === 'throws') ctx.provide('sessionTitle', { rename: () => { throw new Error('no title') } })
  const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
  if (options.mount === false) {
    return { ctx, runsRoot, followup, dispose, attachSession, detachSession, create, workspaceCreate, warn, live }
  }
  await ctx.plugin(MeridianRunStore)
  for (const seed of options.seed ?? []) await ctx.meridianRuns.put(seed)
  await ctx.plugin(cardsPlugin.MeridianCardService, { cardRoots: options.cardRoots ?? [root], runsRoot })
  return { ctx, runsRoot, followup, dispose, attachSession, detachSession, create, workspaceCreate, warn, live }
}

describe('MeridianCardService', () => {
  it('lists cards, reads one, and refuses unknown ids', async () => {
    const b = await bench()
    expect(b.ctx.meridianCards.list().map(card => card.id)).toEqual(['alpha'])
    expect(b.ctx.meridianCards.get('alpha')).toEqual(alpha)
    expect(b.ctx.meridianCards.listRuns()).toEqual([])
    try {
      b.ctx.meridianCards.get('nope')
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(RemoteError)
      expect((error as RemoteError).message).toBe('未知卡片：nope')
    }
  })

  it('marks stale running records interrupted at startup and leaves live ones alone', async () => {
    const liveSession = brandString<SessionId>('meridian-live')
    const b = await bench({
      mount: false,
    })
    b.live.set(liveSession, {})
    await b.ctx.plugin(MeridianRunStore)
    await b.ctx.meridianRuns.put(record('stale'))
    await b.ctx.meridianRuns.put(record('live', { sessionId: liveSession }))
    await b.ctx.meridianRuns.put(record('done', { status: 'succeeded' }))
    await b.ctx.plugin(cardsPlugin.MeridianCardService, { cardRoots: [], runsRoot: b.runsRoot })
    expect(b.ctx.meridianRuns.get('stale')?.status).toBe('interrupted')
    expect(typeof b.ctx.meridianRuns.get('stale')?.endedAt).toBe('string')
    expect(b.ctx.meridianRuns.get('live')?.status).toBe('running')
    expect(b.ctx.meridianRuns.get('done')).toMatchObject({ status: 'succeeded' })
    expect(b.ctx.meridianRuns.get('done')?.endedAt).toBeUndefined()
  })

  it('launches a run: directory, Workspace, Agent, title, record, first message', async () => {
    const b = await bench({ presets: true, title: 'ok' })
    const value = await b.ctx.meridianCards.run({
      cardId: 'alpha',
      values: { name: '智慧园区', level: '市级', materials: ['stale'] },
      files: [
        { fieldKey: 'materials', name: 'a.pdf', data: Buffer.from('A').toString('base64') },
        { fieldKey: 'cover', name: 'c.png', data: Buffer.from('C').toString('base64') },
      ],
    }, new AbortController().signal)
    expect(value.sessionId).toBe(`meridian-${value.runId}`)
    const cwd = join(b.runsRoot, value.runId)
    expect(await readFile(join(cwd, 'inputs', 'a.pdf'), 'utf8')).toBe('A')
    expect(b.workspaceCreate).toHaveBeenCalledWith(cwd)
    expect(b.create).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: value.sessionId,
      meta: { cwd, agentPreset: 'standard' },
      agentOptions: { provider: 'mock', model: 'mock-model' },
    }))
    expect(b.attachSession).toHaveBeenCalledWith(value.sessionId)
    const run = b.ctx.meridianRuns.get(value.runId)
    expect(run).toMatchObject({
      cardId: 'alpha', cardTitle: '阿尔法评审', sessionId: value.sessionId, cwd, status: 'running', attempts: 0,
      contract: alpha.outputContract,
    })
    expect(b.ctx.meridianCards.listRuns()).toEqual([run])
    expect(b.followup).toHaveBeenCalledTimes(1)
    const message = b.followup.mock.calls[0]?.[0] as { content: { type: string; text: string }[]; source: { kind: string } }
    expect(message.source).toEqual({ kind: 'user' })
    expect(message.content[0]?.text.startsWith('/alpha\n/智慧园区 级别 市级\n备注：\n材料：inputs/a.pdf\n封面：inputs/c.png')).toBe(true)
    expect(b.warn).not.toHaveBeenCalled()
  })

  it('runs without presets, without a contract, and logs a failed title', async () => {
    const root = await tmp('meridian-plain-')
    await writeCard(root, 'plain', JSON.stringify({ ...alpha, id: 'plain', outputContract: undefined, promptTemplate: '{{name}}' }))
    const b = await bench({ title: 'throws', cardRoots: [root] })
    const value = await b.ctx.meridianCards.run({ cardId: 'plain', values: { name: 'x' }, files: [] }, new AbortController().signal)
    expect(b.create).toHaveBeenCalledWith(expect.objectContaining({ meta: { cwd: join(b.runsRoot, value.runId) } }))
    expect(b.ctx.meridianRuns.get(value.runId)?.contract).toBeUndefined()
    expect(b.warn).toHaveBeenCalledWith(expect.stringContaining('会话标题设置失败：no title'))
  })

  it('refuses an invalid form before creating anything', async () => {
    const b = await bench()
    const signal = new AbortController().signal
    await expect(b.ctx.meridianCards.run({ cardId: 'alpha', values: { level: '县级' }, files: [] }, signal))
      .rejects.toThrow('必填字段缺失：项目名称')
    await expect(b.ctx.meridianCards.run({ cardId: 'nope', values: {}, files: [] }, signal))
      .rejects.toMatchObject({ message: '未知卡片：nope' })
    expect(b.workspaceCreate).not.toHaveBeenCalled()
    expect(await readFile(join(b.runsRoot, '.'), 'utf8').catch(() => 'dir')).toBe('dir')
  })

  it('rolls back the directory, Workspace, Agent, and record when the launch fails late', async () => {
    const b = await bench({ title: 'absent' })
    b.followup.mockImplementationOnce(() => { throw new Error('inbox closed') })
    const signal = new AbortController().signal
    await expect(b.ctx.meridianCards.run({ cardId: 'alpha', values: { name: 'x', level: '县级' }, files: [] }, signal))
      .rejects.toThrow('inbox closed')
    expect(b.detachSession).toHaveBeenCalledTimes(1)
    expect(b.dispose).toHaveBeenCalledTimes(1)
    expect(b.ctx.meridianRuns.list()).toEqual([])
    const [sessionId] = b.detachSession.mock.calls[0] as [string]
    await expect(stat(join(b.runsRoot, sessionId.replace('meridian-', '')))).rejects.toThrow()
    expect(b.warn).not.toHaveBeenCalled()
  })

  it('rolls back an early failure and logs rollback steps that fail themselves', async () => {
    const b = await bench()
    b.create.mockImplementationOnce(async () => { throw new Error('no model') })
    const signal = new AbortController().signal
    await expect(b.ctx.meridianCards.run({ cardId: 'alpha', values: { name: 'x', level: '县级' }, files: [] }, signal))
      .rejects.toThrow('no model')
    expect(b.detachSession).not.toHaveBeenCalled()
    expect(b.dispose).not.toHaveBeenCalled()
    expect(b.warn).not.toHaveBeenCalled()

    b.attachSession.mockImplementationOnce(async () => { throw new Error('cannot attach') })
    b.dispose.mockImplementationOnce(async () => { throw new Error('dispose broke') })
    await expect(b.ctx.meridianCards.run({ cardId: 'alpha', values: { name: 'x', level: '县级' }, files: [] }, signal))
      .rejects.toThrow('cannot attach')
    expect(b.detachSession).not.toHaveBeenCalled()
    expect(b.warn).toHaveBeenCalledWith(expect.stringContaining('Agent disposal rollback failed'))
    expect(b.warn.mock.calls[0]?.[0]).toContain('dispose broke')
  })
})

describe('plugin entry', () => {
  it('mounts the run store and the card service from the resolved config', async () => {
    const b = await bench({ mount: false })
    const root = await cardRoot(true)
    await b.ctx.plugin(cardsPlugin, { cardRoots: [root], includeBuiltinCards: false, userCardsRoot: join(root, 'user'), runsRoot: b.runsRoot })
    expect(b.ctx.meridianRuns.list()).toEqual([])
    expect(b.ctx.meridianCards.list().map(card => card.id)).toEqual(['alpha'])
    expect(cardsPlugin.name).toBe('meridian-cards')
    expect(cardsPlugin.inject).toEqual(['agents', 'agentDefaultModel', 'storageDomain', 'workspaceRegistry'])
  })
})
