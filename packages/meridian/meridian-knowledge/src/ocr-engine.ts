/** Local workers share a model within one document and never receive paths to source documents. */
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { Config } from './index.ts'

/** Upper bound of the OCR evidence array in one durable document. */
export const MAX_OCR_BLOCKS = 40_000
const maxReply = 4 * 1024 * 1024
const dimension = z.number().int().min(1).max(100_000)
const coordinate = z.number().int().min(0).max(100_000)
const pageSchema = z.object({
  width: dimension, height: dimension,
  blocks: z.array(z.object({
    x: coordinate, y: coordinate, width: dimension, height: dimension,
    text: z.string().trim().min(1).max(8192), confidence: z.number().min(0).max(1).optional(),
  })).max(MAX_OCR_BLOCKS),
})
/** A recognized raster and its text blocks in source pixel coordinates. */
export type OcrInputPage = z.infer<typeof pageSchema>
/** A private worker that recognizes the pages of one original in sequence. */
export interface OcrSession {
  /** Recognize one bounded raster, returning coordinates in source pixels. */
  read(image: Uint8Array): Promise<OcrInputPage>
  /** End the worker even if extraction fails or is cancelled. */
  close(): void
}

/** A local OCR provider with the configured limits for recognizing each original. */
export interface LocalOcr {
  readonly engine: 'windows' | 'paddle' | 'rapid'
  readonly threshold: number
  readonly pixels: number
  readonly pages: number
  readonly dpi: number
  readonly vision: boolean
  readonly timeout: number
  /** Allocate a private, sequential worker for one document. */
  start(signal: AbortSignal): Promise<OcrSession>
}

interface Launch {
  readonly executable: string
  readonly args: readonly string[]
  readonly engine: LocalOcr['engine']
}

function resolveWorker(config: Config, windowsFallback = false): Launch | undefined {
  const dir = dirname(fileURLToPath(import.meta.url))
  const root = dirname(basename(dir) === 'types' ? dirname(dir) : dir)
  const limits = [String(config.ocrMaxPixels), String(MAX_OCR_BLOCKS)]
  if (config.ocrEngine === 'off') return
  const installed = join(root, 'lib', 'ocr', 'rapid-python.txt')
  if (config.ocrEngine === 'rapid' || (config.ocrEngine === 'auto' && !windowsFallback && (config.ocrPython || existsSync(installed)))) {
    const executable = config.ocrPython ?? (existsSync(installed) ? readFileSync(installed, 'utf8').trim() : '')
    if (!isAbsolute(executable)) throw new Error('Set an absolute ocrPython path for RapidOCR.')
    return { executable, args: ['-I', '-u', join(root, 'ocr', 'paddle_worker.py'), '--rapid', ...limits], engine: 'rapid' }
  }
  if (config.ocrEngine === 'paddle') {
    const { ocrPython, ocrModelRoot } = config
    if (!ocrPython || !isAbsolute(ocrPython) || !ocrModelRoot || !isAbsolute(ocrModelRoot)) {
      throw new Error('Set absolute ocrPython and ocrModelRoot paths for offline PaddleOCR.')
    }
    return { executable: ocrPython, args: ['-I', '-u', join(root, 'ocr', 'paddle_worker.py'), ocrModelRoot, ...limits], engine: 'paddle' }
  }
  const executable = join(root, 'lib', 'ocr', 'WindowsOcr.exe')
  if (process.platform !== 'win32' || !existsSync(executable)) {
    if (config.ocrEngine === 'windows') throw new Error('Build the Windows OCR worker with node ocr/build-windows.mjs on Windows.')
    return
  }
  return { executable, args: [config.ocrLanguage, ...limits], engine: 'windows' }
}

class Worker implements OcrSession {
  private readonly child: ChildProcessByStdio<Writable, Readable, null>
  private pending: { resolve: (value: string) => void; reject: (error: Error) => void } | undefined
  private closed = false
  private buffer = ''
  private readonly abort = (): void => { this.close() }

