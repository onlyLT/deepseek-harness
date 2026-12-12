/** Durable, bounded organization jobs; restart requires explicit retry of unfinished model work. */
import type { KnowledgeStore } from './store.ts'
import type { KnowledgeBatchId, KnowledgeId, KnowledgeIngestion } from './types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'

/** A successful interval can defer structured curation until library rules are approved. */
export type IngestionOutcome = 'awaiting-rules' | void

/** Callbacks owned by the library's ordinary Agent and mutation services. */
export interface IngestionRunner {
  /** Run one dedicated Agent interval, persisting its Session before waking it. */
  run(id: KnowledgeId, signal: AbortSignal, started: (sessionId: SessionId) => Promise<void>): Promise<IngestionOutcome>
  /** Report a queue persistence or disposal error. */
  report(error: unknown): void
  /** Return a serial upload-group identity, or undefined for parallel admission. */
  serialGroup?(id: KnowledgeId): KnowledgeBatchId | undefined
}

/** Owns bounded workers and serial, atomic progress publication. */
export class KnowledgeIngestions {
  private jobs = new Map<KnowledgeId, KnowledgeIngestion>()
  private readonly active = new Map<KnowledgeId, { controller: AbortController; done: Promise<void> }>()
  private writes: Promise<void> = Promise.resolve()
  private closed = false
  private readonly canceled = new Set<KnowledgeId>()
  private readonly approvedDuringRun = new Set<KnowledgeId>()

  /**
   * @param store - atomic progress registry.
   * @param runner - dedicated Agent interval and diagnostic owner.
   * @param concurrency - maximum parallel document Agents.
   * @param timeoutMs - maximum owned interval before cancellation.
   */
  constructor(private readonly store: Pick<KnowledgeStore, 'ingestions' | 'saveIngestions'>, private readonly runner: IngestionRunner,
    private readonly concurrency: number, private readonly timeoutMs: number) {}

  /** Load progress and mark unfinished runs interrupted without spending model quota again. */
  async initialize(): Promise<void> {
    const loaded = await this.store.ingestions()
    this.jobs = new Map(loaded.map(job => [job.id, job]))
    if (this.jobs.size !== loaded.length) throw new Error('Duplicate document in knowledge ingestion registry.')
    for (const job of loaded) {
      if (job.phase === 'queued' || job.phase === 'running') await this.update({ ...job, phase: 'interrupted',
        error: 'The server stopped before organization finished. Retry explicitly to continue.' })
    }
  }

  /**
   * Read the latest durable progress for a document.
   * @param id - document identity.
   * @returns current progress, when organization has been requested.
   */
  get(id: KnowledgeId): KnowledgeIngestion | undefined { return this.jobs.get(id) }

  /**
   * Queue a document once; repeated requests during its active interval are idempotent.
   * @param id - live document identity checked by the library.
   * @param batchId - retained upload group, when the document belongs to a batch.
   * @param afterRuleApproval - request another interval if the active run deferred curation while awaiting approval.
   * @returns progress after the queue entry is durable.
   */
  async schedule(id: KnowledgeId, batchId?: KnowledgeBatchId, afterRuleApproval = false): Promise<KnowledgeIngestion> {
    if (this.closed) throw new Error('Knowledge organization queue was unloaded.')
    const current = this.jobs.get(id)
    if (current?.phase === 'running' && afterRuleApproval) this.approvedDuringRun.add(id)
    if (current?.phase === 'queued' || current?.phase === 'running') return current
    await this.update({ id, phase: 'queued', updatedAt: new Date().toISOString(),
      ...(batchId === undefined ? {} : { batchId }) })
    this.canceled.delete(id)
    this.pump()
    return this.current(id)
  }

  /**
   * Stop owned work before a live document is removed.
   * @param ids - documents being moved to the recycle bin.
   */
  async cancel(ids: readonly KnowledgeId[]): Promise<void> {
    for (const id of ids) this.canceled.add(id)
    for (const id of ids) {
      this.active.get(id)?.controller.abort(new Error('Document was removed from the live library.'))
      const current = this.jobs.get(id)
      if (current?.phase === 'queued') await this.update({ ...current, phase: 'interrupted', error: 'Document was removed.' })
    }
  }

  /** Stop admission, cancel every owned Agent, and wait for worker and persistence quiescence. */
  async close(): Promise<void> {
    this.closed = true
    for (const value of this.active.values()) value.controller.abort(new Error('Knowledge library was unloaded.'))
    await Promise.all([...this.active.values()].map(value => value.done))
    await this.writes
  }

  private pump(): void {
    if (this.closed) return
    for (const job of this.jobs.values()) {
      if (this.active.size >= this.concurrency) break
      if (job.phase !== 'queued' || this.active.has(job.id) || this.canceled.has(job.id)) continue
      const group = this.runner.serialGroup?.(job.id)
      if (group !== undefined && [...this.active.keys()].some(id => this.runner.serialGroup?.(id) === group)) continue
      const controller = new AbortController()
      const done = this.execute(job.id, controller).catch((error: unknown) => {
        this.closed = true
        this.runner.report(error)
      }).finally(() => {
        this.active.delete(job.id)
        this.pump()
      })
      this.active.set(job.id, { controller, done })
    }
  }

  private async execute(id: KnowledgeId, controller: AbortController): Promise<void> {
    const timeout = setTimeout(() => { controller.abort(new Error('Knowledge organization exceeded ingestionTimeoutMs.')) }, this.timeoutMs)
    try {
      await this.update({ ...this.current(id), phase: 'running', updatedAt: new Date().toISOString() })
      controller.signal.throwIfAborted()
      const outcome = await this.runner.run(id, controller.signal, async (sessionId) => {
        await this.update({ ...this.current(id), sessionId })
      })
      controller.signal.throwIfAborted()
      const followUp = (): boolean => outcome === 'awaiting-rules' && this.approvedDuringRun.has(id) && !controller.signal.aborted
      if (!followUp()) await this.update(outcome === 'awaiting-rules'
        ? { ...this.current(id), phase: 'blocked', error: 'Approve the library rules before organizing this document.' }
        : { ...this.current(id), phase: 'completed' })
      // Approval can arrive while the blocked record is being saved.
      if (followUp() && this.current(id).phase !== 'queued') {
        const { batchId } = this.current(id)
        await this.update({ id, phase: 'queued', ...batchId === undefined ? {} : { batchId } })
        controller.signal.throwIfAborted()
      }
    } catch (error) {
      await this.update({ ...this.current(id), phase: controller.signal.aborted ? 'interrupted' : 'failed',
        error: error instanceof Error ? error.message : String(error) })
    } finally {
      this.approvedDuringRun.delete(id)
      clearTimeout(timeout)
    }
  }

  private update(job: Omit<KnowledgeIngestion, 'updatedAt'> & { updatedAt?: string }): Promise<void> {
    const operation = this.writes.then(async () => {
      const next = new Map(this.jobs)
      next.set(job.id, { ...job, updatedAt: new Date().toISOString() })
      await this.store.saveIngestions([...next.values()])
      this.jobs = next
    })
    this.writes = operation.catch((_error: unknown) => {}) // The caller receives each persistence error; later writes may recover.
    return operation
  }

  private current(id: KnowledgeId): KnowledgeIngestion {
    const job = this.jobs.get(id)
    if (job === undefined) throw new Error('Knowledge organization job was not registered.')
    return job
  }
}
