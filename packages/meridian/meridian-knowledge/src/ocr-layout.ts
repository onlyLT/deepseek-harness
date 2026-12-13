/** Assemble native and recognized text in page order, retaining character offsets and image coordinates. */
import { MAX_OCR_BLOCKS, type LocalOcr, type OcrInputPage, type OcrSession } from './ocr-engine.ts'
import type { KnowledgeOcrBlock, KnowledgeOcrPage, KnowledgeOcrSummary } from './types.ts'

type Word = OcrInputPage['blocks'][number]
interface Row { cy: number; height: number; words: Word[] }
interface Cell extends Word { suspect: boolean }

function layout(data: OcrInputPage, threshold: number): Cell[][] {
  const rows: Row[] = []
  for (const word of data.blocks.slice().sort((a, b) => (a.y + a.height / 2) - (b.y + b.height / 2))) {
    const cy = word.y + word.height / 2
    const row = rows.at(-1)
    if (row && cy - row.cy <= Math.max(row.height, word.height) * 0.48) row.words.push(word)
    else rows.push({ cy, height: word.height, words: [word] })
  }
  return rows.map((row) => {
    const cells: Cell[] = []
    for (const word of row.words.sort((a,b) => a.x - b.x)) {
      const text = word.text.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim()
      if (!text) continue
      const suspect = (word.confidence !== undefined && word.confidence < threshold) || /[\uFFFD\u25A1]/u.test(text)
      const prev = cells.at(-1)
      const gap = prev ? word.x - (prev.x + prev.width) : 0
      if (!prev || gap > Math.max(word.height, prev.height) * 1.25) {
        cells.push({ ...word, text, suspect })
        continue
      }
      const space = /[a-z]$/iu.test(prev.text) && /^[a-z]/iu.test(text) && gap > word.height * 0.1
      prev.text += (space ? ' ' : '') + text
      prev.width = Math.max(prev.width, word.x + word.width - prev.x)
      const bottom = Math.max(prev.y + prev.height, word.y + word.height)
      prev.y = Math.min(prev.y, word.y)
      prev.height = bottom - prev.y
      if (word.confidence !== undefined) prev.confidence = Math.min(prev.confidence ?? 1, word.confidence)
      prev.suspect ||= suspect
    }
    for (const cell of cells) cell.suspect ||= /\d[OlI]\d|[0-9][,.，](?:元|万元|亿元)/u.test(cell.text)
    return cells
  }).filter(row => row.length > 0)
}

function aligned(a: Cell[] | undefined, b: Cell[]): boolean {
  if (!a || a.length < 2 || b.length < 2) return false
  const left = a[0]
  const right = b[0]
  if (!left || !right) return false
  return Math.abs(left.x - right.x) < Math.max(left.height, right.height) * 2
    && Math.abs(left.y - right.y) < Math.max(left.height, right.height) * 4
}

function canonical(text: string): string { return text.normalize('NFKC').replace(/\s+/gu, '') }

/** Limit recognition to the local OCR budget independently of native extraction. */
export class OcrDocument {
  private worker: OcrSession | undefined
  private readonly signal: AbortSignal
  private readonly pages: KnowledgeOcrPage[] = []
  private count = 0
  private unscored = false
  private stopped = false
  private skipped = false
  private truncated = false
  private readonly timer: AbortSignal
  private text = ''

  constructor(private readonly engine: LocalOcr, private readonly parent: AbortSignal, private readonly maxChars: number) {
    this.timer = AbortSignal.timeout(engine.timeout)
    this.signal = AbortSignal.any([parent, this.timer])
  }

  /** Release the active worker when a PDF closes or a task is cancelled. */
  close(): void { this.worker?.close() }

  private append(value: string): boolean {
    if (this.text.length + value.length > this.maxChars) {
      this.truncated = true
      return false
    }
    this.text += value
    return true
  }

