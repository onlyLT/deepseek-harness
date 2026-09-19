import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { MeridianRunStore } from '@deepseek-ai/dsh-meridian-cards/src/run-store.ts'
import type { RunRecord } from '@deepseek-ai/dsh-meridian-cards/src/types.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import * as outputContract from '../src/index.ts'
import { CORRECTIVE_SOURCE_PLUGIN, isCorrectiveSource, renderCorrectiveMessage } from '../src/index.ts'

type ScriptEntry = StreamChunk[] | Error | 'hang' | ((options: GenerateOptions) => StreamChunk[])

/** Small request-recording adapter with controllable failure and cancellation. */
class ScriptedAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  constructor(private readonly script: ScriptEntry[]) {
    super()
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const entry = this.script.shift()
    if (entry === undefined) throw new Error('ScriptedAdapter: script exhausted')
    if (entry instanceof Error) throw entry
    if (entry === 'hang') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'partial' }
      await new Promise<void>((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
      })
      return
    }
    const chunks = typeof entry === 'function' ? entry(options) : entry
    for (const chunk of chunks) yield chunk
  }
}

/** One successful text response. */
function textResponse(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

/** Every text block of one request, in order. */
function requestText(request: GenerateOptions): string {
  return request.messages
    .flatMap(message => message.content)
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

const contract = {
  type: 'object',
  required: ['项目名称', '核减率'],
  properties: {
    项目名称: { type: 'string' },
    核减率: { type: 'number' },
    问题列表: { type: 'array', items: { type: 'string' } },
  },
}

const validResult = JSON.stringify({ 项目名称: '智慧园区', 核减率: 0.12, 问题列表: ['单价偏高'] })

interface Harness {
  readonly ctx: Context
  readonly adapter: ScriptedAdapter
  readonly agent: Agent
  readonly cwd: string
  readonly warn: ReturnType<typeof vi.spyOn>
}

interface HarnessOptions {
  /** `null` mounts no run record; otherwise fields override the running default. */
  readonly run?: Partial<RunRecord> | null
}

const contexts: Context[] = []
const directories: string[] = []

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(context => context.fiber.dispose()))
  await Promise.allSettled(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

/** Mount the real loop and run store with only the model scripted. */
async function harness(script: ScriptEntry[], options: HarnessOptions = {}): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  ctx.storage.backend.register('memory', new MemoryStorageBackend())
  const facility = new DomainFacility(ctx, { backend: 'memory', routes: {} })
  ctx.storage.mount('domain', facility)
  ctx.provide('storageDomain', facility)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(MeridianRunStore)
  await ctx.plugin(outputContract)
  await ctx.plugin(AgentLoop, { agents: [] })
  const adapter = new ScriptedAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  const sessionId = SessionId(`meridian-run-${Math.random()}`)
  const agent = await ctx.agentLoop.create(sessionId, { provider: 'mock', model: 'mock' })
  const cwd = await mkdtemp(join(tmpdir(), 'meridian-contract-'))
  directories.push(cwd)
  if (options.run !== null) {
    await ctx.meridianRuns.put({
      runId: 'run-1',
      cardId: 'budget-review',
      cardTitle: '预算评审',
      sessionId,
      cwd,
      status: 'running',
      contract,
      attempts: 0,
      createdAt: new Date().toISOString(),
      ...options.run,
    })
  }
  const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
  return { ctx, adapter, agent, cwd, warn }
}

/** Write `output/result.json` under the run directory. */
async function writeResult(cwd: string, text: string): Promise<void> {
  await mkdir(join(cwd, 'output'), { recursive: true })
  await writeFile(join(cwd, 'output', 'result.json'), text, 'utf8')
}

/** Synchronous variant for the scripted model, which answers without awaiting. */
function writeResultSync(cwd: string, text: string): void {
  mkdirSync(join(cwd, 'output'), { recursive: true })
  writeFileSync(join(cwd, 'output', 'result.json'), text, 'utf8')
}

/** Submit the card prompt as an ordinary user turn. */
function prompt(agent: Agent): void {
  agent.followup(createUserMessage({ content: [{ type: 'text', text: '请评审该项目' }], source: { kind: 'user' } }))
}

/** Await the run record leaving `running`, then whole-agent quiescence. */
async function settled(test: Harness): Promise<RunRecord> {
  await vi.waitFor(() => {
    expect(test.ctx.meridianRuns.get('run-1')?.status).not.toBe('running')
  })
  await test.agent.whenIdle()
  const run = test.ctx.meridianRuns.get('run-1')
  if (run === undefined) throw new Error('run record vanished')
  return run
}

/** Await a specific number of dispatched model requests. */
async function waitForRequests(adapter: ScriptedAdapter, count: number): Promise<void> {
  await vi.waitFor(() => {
    expect(adapter.requests).toHaveLength(count)
  })
}

describe('renderCorrectiveMessage', () => {
  it('joins the violations with the Chinese semicolon', () => {
    expect(renderCorrectiveMessage(['$: expected object', '$.核减率: expected number']))
      .toBe('output/result.json 缺失或不符合契约：$: expected object；$.核减率: expected number。请修正后重写该文件。')
  })
})

describe('turn settlement', () => {
  it('succeeds a run without a contract when its turn stops', async () => {
    const test = await harness([textResponse('done')], { run: { contract: undefined } })
    prompt(test.agent)

    const run = await settled(test)

    expect(run).toMatchObject({ status: 'succeeded', attempts: 0 })
    expect(run.endedAt).toEqual(expect.any(String))
    expect(run.error).toBeUndefined()
    expect(test.adapter.requests).toHaveLength(1)
    expect(test.warn).not.toHaveBeenCalled()
  })

  it('succeeds when result.json satisfies the contract on the first turn', async () => {
    const test = await harness([textResponse('done')])
    await writeResult(test.cwd, validResult)
    prompt(test.agent)

    const run = await settled(test)

    expect(run).toMatchObject({ status: 'succeeded', attempts: 0 })
    expect(test.adapter.requests).toHaveLength(1)
  })

  it('steers one corrective message and succeeds once the model rewrites the file', async () => {
    const corrective = renderCorrectiveMessage(['output/result.json 缺失'])
    const cwdRef = { value: '' }
    const test = await harness([
      textResponse('draft without a file'),
      (options) => {
        expect(requestText(options)).toContain(corrective)
        // The model "rewrites" the file before its second answer settles.
        writeResultSync(cwdRef.value, validResult)
        return textResponse('rewrote the file')
      },
    ])
    cwdRef.value = test.cwd
    prompt(test.agent)

    const run = await settled(test)

    expect(run).toMatchObject({ status: 'succeeded', attempts: 1 })
    expect(test.adapter.requests).toHaveLength(2)
    expect(corrective).toBe('output/result.json 缺失或不符合契约：output/result.json 缺失。请修正后重写该文件。')
    const steered = test.agent.session.snapshotEvents()
      .filter(event => event.type === 'user/message' && isCorrectiveSource(event.data.source))
    expect(steered).toHaveLength(1)
    expect(steered[0]?.type === 'user/message' ? steered[0].data.source : undefined).toEqual({
      kind: 'plugin',
      plugin: CORRECTIVE_SOURCE_PLUGIN,
      form: 'notice',
      summary: corrective,
    })
    const turns = test.agent.session.snapshotEvents().filter(event => event.type === 'turn/end')
    expect(turns).toHaveLength(1)
  })

  it('settles incomplete-output when the rewritten file still violates the contract', async () => {
    const errors = ['$: missing required property "核减率"', '$.项目名称: expected string']
    const test = await harness([textResponse('first'), textResponse('second')])
    await writeResult(test.cwd, JSON.stringify({ 项目名称: 1 }))
    prompt(test.agent)

    const run = await settled(test)

    expect(run).toMatchObject({ status: 'incomplete-output', attempts: 1, error: errors.join('；') })
    expect(test.adapter.requests).toHaveLength(2)
    expect(requestText(test.adapter.requests[1] as GenerateOptions)).toContain(renderCorrectiveMessage(errors))
  })

  it('treats an unparsable result.json as a contract violation', async () => {
    const test = await harness([textResponse('first'), textResponse('second')])
    await writeResult(test.cwd, '{oops')
    prompt(test.agent)

    const run = await settled(test)

    expect(run.status).toBe('incomplete-output')
    expect(run.error).toMatch(/^output\/result\.json 不是合法 JSON：/)
    expect(requestText(test.adapter.requests[1] as GenerateOptions)).toContain('不是合法 JSON：')
  })

  it('fails the run when result.json exists but cannot be read', async () => {
    const test = await harness([textResponse('first')])
    await mkdir(join(test.cwd, 'output', 'result.json'), { recursive: true })
    prompt(test.agent)

    const run = await settled(test)

    expect(run.status).toBe('failed')
    expect(run.error).toContain('EISDIR')
    expect(test.warn).toHaveBeenCalledWith(expect.stringContaining('contract check failed for run "run-1"'))
    expect(test.adapter.requests).toHaveLength(1)
  })

  it('cancels a run whose turn is aborted mid-step', async () => {
    const test = await harness(['hang'])
    prompt(test.agent)
    await waitForRequests(test.adapter, 1)

    test.agent.cancel({ kind: 'user' })
    const run = await settled(test)

    expect(run).toMatchObject({ status: 'cancelled', attempts: 0 })
    expect(run.error).toBeUndefined()
  })

  it('does not steer when cancellation lands while the retry is being recorded', async () => {
    const test = await harness([textResponse('draft without a file')])
    test.ctx.on('meridian/run-changed', (record) => {
      if (record.attempts === 1 && record.status === 'running') test.agent.cancel({ kind: 'user' })
    })
    prompt(test.agent)

    const run = await settled(test)

    expect(run).toMatchObject({ status: 'cancelled', attempts: 1 })
    expect(test.adapter.requests).toHaveLength(1)
    expect(test.agent.inbox.nextStep).toHaveLength(0)
  })

  it('fails a run whose model request throws', async () => {
    const test = await harness([new Error('provider broke')])
    prompt(test.agent)

    const run = await settled(test)

    expect(run.status).toBe('failed')
    expect(run.error).toContain('provider broke')
  })

  it.each([
    ['max-tokens', { kind: 'max-tokens' as const }, '模型输出达到 token 上限'],
    ['error', { kind: 'error' as const, error: { message: 'upstream 502', code: 'HTTP' } }, 'upstream 502'],
  ])('fails a running run on a logged %s turn ending', async (_label, reason, error) => {
    const test = await harness([])

    test.agent.session.append('turn/end', { turn: 1, reason })
    const run = await settled(test)

    expect(run).toMatchObject({ status: 'failed', error })
  })

  it('leaves a running run alone on completed and blocked turn endings', async () => {
    const test = await harness([])

    test.agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    test.agent.session.append('turn/end', { turn: 2, reason: { kind: 'blocked' } })
    await test.agent.whenIdle()

    expect(test.ctx.meridianRuns.get('run-1')?.status).toBe('running')
  })

  it('ignores sessions that are not card runs', async () => {
    const test = await harness([new Error('provider broke'), textResponse('done')], { run: null })
    prompt(test.agent)
    await test.agent.whenIdle()
    prompt(test.agent)
    await vi.waitFor(() => { expect(test.adapter.requests).toHaveLength(2) })
    await test.agent.whenIdle()

    expect(test.ctx.meridianRuns.list()).toEqual([])
    expect(test.warn).not.toHaveBeenCalled()
  })

  it('does not touch a run that is already settled', async () => {
    const test = await harness([new Error('provider broke'), textResponse('done')], {
      run: { status: 'succeeded', endedAt: '2026-09-18T00:00:00.000Z' },
    })
    prompt(test.agent)
    await test.agent.whenIdle()
    prompt(test.agent)
    await vi.waitFor(() => { expect(test.adapter.requests).toHaveLength(2) })
    await test.agent.whenIdle()

    expect(test.ctx.meridianRuns.get('run-1')).toMatchObject({ status: 'succeeded', endedAt: '2026-09-18T00:00:00.000Z', attempts: 0 })
  })

  it('logs a warning when the run record cannot be written', async () => {
    const test = await harness([textResponse('done')], { run: { contract: undefined } })
    vi.spyOn(test.ctx.meridianRuns, 'update').mockRejectedValue(new Error('disk full'))
    prompt(test.agent)

    await waitForRequests(test.adapter, 1)
    await test.agent.whenIdle()

    expect(test.warn).toHaveBeenCalledWith('meridian-output-contract: could not settle run "run-1": disk full')
    expect(test.ctx.meridianRuns.get('run-1')?.status).toBe('running')
  })

  it('renders a non-Error rejection when the run record cannot be written', async () => {
    const test = await harness([textResponse('done')], { run: { contract: undefined } })
    vi.spyOn(test.ctx.meridianRuns, 'update').mockRejectedValue('plain failure')
    prompt(test.agent)

    await waitForRequests(test.adapter, 1)
    await test.agent.whenIdle()

    expect(test.warn).toHaveBeenCalledWith('meridian-output-contract: could not settle run "run-1": plain failure')
  })
})
