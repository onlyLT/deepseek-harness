/**
 * `ctx.meridianRuns`: the single owner of the `meridian_runs` storage domain.
 * The cards service writes new runs here and the output-contract plugin
 * settles their statuses; both read synchronously from memory.
 * @module @deepseek-ai/dsh-meridian-cards/run-store
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { meridianRunsDomainSpec, type StoredRunRecord } from './domain.ts'
import type { RunRecord } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Durable sidecar records of card runs. */
    meridianRuns: MeridianRunStore
  }

  interface Events {
    /**
     * One run record was created or changed.
     * @mode emit
     * @param record - the new durable record.
     */
    'meridian/run-changed'(record: RunRecord): void
  }
}

/** Fields a status transition may change. */
export type RunPatch = Partial<Pick<RunRecord, 'status' | 'attempts' | 'endedAt' | 'error'>>

/** Durable run records keyed by run id, opened over the routed storage backend. */
export class MeridianRunStore extends Service {
  static inject = ['storageDomain']

  private table: KvTable<string, StoredRunRecord> | undefined

  constructor(ctx: Context) {
    super(ctx, 'meridianRuns')
  }

  /** Open the domain and keep it until this service unmounts. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(meridianRunsDomainSpec)
    this.table = domain.table('runs')
    this.ctx.effect(() => () => domain.close(), 'meridianRuns.domainClose')
  }

  private records(): KvTable<string, StoredRunRecord> {
    if (this.table === undefined) throw new Error('meridianRuns: store is not open')
    return this.table
  }

  /**
   * Read one run record.
   * @param runId - run identity.
   * @returns the record, or `undefined` when unknown.
   */
  get(runId: string): RunRecord | undefined {
    return this.records().get(runId)
  }

  /**
   * Read the run that executes in one Session.
   * @param sessionId - Session identity.
   * @returns the record, or `undefined` when the Session is not a card run.
   */
  bySession(sessionId: SessionId): RunRecord | undefined {
    for (const [, record] of this.records().entries()) {
      if (record.sessionId === sessionId) return record
    }
    return undefined
  }

  /**
   * Snapshot every run, newest first.
   * @returns the records ordered by `createdAt` descending.
   */
  list(): RunRecord[] {
    const all = [...this.records().entries()].map(([, record]) => record)
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /**
   * Insert or replace one run record durably.
   * @param record - the full record.
   */
  async put(record: RunRecord): Promise<void> {
    await this.records().put(record.runId, record)
    this.ctx.emit('meridian/run-changed', record)
  }

  /**
   * Change the mutable fields of one run durably.
   * @param runId - run identity.
   * @param patch - fields to overwrite; `undefined` values are ignored.
   * @returns the updated record.
   * @throws when the run is unknown.
   */
  async update(runId: string, patch: RunPatch): Promise<RunRecord> {
    if (this.records().get(runId) === undefined) throw new Error(`meridianRuns: unknown run "${runId}"`)
    const next = await this.records().update(runId, current => ({
      ...current,
      ...patch.status === undefined ? {} : { status: patch.status },
      ...patch.attempts === undefined ? {} : { attempts: patch.attempts },
      ...patch.endedAt === undefined ? {} : { endedAt: patch.endedAt },
      ...patch.error === undefined ? {} : { error: patch.error },
    }))
    this.ctx.emit('meridian/run-changed', next)
    return next
  }

  /**
   * Remove one run record durably.
   * @param runId - run identity.
   * @returns whether a record existed.
   */
  async delete(runId: string): Promise<boolean> {
    return await this.records().delete(runId)
  }
}

export default MeridianRunStore