  /**
   * Add available text and review evidence for one page of the original.
   * @param page - one-based original page.
   * @param native - selectable text, which always takes precedence over OCR.
   * @param raster - lazy renderer for missing or mixed text only.
   */
  async add(page: number, native: string, raster?: () => Promise<Uint8Array>): Promise<void> {
    this.parent.throwIfAborted()
    if (this.truncated) return
    const label = (this.text ? '\n\n' : '') + '## Page ' + String(page) + '\n\n'
    if (native && !this.append(label + native)) {
      const end = this.maxChars - this.text.length - label.length
      if (end > 0) this.append(label + native.slice(0,end).replace(/[\uD800-\uDBFF]$/u,''))
      return
    }
    if (!raster) return
    if (this.pages.length >= this.engine.pages || this.stopped || this.count >= MAX_OCR_BLOCKS) { this.skipped = true; return }
    let result: OcrInputPage
    try {
      this.signal.throwIfAborted()
      this.worker ??= await this.engine.start(this.signal)
      result = await this.worker.read(await raster())
      this.signal.throwIfAborted()
    } catch {
      this.parent.throwIfAborted()
      this.stopped = this.signal.aborted || !this.worker
      this.pages.push({ page, width: 0, height: 0, blocks: [], tableRows: 0, issue: 'failed' })
      return
    }
    const rows = layout(result, this.engine.threshold)
    const original = canonical(native)
    const blocks: KnowledgeOcrBlock[] = []
    let tableRows = 0
    let uncertain = false
    for (const [i, row] of rows.entries()) {
      if (original && original.includes(canonical(row.map(c => c.text).join('')))) continue
      const adjacent = [rows[i - 1], rows[i + 1]].filter(r => aligned(r, row))
      const table = adjacent.length > 0
      const irregular = adjacent.some(r => r?.length !== row.length)
      if (table) tableRows += 1
      for (const [j, cell] of row.entries()) {
        if (this.count >= MAX_OCR_BLOCKS) { this.skipped = true; break }
        const prefix = j > 0 ? (table ? ' | ' : '  ') : blocks.length > 0 || native ? '\n' : label
        const start = this.text.length + prefix.length
        if (!this.append(prefix + cell.text)) break
        const { x, y, width, height, confidence } = cell
        const suspect = cell.suspect || irregular
        this.unscored ||= confidence === undefined
        uncertain ||= suspect
        blocks.push({ start, end: this.text.length, x, y, width, height,
          ...(table ? { tableRow: tableRows, tableColumn: j + 1 } : {}),
          ...(confidence === undefined ? {} : { confidence }), ...(suspect ? { suspect: true } : {}) })
        this.count += 1
      }
      if (this.truncated || this.skipped) break
    }
    this.pages.push({ page, width: result.width, height: result.height, blocks, tableRows,
      ...(this.truncated || this.skipped ? { issue: 'limit' as const } : rows.length === 0 ? { issue: 'empty' as const }
        : uncertain ? { issue: 'uncertain' as const } : {}) })
  }

  /**
   * Package the extracted text and review evidence for the original.
   * @param incomplete - whether the caller stopped before all pages were available.
   * @returns searchable text, quality status and durable evidence for recognized spans.
   */
  result(incomplete: boolean): {
    text: string
    truncated: boolean
    status: 'ready' | 'needs-ocr' | 'unsupported'
    error?: string
    ocr?: KnowledgeOcrSummary
    ocrPages?: readonly KnowledgeOcrPage[]
  } {
    const truncated = incomplete || this.truncated || this.skipped || (this.timer.aborted && this.pages.length > 0)
    const review = this.pages.filter(p => p.issue)
    const warnings = [
      ...(review.length ? ['OCR requires review on pages ' + review.map(p => p.page).join(', ') + '.'] : []),
      ...(truncated ? ['Extraction incomplete. Check page, time, block and text limits.'] : []),
    ]
    const ocr: KnowledgeOcrSummary = { engine: this.engine.engine, pages: this.pages.length, reviewPages: review.length,
      unscored: this.unscored, vision: this.engine.vision && !truncated && review.length > 0 }
    return { text: this.text, truncated, status: this.text ? 'ready' : this.pages.length ? 'needs-ocr' : 'unsupported',
      ...(this.pages.length ? { ocr, ocrPages: this.pages } : {}),
      ...(warnings.length ? { error: warnings.join(' ') } : {}) }
  }
}
