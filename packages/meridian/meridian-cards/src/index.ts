/**
 * dsh-meridian card runs. A card is a `card.json` form whose submission
 * becomes one ordinary root Session: the plugin assembles the first user
 * message from the form, creates a per-run Workspace, records the run in the
 * `meridian_runs` sidecar, and exposes cards and runs through the
 * `meridianCards` Remote.
 * @module @deepseek-ai/dsh-meridian-cards
 */

import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { createUserMessage, errorChain } from '@deepseek-ai/dsh-llm'
import { defaultAssetRoot } from '@deepseek-ai/dsh-meridian-skills'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-title'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { assemblePrompt } from './assemble.ts'
import { cardSummary } from './card-schema.ts'
import { CardRegistry } from './registry.ts'
import { applyFileValues, inputPathsOf, prepareRunDirectory } from './run.ts'
import { MeridianRunStore } from './run-store.ts'
import type { CardDef, CardSummary, RunCardRequest, RunCardValue, RunRecord } from './types.ts'

export type * from './types.ts'
export { assemblePrompt, CONTRACT_POSTAMBLE, CONTRACT_PREAMBLE } from './assemble.ts'
export type { CardValues } from './assemble.ts'
export { CARD_ID_PATTERN, cardSummary, FIELD_KEY_PATTERN, parseCardDef } from './card-schema.ts'
export { jsonObject, jsonValue, meridianRunsDomainSpec, RUN_STATUSES, runRecord } from './domain.ts'
export type { StoredRunRecord } from './domain.ts'
export { CardRegistry } from './registry.ts'
export type { CardRegistryLogger } from './registry.ts'
export {
  applyFileValues,
  INPUTS_DIR,
  inputPathsOf,
  OUTPUT_DIR,
  planInputFiles,
  prepareRunDirectory,
  sanitizeFileName,
} from './run.ts'
export type { PlannedInputFile, PreparedRunDirectory, PrepareRunDirectoryOptions } from './run.ts'
export { MeridianRunStore } from './run-store.ts'
export type { RunPatch } from './run-store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Card catalog and run launcher. */
    meridianCards: MeridianCardService
  }
}

/** Deployment paths for cards and runs. */
export interface Config {
  /** Extra absolute card roots scanned after the built-in and user roots. */
  cardRoots?: string[]
  /** Absolute directory of user-authored cards; defaults to `<DSH_HOME>/meridian/cards`. */
  userCardsRoot?: string
  /** Absolute directory that receives one subdirectory per run; defaults to `<DSH_HOME>/meridian/runs`. */
  runsRoot?: string
  /** Whether the cards bundled with `dsh-meridian-skills` are scanned first; defaults to `true`. */
  includeBuiltinCards?: boolean
}

/** Validated deployment paths. */
export const Config: z<Config> = z.object({
  cardRoots: z.array(z.string().min(1)),
  userCardsRoot: z.string().min(1),
  runsRoot: z.string().min(1),
  includeBuiltinCards: z.boolean(),
})

/** Cordis plugin identity. */
export const name = 'meridian-cards'
/** Services the plugin and its card service depend on. */
export const inject = ['agents', 'agentDefaultModel', 'storageDomain', 'workspaceRegistry']

/**
 * Resolve the ordered card roots: built-in assets, the user root, then extra roots.
 * @param config - deployment paths.
 * @returns absolute roots in precedence order.
 */
export function resolveCardRoots(config: Config): string[] {
  return [
    ...(config.includeBuiltinCards ?? true) ? [defaultAssetRoot()] : [],
    config.userCardsRoot ?? dshHomePath('meridian', 'cards'),
    ...config.cardRoots ?? [],
  ]
}

/**
 * Resolve the directory that holds run working directories.
 * @param config - deployment paths.
 * @returns the absolute runs root.
 */
export function resolveRunsRoot(config: Config): string {
  return config.runsRoot ?? dshHomePath('meridian', 'runs')
}

/** Resolved locations the card service works from. */
export interface MeridianCardServiceOptions {
  /** Absolute card roots in precedence order. */
  readonly cardRoots: readonly string[]
  /** Absolute directory that receives one subdirectory per run. */
  readonly runsRoot: string
}

/** Everything a failed run launch must undo, in creation order. */
interface LaunchRollback {
  runId: string
  cwd: string
  workspace?: Workspace
  handle?: AgentHandle
  attached: boolean
  recorded: boolean
}

/** Card catalog plus the run launcher exposed as the `meridianCards` Remote. */
export class MeridianCardService extends TypertRemoteService {
  static inject = ['agents', 'agentDefaultModel', 'meridianRuns', 'workspaceRegistry']

  private readonly registry: CardRegistry
  private readonly runsRoot: string

  constructor(ctx: Context, options: MeridianCardServiceOptions) {
    super(ctx, 'meridianCards')
    this.registry = new CardRegistry(options.cardRoots, ctx.logger)
    this.runsRoot = options.runsRoot
  }

  /** Startup repair: a run recorded as `running` without a live Agent was interrupted by a restart. */
  protected async [Service.init](): Promise<void> {
    const endedAt = new Date().toISOString()
    for (const run of this.ctx.meridianRuns.list()) {
      if (run.status !== 'running' || this.ctx.agents.get(run.sessionId) !== undefined) continue
      await this.ctx.meridianRuns.update(run.runId, { status: 'interrupted', endedAt })
    }
  }

