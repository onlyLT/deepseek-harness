/** Skill-manager view state and calls to the Host's user-home operations. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ManagedSkill, ManagedSkillCatalog, SkillUpload } from '@deepseek-ai/dsh-plugin-manager/types'

/** Interaction state; skill metadata is refreshed after every committed mutation. */
interface SkillsState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  catalog: ManagedSkillCatalog | null
  busy: boolean
  failure: { reason: string; diagnostic: string } | null
  selected: ManagedSkill | null
  content: string | null
  confirm: ManagedSkill | null
  uploaded: string | null
}

/** Injected callbacks and the observable bound by the slot renderer. */
export interface SkillsFace {
  hooks: { skills: SnapshotStore<SkillsState> }
  ensureSkills: () => void
  refreshSkills: () => void
  uploadSkill: (upload: SkillUpload) => void
  previewSkill: (skill: ManagedSkill) => void
  closeSkill: () => void
  toggleSkill: (skill: ManagedSkill) => void
  askRemoveSkill: (skill: ManagedSkill) => void
  cancelRemoveSkill: () => void
  confirmRemoveSkill: () => void
}

type Answer<T> = { ok: true; value: T } | { ok: false; error: { message: string; details?: unknown } }

function valueOf<T>(answer: Answer<T>): T {
  if (!answer.ok) throw Object.assign(new Error(answer.error.message), { details: answer.error.details })
  return answer.value
}

/** Own the manager's reads and mutation feedback until its plugin is disposed. */
export class SkillsController {
  private readonly store = createSnapshotStore<SkillsState>({
    status: 'idle', catalog: null, busy: false, failure: null, selected: null, content: null, confirm: null, uploaded: null,
  })
  private disposed = false
  private reading: Promise<void> | undefined
  private rerun = false
  private previewGeneration = 0

  /** @param ctx - browser context with the plugin-manager Remote. */
  constructor(private readonly ctx: Context) {}

  /** Stop publishing and invalidate outstanding previews. */
  dispose(): void { this.disposed = true; this.previewGeneration += 1 }

  /**
   * Bind this controller's observable and callbacks to one slot.
   * @returns JSON data callbacks plus the renderer-owned hook source.
   */
  inject(): SkillsFace {
    return {
      hooks: { skills: this.store },
      ensureSkills: () => { if (this.store.getSnapshot().status === 'idle') void this.load() },
      refreshSkills: () => { this.patch({ failure: null }); void this.load() },
      uploadSkill: (upload) => { void this.mutate(async () => {
        const skill = valueOf(await this.ctx.remote.pluginManager.uploadSkill(upload))
        this.patch({ uploaded: skill.name })
      }) },
      previewSkill: (skill) => { void this.preview(skill) },
      closeSkill: () => { this.previewGeneration += 1; this.patch({ selected: null, content: null }) },
      toggleSkill: (skill) => { void this.mutate(async () => {
        valueOf(await this.ctx.remote.pluginManager.setSkillEnabled(skill.name, !skill.enabled))
      }) },
      askRemoveSkill: (skill) => { if (skill.managed) this.patch({ confirm: skill }) },
      cancelRemoveSkill: () => { if (!this.store.getSnapshot().busy) this.patch({ confirm: null }) },
      confirmRemoveSkill: () => {
        const skill = this.store.getSnapshot().confirm
        if (skill !== null) void this.mutate(async () => {
          valueOf(await this.ctx.remote.pluginManager.removeSkill(skill.name, skill.enabled))
          this.patch({ confirm: null, selected: null, content: null })
        })
      },
    }
  }

  /** Refresh an already-rendered manager after a Host change or reconnection. */
  refreshIfLoaded(): void { if (this.store.getSnapshot().status !== 'idle') void this.load() }

  private load(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.reading !== undefined) { this.rerun = true; return this.reading }
    this.reading = Promise.resolve().then(() => this.read())
    return this.reading
  }

  private async read(): Promise<void> {
    try {
      do {
        this.rerun = false
        if (this.store.getSnapshot().catalog === null) this.patch({ status: 'loading' })
        try {
          const catalog = valueOf(await this.ctx.remote.pluginManager.listSkills())
          this.patch({ status: 'ready', catalog })
        } catch (error) { this.patch({ status: 'error' }); this.fail(error) }
      } while (this.shouldRerun())
    } finally { this.reading = undefined }
  }

  private shouldRerun(): boolean { return this.rerun && !this.disposed }

  private async mutate(operation: () => Promise<void>): Promise<void> {
    if (this.disposed || this.store.getSnapshot().busy) return
    this.patch({ busy: true, failure: null, uploaded: null })
    try { await operation(); await this.load() }
    catch (error) { this.fail(error) }
    finally { this.patch({ busy: false }) }
  }

  private async preview(skill: ManagedSkill): Promise<void> {
    const generation = ++this.previewGeneration
    this.patch({ selected: skill, content: null, failure: null })
    try {
      const content = valueOf(await this.ctx.remote.pluginManager.readSkill(skill.name, skill.managed ? skill.enabled : undefined))
      if (generation === this.previewGeneration) this.patch({ content })
    } catch (error) { if (generation === this.previewGeneration) this.fail(error) }
  }

  private fail(error: unknown): void {
    const failure = error as { message?: string; details?: { reason?: string } } | null
    this.patch({ failure: { reason: failure?.details?.reason ?? 'unknown', diagnostic: failure?.message ?? String(error) } })
  }

  private patch(next: Partial<SkillsState>): void {
    if (!this.disposed) this.store.set({ ...this.store.getSnapshot(), ...next })
  }
}
