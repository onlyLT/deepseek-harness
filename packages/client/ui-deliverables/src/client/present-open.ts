/** Delivery downloads and native-file actions share pending state and plugin-owned cancellation. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { changedFileUrl } from '../changes.ts'
import { presentedDownloadUrl, presentedFileUrl, PRESENT_HOST_PATH, isPresentedHost, type PresentedAction, type PresentedHost } from '../presented.ts'

/** State of the latest explicit download or native action for one file. */
export type PresentedOpenPhase = 'opening' | 'opened' | 'revealing' | 'revealed' | 'error' | 'revealError' | 'nativeUnavailable'
  | 'downloading' | 'downloaded' | 'downloadError' | 'downloadTooLarge'

/** One browser plugin's file-action requests, cancelled when that plugin is disposed. */
export class PresentedOpenController {
  /** File action URLs key the state across Sessions, turns, and both clickable surfaces. */
  readonly state = createSnapshotStore<Record<string, PresentedOpenPhase | undefined>>({})
  /** Native destination metadata, or a retryable read failure. */
  readonly host = createSnapshotStore<PresentedHost | 'error' | null>(null)
  private loading: Promise<void> | undefined
  private metadata = new AbortController()
  private readonly lifetime = new AbortController()
  private readonly pending = new Set<Promise<void>>()

  /**
   * Open a declared file once while a request for the same coordinates is pending.
   * Failures remain visible on the card and a later gesture retries them.
   * @param sessionId - viewed Session, including a fork's own identity.
   * @param seq - durable delivery event sequence.
   * @param index - original file index within that event.
   * @param action - default application open or file-manager reveal.
   * @returns after the Host acknowledges opening or the error state is published.
   */
  open(sessionId: SessionId, seq: number, index: number, action: PresentedAction = 'open'): Promise<void> {
    return this.openUrl(presentedFileUrl(sessionId, seq, index), action)
  }

  /**
   * Open one recorded changed file in the Host's default application.
   * @param sessionId - viewed Session.
   * @param seq - durable workspace/changes event sequence.
   * @param index - original file index within that event.
   * @returns after the Host acknowledges opening or the error state is published.
   */
  openChanged(sessionId: SessionId, seq: number, index: number): Promise<void> {
    return this.openUrl(changedFileUrl(sessionId, seq, index), 'open')
  }

  /**
   * Save a declared file's current bytes through the browser, without a Host desktop.
   * @param sessionId - viewed Session.
   * @param seq - delivery event sequence.
   * @param index - original file index in the event.
   * @param name - filename offered to the browser download manager.
   * @returns after the browser receives the file or a retryable error is published.
   */
  download(sessionId: SessionId, seq: number, index: number, name: string): Promise<void> {
    const key = presentedFileUrl(sessionId, seq, index)
    return this.perform(key, 'downloading', () => this.requestDownload(key, presentedDownloadUrl(sessionId, seq, index), name))
  }

  private openUrl(url: string, action: PresentedAction): Promise<void> {
    return this.perform(url, action === 'open' ? 'opening' : 'revealing', () => this.request(url, action))
  }

  private async perform(url: string, starting: PresentedOpenPhase, request: () => Promise<void>): Promise<void> {
    const phase = this.state.getSnapshot()[url]
    if (this.lifetime.signal.aborted || phase === 'opening' || phase === 'revealing' || phase === 'downloading') return
    this.state.update((state) => { state[url] = starting })
    const task = request()
    this.pending.add(task)
    try {
      await task
    } finally {
      this.pending.delete(task)
    }
  }

  /**
   * Read the serving desktop metadata, coalescing concurrent reads; a later call retries failure.
   * @returns after metadata or a retryable error is published.
   */
  async loadHost(): Promise<void> {
    if (this.lifetime.signal.aborted) return
    if (this.loading !== undefined) return this.loading
    this.host.set(null)
    const task = this.readHost(AbortSignal.any([this.lifetime.signal, this.metadata.signal]))
    this.loading = task
    this.pending.add(task)
    try { await task }
    finally {
      if (this.loading === task) this.loading = undefined
      this.pending.delete(task)
    }
  }

  /** Invalidate desktop metadata on connection replacement; mounted cards request the new Host. */
  resetHost(): void {
    const wasLoading = this.loading !== undefined
    this.metadata.abort()
    this.metadata = new AbortController()
    this.loading = undefined
    this.host.set(null)
    if (wasLoading) void this.loadHost()
  }

  private async readHost(signal: AbortSignal): Promise<void> {
    let host: PresentedHost | 'error' = 'error'
    try {
      const response = await fetch(PRESENT_HOST_PATH, { signal })
      if (response.ok) {
        const value: unknown = await response.json()
        if (isPresentedHost(value)) host = value
      }
    } catch {
      host = 'error'
    }
    if (!signal.aborted) this.host.set(host)
  }

  /** Cancel outstanding requests and wait until no request can publish state. */
  async dispose(): Promise<void> {
    this.lifetime.abort()
    await Promise.all(this.pending)
  }

  private async requestDownload(key: string, url: string, name: string): Promise<void> {
    let phase: PresentedOpenPhase = 'downloadError'
    try {
      const response = await fetch(url, { signal: this.lifetime.signal })
      if (response.ok) {
        const blob = await response.blob()
        this.lifetime.signal.throwIfAborted()
        const objectUrl = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        try {
          anchor.href = objectUrl
          anchor.download = name
          document.body.append(anchor)
          anchor.click()
          phase = 'downloaded'
        } finally {
          anchor.remove()
          URL.revokeObjectURL(objectUrl)
        }
      } else if (response.status === 413) phase = 'downloadTooLarge'
    } catch (_error: unknown) {
      // Read and browser-save failures leave the file available for another gesture.
      phase = 'downloadError'
    }
    if (!this.lifetime.signal.aborted) this.state.update((state) => { state[key] = phase })
  }

  private async request(url: string, action: PresentedAction): Promise<void> {
    const failure = action === 'open' ? 'error' : 'revealError'
    let phase: PresentedOpenPhase = action === 'open' ? 'opened' : 'revealed'
    try {
      const response = await fetch(action === 'open' ? url : `${url}&action=reveal`, { method: 'POST', signal: this.lifetime.signal })
      if (!response.ok) phase = response.status === 422 ? 'nativeUnavailable' : failure
    } catch {
      // Transport failures share the retryable card state with Host open failures.
      phase = failure
    }
    if (!this.lifetime.signal.aborted) this.state.update((state) => { state[url] = phase })
  }
}