  /**
   * List every discoverable card.
   * @returns card rows in root precedence order.
   */
  @Remote('list')
  list(): CardSummary[] {
    return this.registry.list().map(cardSummary)
  }

  /**
   * Read one full card definition.
   * @param cardId - the card id.
   * @returns the card.
   * @throws {RemoteError} `gateway/bad-request` when no root supplies the id.
   */
  @Remote('get')
  get(cardId: string): CardDef {
    const card = this.registry.get(cardId)
    if (card === undefined) throw new RemoteError('gateway/bad-request', `未知卡片：${cardId}`, {})
    return card
  }

  /**
   * Snapshot every recorded run.
   * @returns run records, newest first.
   */
  @Remote('listRuns')
  listRuns(): RunRecord[] {
    return this.ctx.meridianRuns.list()
  }

  /**
   * Start one card run: validate the form, create the run directory and
   * Workspace, create the Session, record the run, and enqueue the first user message.
   * @param request - card id, field values, and inline uploads.
   * @param signal - creation-only cancellation; the Session outlives the call.
   * @returns the run id and the Session id that executes it.
   * @throws {RemoteError} `gateway/bad-request` for an unknown card, an unknown template key, a missing
   * required field, or a `file` field with several uploads; nothing is created in that case.
   */
  @Remote('run')
  async run(request: RunCardRequest, signal: AbortSignal): Promise<RunCardValue> {
    const card = this.get(request.cardId)
    let prompt: string
    try {
      prompt = assemblePrompt(card, applyFileValues(card, request.values, inputPathsOf(request.files)))
    } catch (error: unknown) {
      throw new RemoteError('gateway/bad-request', errorChain(error), {}, { cause: error })
    }
    const runId = randomUUID()
    const { cwd } = await prepareRunDirectory({ runsRoot: this.runsRoot, runId, files: request.files })
    const rollback: LaunchRollback = { runId, cwd, attached: false, recorded: false }
    try {
      return await this.launch(card, prompt, runId, rollback, signal)
    } catch (error: unknown) {
      await this.undo(rollback)
      throw error
    }
  }

  private async launch(
    card: CardDef,
    prompt: string,
    runId: string,
    rollback: LaunchRollback,
    signal: AbortSignal,
  ): Promise<RunCardValue> {
    const ctx = this.ctx
    const workspace = await ctx.workspaceRegistry.create(rollback.cwd)
    rollback.workspace = workspace
    const cwd = workspace.path
    const sessionId = brandString<SessionId>(`meridian-${runId}`)
    const presets = ctx.get('agentPresets')
    const presetId = presets === undefined ? undefined : (await presets.resolve(undefined)).id
    const { provider, model } = ctx.agentDefaultModel.currentSelection()
    const handle = await ctx.agents.create({
      sessionId,
      signal,
      meta: { cwd, ...(presetId === undefined ? {} : { agentPreset: presetId }) },
      agentOptions: { provider, model },
      setup: async (agentCtx) => {
        if (presets !== undefined) await presets.mount(agentCtx, presetId)
      },
    })
    rollback.handle = handle
    await workspace.attachSession(sessionId)
    rollback.attached = true
    try {
      ctx.get('sessionTitle')?.rename(handle.agent.session, card.title)
    } catch (error: unknown) {
      ctx.logger.warn(`meridian-cards: 会话标题设置失败：${errorChain(error)}`)
    }
    const record: RunRecord = {
      runId,
      cardId: card.id,
      cardTitle: card.title,
      sessionId,
      cwd,
      status: 'running',
      ...(card.outputContract === undefined ? {} : { contract: card.outputContract }),
      attempts: 0,
      createdAt: new Date().toISOString(),
    }
    await ctx.meridianRuns.put(record)
    rollback.recorded = true
    handle.agent.followup(createUserMessage({
      content: [{ type: 'text', text: prompt }],
      source: { kind: 'user' },
    }))
    return { runId, sessionId }
  }

  /** Best-effort teardown of a partially launched run; every step logs instead of throwing. */
  private async undo(rollback: LaunchRollback): Promise<void> {
    const { runId } = rollback
    const steps: readonly (readonly [string, () => Promise<unknown>])[] = [
      ['run record', async () => {
        if (rollback.recorded) await this.ctx.meridianRuns.delete(runId)
      }],
      ['Workspace detach', async () => {
        if (rollback.attached && rollback.workspace !== undefined && rollback.handle !== undefined) {
          await rollback.workspace.detachSession(rollback.handle.agent.session.id)
        }
      }],
      ['Agent disposal', async () => { await rollback.handle?.dispose() }],
      ['run directory', async () => { await rm(rollback.cwd, { recursive: true, force: true }) }],
    ]
    for (const [subject, step] of steps) {
      try {
        await step()
      } catch (error: unknown) {
        this.ctx.logger.warn(`meridian-cards: ${subject} rollback failed for ${runId}: ${errorChain(error)}`)
      }
    }
  }
}

/**
 * Mount the run store and the card service.
 * @param ctx - Context carrying the injected services.
 * @param config - deployment paths; omitted fields resolve to the Harness home.
 */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(MeridianRunStore)
  await ctx.plugin(MeridianCardService, {
    cardRoots: resolveCardRoots(config),
    runsRoot: resolveRunsRoot(config),
  })
}