  constructor(private readonly launch: Launch, private readonly signal: AbortSignal, private readonly pixels: number) {
    signal.throwIfAborted()
    const env: NodeJS.ProcessEnv = {}
    for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'LANG', 'LD_LIBRARY_PATH']) {
      if (process.env[key] !== undefined) env[key] = process.env[key]
    }
    this.child = spawn(launch.executable, launch.args, { env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    signal.addEventListener('abort', this.abort, { once: true })
    this.child.on('error', this.abort)
    this.child.on('exit', this.abort)
    this.child.stdin.on('error', this.abort)
    this.child.stdout.on('error', this.abort)
    this.child.stdout.setEncoding('utf8')
    this.child.stdout.on('data', (part: string) => {
      this.buffer += part
      const end = this.buffer.indexOf('\n')
      if (!this.pending || this.buffer.length > maxReply || (end !== -1 && end !== this.buffer.length - 1)) return this.close()
      if (end < 0) return
      this.pending.resolve(this.buffer.trimEnd())
      this.pending = undefined
      this.buffer = ''
    })
  }

  private async receive(data?: Uint8Array): Promise<string> {
    if (this.closed || this.pending) throw new Error('OCR worker is unavailable.')
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject }
      if (data) this.child.stdin.write(Buffer.from(data).toString('base64') + '\n')
    })
  }

  async ready(): Promise<this> {
    try {
      if (await this.receive() !== 'ready') throw new Error('Unexpected OCR startup message.')
      return this
    } catch (error) { this.close(); throw error }
  }

  async read(data: Uint8Array): Promise<OcrInputPage> {
    const response = await this.receive(data)
    if (response === 'failed') throw new Error('The local OCR engine could not decode this page.')
    const page = pageSchema.parse(JSON.parse(response) as unknown)
    if (page.width * page.height > this.pixels || page.blocks.some(b =>
      b.x + b.width > page.width || b.y + b.height > page.height ||
      (this.launch.engine !== 'windows' && b.confidence === undefined))) throw new Error('Invalid OCR coordinates or scores.')
    return page
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.signal.removeEventListener('abort', this.abort)
    this.pending?.reject(new Error('OCR worker stopped.'))
    this.pending = undefined
    this.child.stdin.destroy()
    this.child.stdout.destroy()
    if (this.child.exitCode === null) this.child.kill()
  }
}

/**
 * Probe availability once at service startup. Explicit deployment errors fail before admitting uploads.
 * @param config - OCR engine, time, page and image limits.
 * @param signal - lifetime of the knowledge service.
 * @returns a local recognizer or no provider when automatic detection is unavailable.
 */
export async function openLocalOcr(config: Config, signal: AbortSignal): Promise<LocalOcr | undefined> {
  const launch = resolveWorker(config)
  if (!launch) return
  const engine = await probeWorker(launch, config, signal)
  if (engine || config.ocrEngine !== 'auto' || launch.engine === 'windows') return engine
  const fallback = resolveWorker(config, true)
  return fallback && probeWorker(fallback, config, signal)
}

const loaded = new Set<string>()

async function probeWorker(launch: Launch, config: Config, signal: AbortSignal): Promise<LocalOcr | undefined> {
  const start = (s: AbortSignal) => new Worker(launch, s, config.ocrMaxPixels).ready()
  try {
    signal.throwIfAborted()
    const key = JSON.stringify(launch)
    if (!loaded.has(key)) {
      const worker = await start(AbortSignal.any([signal, AbortSignal.timeout(config.ocrTimeoutMs)]))
      worker.close()
      loaded.add(key)
    }
  } catch (error) {
    signal.throwIfAborted()
    if (config.ocrEngine === 'auto') return
    throw new Error('Local OCR startup failed. Check the Windows language pack or the offline PaddleOCR environment and models.', { cause: error })
  }
  return { engine: launch.engine, pixels: config.ocrMaxPixels, pages: config.ocrMaxPages, dpi: config.pdfVisionDpi,
    threshold: config.ocrMinConfidence / 100, vision: config.ocrVisionReview, timeout: config.ocrTimeoutMs, start }
}
