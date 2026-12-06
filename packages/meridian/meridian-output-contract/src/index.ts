/**
 * Output contract for meridian card runs. When a card run's turn is about to
 * stop, the plugin reads `<run.cwd>/output/result.json`, checks it against the
 * run's contract snapshot, steers at most one corrective user message into the
 * same turn, and settles the run record's status. Turn aborts and errors settle
 * the run as `cancelled` or `failed`.
 * @module @deepseek-ai/dsh-meridian-output-contract
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed, MessageSource } from '@deepseek-ai/dsh-llm'
import type { MeridianRunStore, RunRecord } from '@deepseek-ai/dsh-meridian-cards'
import type { Session, SessionEvent, TurnEndReason } from '@deepseek-ai/dsh-session'
import { validateResult } from './validate.ts'

export { validateResult } from './validate.ts'
export type { ValidationResult } from './validate.ts'

export const name = 'meridian-output-contract'
export const inject = ['agents', 'meridianRuns']

/** Source kind shared with corrective notices migrated from Session V3. */
const CORRECTIVE_SOURCE_KIND = 'plugin:meridian-output-contract'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /**
     * Durable attribution of a card output correction.
     * @persistenceAttribution
     */
    'plugin:meridian-output-contract': { kind: typeof CORRECTIVE_SOURCE_KIND } & Extract<ContextFormed, { form: 'notice' }>
  }
}

/**
 * Whether a message source is this plugin's corrective notice.
 * @param source - any message source.
 * @returns true for the plugin-owned corrective source.
 */
export function isCorrectiveSource(source: MessageSource): boolean {
  return source.kind === CORRECTIVE_SOURCE_KIND
}

/** Fields one settlement writes; the same patch type `ctx.meridianRuns.update` accepts. */
type RunPatch = Parameters<MeridianRunStore['update']>[1]

/** Relative path, from the run directory, of the file the contract governs. */
const RESULT_PATH = 'output/result.json'

/**
 * Render the corrective user message for one failed contract check.
 * @param errors - violation lines from {@link validateResult}, or the read/parse failure.
 * @returns the exact model-visible text.
 */
export function renderCorrectiveMessage(errors: readonly string[]): string {
  return `${RESULT_PATH} 缺失或不符合契约：${errors.join('；')}。请修正后重写该文件。`
}

/** Human-readable unexpected values for logs and run errors. */
function renderThrown(value: unknown): string {
  return value instanceof Error ? value.message : String(value)
}

/** Whether a rejection is Node's missing-file error. */
function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * Read and check the run's result file.
 * @returns `undefined` when the file satisfies the contract, else every violation.
 * @throws when the file exists but cannot be read.
 */
async function resultErrors(cwd: string, contract: Readonly<Record<string, unknown>>): Promise<string[] | undefined> {
  let text: string
  try {
    text = await readFile(join(cwd, RESULT_PATH), 'utf8')
  } catch (error: unknown) {
    if (isMissingFile(error)) return [`${RESULT_PATH} 缺失`]
    throw error
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error: unknown) {
    return [`${RESULT_PATH} 不是合法 JSON：${renderThrown(error)}`]
  }
  const result = validateResult(contract, value)
  return result.ok ? undefined : [...result.errors]
}

/** The settlement a turn ending implies, or `undefined` when the ending settles nothing here. */
function turnEndPatch(reason: TurnEndReason): RunPatch | undefined {
  switch (reason.kind) {
    case 'aborted':
      return { status: 'cancelled' }
    case 'error':
      return { status: 'failed', error: reason.error.message }
    case 'max-tokens':
      return { status: 'failed', error: '模型输出达到 token 上限' }
    default:
      // `completed` was settled at `agent/turn-stopping`; `blocked`,
      // `interrupted`, and merge-extended kinds settle nothing here.
      return undefined
  }
}

/**
 * Install the contract check and the status settlement listeners.
 * @param ctx - plugin context with `agents` and `meridianRuns` available.
 */
export function apply(ctx: Context): void {
  /** The running run executing in one agent's Session, or `undefined`. */
  function runningRun(sessionId: Agent['id']): RunRecord | undefined {
    const run = ctx.meridianRuns.bySession(sessionId)
    return run?.status === 'running' ? run : undefined
  }

  /** Write one status settlement with its end time; a write failure is logged, never thrown. */
  async function settle(runId: string, patch: RunPatch): Promise<void> {
    try {
      await ctx.meridianRuns.update(runId, { ...patch, endedAt: new Date().toISOString() })
    } catch (error: unknown) {
      ctx.logger.warn(`meridian-output-contract: could not settle run "${runId}": ${renderThrown(error)}`)
    }
  }

  /** Check the result file at the turn's stop boundary and settle or steer. */
  async function checkTurn(agent: Agent, signal: AbortSignal): Promise<void> {
    const run = runningRun(agent.id)
    if (run === undefined) return
    try {
      if (run.contract === undefined) {
        await settle(run.runId, { status: 'succeeded' })
        return
      }
      const errors = await resultErrors(run.cwd, run.contract)
      if (errors === undefined) {
        await settle(run.runId, { status: 'succeeded' })
        return
      }
      if (run.attempts >= 1) {
        await settle(run.runId, { status: 'incomplete-output', error: errors.join('；') })
        return
      }
      await ctx.meridianRuns.update(run.runId, { attempts: 1 })
      if (signal.aborted) return
      const text = renderCorrectiveMessage(errors)
      agent.steer(createUserMessage({
        content: [{ type: 'text', text }],
        source: {
          kind: CORRECTIVE_SOURCE_KIND,
          form: 'notice',
          summary: boundContextSummary(text),
        },
      }))
    } catch (error: unknown) {
      ctx.logger.warn(`meridian-output-contract: contract check failed for run "${run.runId}": ${renderThrown(error)}`)
      await settle(run.runId, { status: 'failed', error: renderThrown(error) })
    }
  }

  ctx.effect(() => {
    const disposers = [
      ctx.on('agent/turn-stopping', async ({ agent, signal }) => {
        await checkTurn(agent, signal)
      }),
      ctx.on('session/event', (session: Session, event: SessionEvent) => {
        if (event.type !== 'turn/end') return
        const patch = turnEndPatch(event.data.reason)
        if (patch === undefined) return
        const run = runningRun(session.id)
        if (run === undefined) return
        void settle(run.runId, patch)
      }),
      ctx.on('agent/error', ({ agent, error }) => {
        const run = runningRun(agent.id)
        if (run === undefined) return
        void settle(run.runId, { status: 'failed', error: renderThrown(error) })
      }),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'meridian-output-contract listeners')
}
