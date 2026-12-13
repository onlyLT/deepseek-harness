/** Bounded text extraction from authorized originals; source bytes are never modified. */
import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import type { PDFDocumentProxy, PDFPageProxy, TextItem } from 'pdfjs-dist/types/src/display/api.js'
import type { ImageAttachmentLimits, ImageMediaType, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OfficeSourceKey, OfficeToPdfRequest, OfficeToPdfResult } from '@deepseek-ai/dsh-office-to-pdf/types'
import { cropOcrReview } from './ocr-crop.ts'
import { OcrDocument } from './ocr-layout.ts'
import type { LocalOcr } from './ocr-engine.ts'
import type { KnowledgeOcrPage, KnowledgeOcrSummary } from './types.ts'
import { extractWorkbook } from './workbook.ts'

/** Authorized bytes and deployment limits for one extraction operation. */
export interface ExtractRequest {
  readonly path: string
  readonly bytes: Uint8Array
  readonly maxBytes: number
  readonly maxChars: number
  readonly maxPages: number
  readonly minImagePagePercent: number
  readonly signal: AbortSignal
  readonly ocr?: LocalOcr
  readonly officeToPdf?: {
    /**
     * @param request - source identity and deferred byte read.
     * @param signal - extraction cancellation.
     * @returns caller-owned converted PDF bytes.
     */
    convert(request: OfficeToPdfRequest, signal?: AbortSignal): Promise<OfficeToPdfResult>
  }
}

/** Selectable text and formats that require visual recognition. */
export interface ExtractResult {
  readonly ocr?: KnowledgeOcrSummary
  readonly ocrPages?: readonly KnowledgeOcrPage[]
  readonly text: string
  readonly status: 'ready' | 'needs-ocr' | 'unsupported'
  readonly truncated: boolean
  readonly error?: string
}

const textExtensions = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.xml', '.yaml', '.yml', '.log'])
const legacyChineseExtensions = new Set(['.txt', '.csv', '.tsv'])
const unsupportedImages = new Set(['.tif', '.tiff', '.bmp', '.heic'])
const visualMediaTypes = new Map<string, ImageMediaType>([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'], ['webp', 'image/webp'],
])
const officeExtensions = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'])
const scanWarning = 'Pages without selectable text'
const imagePageWarning = 'Pages with substantial raster images'
const emptyPdfWarning = 'No selectable PDF text was found'
const hiddenElements = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'head'])
const blockElements = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul'])

function bounded(text: string, maxChars: number): { text: string; truncated: boolean } {
  let end = Math.min(text.length, maxChars)
  if (end < text.length && end > 0 && /[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end -= 1
  return { text: text.slice(0, end), truncated: text.length > end }
}

function decode(bytes: Uint8Array, extension: string): { text: string; error?: string } {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  const hasBom = encoding !== 'utf-8' || (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
  let text: string
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch (error) {
    if (hasBom || !legacyChineseExtensions.has(extension)) throw error
    text = new TextDecoder('gb18030', { fatal: true }).decode(bytes)
    if (!/\p{Script=Han}/u.test(text)) throw error
    return { text: text.replaceAll('\r\n', '\n'),
      error: 'Inferred GB18030 encoding. Verify the text against the original or upload a UTF-8 copy.' }
  }
  return { text: text.replaceAll('\r\n', '\n') }
}

function hasBinaryControls(text: string): boolean {
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (code < 32 && code !== 9 && code !== 10 && code !== 12 && code !== 13 || code >= 127 && code <= 159) return true
  }
  return false
}

function htmlText(html: string, maxChars: number): { text: string; truncated: boolean } {
  const stack: Array<DefaultTreeAdapterTypes.Node | string> = [parse(html)]
  let text = ''
  while (text.length <= maxChars) {
    const node = stack.pop()
    if (node === undefined) break
    if (typeof node === 'string') { text += node; continue }
    if ('value' in node) { text += node.value.slice(0, maxChars + 1 - text.length); continue }
    if ('tagName' in node) {
      if (hiddenElements.has(node.tagName) || node.attrs.some(attr => attr.name === 'hidden'
        || (attr.name === 'aria-hidden' && attr.value.toLowerCase() === 'true'))) continue
      if (node.tagName === 'td' || node.tagName === 'th') stack.push('\t')
      else if (blockElements.has(node.tagName)) { text += '\n'; stack.push('\n') }
    }
    if ('childNodes' in node) for (const child of node.childNodes.toReversed()) stack.push(child)
  }
  const result = bounded(text.replace(/[\t ]+\n/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim(), maxChars)
  return { text: result.text, truncated: result.truncated || stack.length > 0 || text.length > maxChars }
}

async function withPdf<T>(bytes: Uint8Array, signal: AbortSignal, use: (pdf: PDFDocumentProxy) => Promise<T>): Promise<T> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  signal.throwIfAborted()
  const resources = import.meta.resolve('pdfjs-dist/package.json')
  // PDF.js's Node reader requires filesystem paths with a trailing slash, including on Windows.
  const cMapUrl = `${fileURLToPath(new URL('cmaps', resources))}/`
  const standardFontDataUrl = `${fileURLToPath(new URL('standard_fonts', resources))}/`
  const task = getDocument({ data: Uint8Array.from(bytes), useWorkerFetch: false, disableFontFace: true,
    cMapUrl, cMapPacked: true, standardFontDataUrl, useSystemFonts: true, stopAtErrors: true, verbosity: 0 })
  let cleanup: Promise<void> | undefined
  const destroy = (): Promise<void> => { cleanup ??= task.destroy(); return cleanup }
  const onAbort = (): void => {
    // The operation awaits this same cleanup promise; the event dispatcher cannot await it.
    void Promise.allSettled([destroy()])
  }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    const pdf = await task.promise
    signal.throwIfAborted()
    return await use(pdf)
  } catch (error) {
    signal.throwIfAborted()
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
    await destroy()
  }
}

type PdfBox = [left: number, bottom: number, right: number, top: number]
type PdfMatrix = [a: number, b: number, c: number, d: number, e: number, f: number]

function boxArea([left, bottom, right, top]: PdfBox): number {
  return (right - left) * (top - bottom)
}

async function hasSubstantialRaster(page: PDFPageProxy, minImagePagePercent: number, signal: AbortSignal): Promise<boolean> {
  const { AnnotationMode, OPS, Util } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  signal.throwIfAborted()
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE })
  signal.throwIfAborted()
  const pageBox = page.view as PdfBox
  const minArea = boxArea(pageBox) * (minImagePagePercent / 100)
  let matrix: PdfMatrix = [1, 0, 0, 1, 0, 0]
  const saved: PdfMatrix[] = []
  // PDF image operators paint a unit square in the current transformation.
  function coversPage(imageMatrix: PdfMatrix): boolean {
    const [a, b, c, d] = imageMatrix
    if (Math.abs(a * d - b * c) < minArea) return false
    const bounds = [Infinity, Infinity, -Infinity, -Infinity]
    Util.axialAlignedBoundingBox([0, 0, 1, 1], imageMatrix, bounds)
    const clipped = Util.intersect(pageBox, bounds) as PdfBox | null
    return clipped !== null && boxArea(clipped) >= minArea
  }
  for (const [index, operation] of fnArray.entries()) {
    switch (operation) {
      case OPS.save:
      case OPS.paintFormXObjectBegin: {
        saved.push(matrix)
        if (operation === OPS.paintFormXObjectBegin) {
          const [formMatrix] = argsArray[index] as [PdfMatrix | null]
          if (formMatrix) matrix = Util.transform(matrix, formMatrix) as PdfMatrix
        }
        break
      }
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        matrix = saved.pop() ?? matrix
        break
      case OPS.transform:
        matrix = Util.transform(matrix, argsArray[index] as PdfMatrix) as PdfMatrix
        break
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
        if (coversPage(matrix)) return true
        break
    }
  }
  return false
}

async function pdfPageEvidence(
  pdf: PDFDocumentProxy, pageNumber: number, { signal, minImagePagePercent }: ExtractRequest, maxChars: number,
): Promise<{ text: string; visual?: 'missing-text' | 'image' }> {
  signal.throwIfAborted()
  const page = await pdf.getPage(pageNumber)
  try {
    const content = await page.getTextContent({ includeMarkedContent: false })
    signal.throwIfAborted()
    let body = ''
    // PDF.js returns only text items when marked content is disabled.
    for (const item of content.items as TextItem[]) {
      const value = body === '' ? item.str.trimStart() : item.str
      if (value === '' && body === '') continue
      body += (value + (item.hasEOL ? '\n' : ' ')).slice(0, maxChars + 1 - body.length)
      if (body.length > maxChars) break
    }
    const text = body.trim()
    if (text === '') return { text, visual: 'missing-text' }
    return await hasSubstantialRaster(page, minImagePagePercent, signal) ? { text, visual: 'image' } : { text }
  } finally { page.cleanup() }
}

function pdfText(bytes: Uint8Array, request: ExtractRequest): Promise<ExtractResult> {
  return withPdf(bytes, request.signal, async (pdf) => {
    if (request.ocr) {
      const ocr = new OcrDocument(request.ocr, request.signal, request.maxChars)
      const provider = request.ocr
      try {
        for (let n = 1; n <= Math.min(pdf.numPages, request.maxPages); n += 1) {
          const page = await pdfPageEvidence(pdf, n, request, request.maxChars)
          await ocr.add(n, page.text, page.visual === undefined ? undefined : async () => {
            const image = await renderPage(pdf, n, 'scan', { maxImagePixels: provider.pixels,
              maxImageDimension: Math.min(provider.pixels, 10_000) }, provider.dpi, request.signal)
            return image.data
          })
        }
        return ocr.result(pdf.numPages > request.maxPages)
      } finally { ocr.close() }
    }
    let text = ''
    let truncated = pdf.numPages > request.maxPages
    const blankPages: number[] = []
    const imagePages: number[] = []
    let lastPage: number | undefined
    let hasText = false
    for (let n = 1; n <= Math.min(pdf.numPages, request.maxPages); n += 1) {
      const { text: body, visual } = await pdfPageEvidence(pdf, n, request, request.maxChars)
      if (visual === 'missing-text') { blankPages.push(n); continue }
      if (visual === 'image') imagePages.push(n)
      hasText = true
      if (lastPage !== undefined) continue
      const label = `${text ? '\n\n' : ''}## Page ${n}\n\n`
      const next = bounded(body, Math.max(0, request.maxChars - text.length - label.length))
      if (next.text !== '') text += label + next.text
      if (next.truncated) { truncated = true; lastPage = n }
    }
    const skipped = pdf.numPages > request.maxPages
      ? `Pages ${request.maxPages + 1}–${pdf.numPages} were not inspected (maxPdfPages).` : undefined
    if (!hasText) return { text, status: 'needs-ocr', truncated,
      error: [`${emptyPdfWarning} within the extraction limits. Scanned pages require visual recognition.`, skipped].filter(Boolean).join(' ') }
    const warnings: string[] = []
    if (blankPages.length > 0) warnings.push(`${scanWarning} require visual recognition when scanned: ${blankPages.join(', ')}.`)
    if (imagePages.length > 0) warnings.push(`${imagePageWarning} require visual recognition alongside selectable text: ${imagePages.join(', ')}.`)
    if (lastPage !== undefined) warnings.push(`Text is incomplete from page ${lastPage} (maxTextCharacters).`)
    if (skipped !== undefined) warnings.push(skipped)
    return { text, status: text ? 'ready' : 'unsupported', truncated, ...warnings.length === 0 ? {} : { error: warnings.join(' ') } }
  })
}

function convertOffice(request: ExtractRequest, extension: OfficeToPdfRequest['extension'], officeToPdf: NonNullable<ExtractRequest['officeToPdf']>): Promise<OfficeToPdfResult> {
  const version = createHash('sha256').update(request.bytes).digest('hex')
  return officeToPdf.convert({
    extension, priority: 'foreground',
    source: { key: brandString<OfficeSourceKey>(JSON.stringify(['knowledge', request.path])), version,
      bytes: request.bytes.byteLength,
      read(signal, maxBytes) {
        return Promise.resolve().then(() => {
          signal.throwIfAborted()
          if (request.bytes.byteLength > maxBytes) throw new Error('Document exceeds the Office conversion byte reservation.')
          return { bytes: Uint8Array.from(request.bytes), version }
        })
      },
    },
  }, request.signal)
}

/**
 * Extract text without executing document scripts, macros, links, or embedded commands.
 * @param request - authorized source bytes, configured bounds, and optional Office converter.
 * @returns bounded text, with unsupported formats and OCR requirements recorded explicitly.
 * @throws Malformed text, PDF or XLSX, input beyond the byte limit, conversion failure, or caller cancellation.
 */
export async function extractDocument(request: ExtractRequest): Promise<ExtractResult> {
  request.signal.throwIfAborted()
  if (request.bytes.byteLength > request.maxBytes) throw new Error('Document exceeds the configured extraction byte limit.')
  const extension = extname(request.path).toLowerCase()
  if (textExtensions.has(extension) || extension === '.html' || extension === '.htm') {
    const { text, error } = decode(request.bytes, extension)
    if (hasBinaryControls(text)) return { text: '', status: 'unsupported', truncated: false,
      error: 'The file contains binary control characters. Export it as plain text.' }
    const result = extension === '.html' || extension === '.htm' ? htmlText(text, request.maxChars) : bounded(text, request.maxChars)
    if (!/[^\s\p{Cf}]/u.test(result.text)) return { text: '', status: 'unsupported', truncated: result.truncated,
      error: 'No visible text was found within the extraction limits. Check the original and upload a readable copy.' }
    return { ...result, status: 'ready', ...(error === undefined ? {} : { error }) }
  }
  if (extension === '.pdf') return pdfText(request.bytes, request)
  if (extension === '.xlsx' && request.bytes[0] === 0x50 && request.bytes[1] === 0x4b) return extractWorkbook(request)
  if (officeExtensions.has(extension.slice(1))) {
    if (!request.officeToPdf) return { text: '', status: 'unsupported', truncated: false,
      error: 'Office extraction requires the configured Office-to-PDF provider.' }
    const converted = await convertOffice(request, extension.slice(1) as OfficeToPdfRequest['extension'], request.officeToPdf)
    request.signal.throwIfAborted()
    return pdfText(converted.pdf, request)
  }
  if (request.ocr && visualMediaTypes.has(extension.slice(1))) {
    const ocr = new OcrDocument(request.ocr, request.signal, request.maxChars)
    try {
      await ocr.add(1, '', async () => request.bytes)
      return ocr.result(false)
    } finally { ocr.close() }
  }
  if (visualMediaTypes.has(extension.slice(1))) return { text: '', status: 'needs-ocr', truncated: false,
    error: 'Image originals are preserved. Visual recognition is required to read supported raster images.' }
  if (unsupportedImages.has(extension)) return { text: '', status: 'unsupported', truncated: false,
    error: 'Visual recognition cannot open this image format. Upload a PDF, PNG, JPEG, GIF or WebP copy.' }
  if (extension === '.ofd' || extension === '.wps') return { text: '', status: 'unsupported', truncated: false,
    error: `No ${extension} reader is available. Export a searchable PDF and upload it alongside the original.` }
  return { text: '', status: 'unsupported', truncated: false,
    error: 'This file format is preserved but has no configured text extractor.' }
}

/**
 * Check whether an indexed source needs visual input alongside any extracted text.
 * @param document - indexed source metadata, with its latest extraction diagnostic when available.
 * @returns whether automatic organization can open the image or render scanned pages.
 */
export function needsVisualSource(document: { extension: string; error?: string; ocr?: KnowledgeOcrSummary }): boolean {
  if (document.ocr) return document.ocr.vision
  return visualMediaTypes.has(document.extension) || (
    (document.extension === 'pdf' || officeExtensions.has(document.extension)) &&
    (document.error?.startsWith(scanWarning) === true || document.error?.startsWith(emptyPdfWarning) === true
      || document.error?.startsWith(imagePageWarning) === true))
}

/** Visual pages opened for the lifetime of a single organization task. */
export interface VisualSource {
  /** One-based pages that require recognition. A standalone image counts as page one. */
  readonly pages: readonly number[]
  /**
   * @param page - one of the available page numbers.
   * @param signal - cancellation for rendering.
   * @returns encoded raster for attachment admission.
   */
  image(page: number, signal: AbortSignal): Promise<SaveImageAttachment>
}

interface PdfSurface {
  canvas: HTMLCanvasElement & { toBuffer(format: 'image/png'): Buffer }
}

async function renderPage(
  pdf: PDFDocumentProxy, number: number, name: string, limits: Pick<ImageAttachmentLimits, 'maxImagePixels' | 'maxImageDimension'>, dpi: number, signal: AbortSignal,
): Promise<SaveImageAttachment> {
  signal.throwIfAborted()
  const page = await pdf.getPage(number)
  // PDF.js exposes the Node factory through the same proxy as the browser factory.
  const factory = pdf.canvasFactory as { create(width: number, height: number): PdfSurface; destroy(surface: PdfSurface): void }
  let surface: PdfSurface | undefined
  try {
    signal.throwIfAborted()
    const { width, height } = page.getViewport({ scale: 1 })
    const scale = Math.min(dpi / 72, limits.maxImageDimension / Math.max(width, height),
      Math.sqrt(limits.maxImagePixels / (width * height)))
    const viewport = page.getViewport({ scale })
    surface = factory.create(Math.max(1, Math.floor(viewport.width)), Math.max(1, Math.floor(viewport.height)))
    const render = page.render({ canvas: surface.canvas, viewport })
    const abort = () => { render.cancel() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      await render.promise
      signal.throwIfAborted()
      return { mediaType: 'image/png', data: surface.canvas.toBuffer('image/png'), name: `${name} · ${number}.png` }
    } catch (error) {
      signal.throwIfAborted()
      throw error
    } finally { signal.removeEventListener('abort', abort) }
  } finally {
    if (surface !== undefined) factory.destroy(surface)
    page.cleanup()
  }
}

/**
 * Open a bounded source for on-demand rendering with the same local PDF path as text extraction.
 * @param request - authorized bytes, conversion provider and job cancellation.
 * @param displayName - original name used only in attachment labels.
 * @param limits - existing attachment pixel and dimension limits.
 * @param dpi - preferred PDF raster resolution.
 * @param use - owner of the visual source, which closes when the callback settles.
 * @param review - recognition evidence limiting visual review to unresolved pages.
 * @returns callback result.
 */
export async function withVisualSource<T>(
  request: ExtractRequest, displayName: string, limits: ImageAttachmentLimits, dpi: number, use: (source: VisualSource) => Promise<T>,
  review?: readonly KnowledgeOcrPage[],
): Promise<T> {
  request.signal.throwIfAborted()
  if (request.bytes.byteLength > request.maxBytes) throw new Error('Document exceeds the configured extraction byte limit.')
  const extension = extname(request.path).slice(1).toLowerCase()
  const selected = review?.filter(p => p.issue !== undefined)
  const inspect = (source: VisualSource): Promise<T> => {
    if (!selected) return use(source)
    if (!selected.length || selected.some(p => !source.pages.includes(p.page))) throw new Error('Review pages changed. Parse the original again.')
    return use({ pages: selected.map(p => p.page), image: async (number, signal) => {
      const page = selected.find(p => p.page === number)
      if (!page) throw new Error('Page is not selected for OCR review.')
      const input = await source.image(number, signal)
      if (page.issue !== 'uncertain') return input
      return cropOcrReview(input, page, signal)
    } })
  }
  const mediaType = visualMediaTypes.get(extension)
  if (mediaType !== undefined) return inspect({ pages: [1], image: (_page, signal) => {
    signal.throwIfAborted()
    return Promise.resolve({ mediaType, data: request.bytes, name: displayName })
  } })
  let bytes = request.bytes
  if (extension !== 'pdf') {
    const office = request.officeToPdf
    if (!officeExtensions.has(extension) || office === undefined) throw new Error('No visual reader is available for this file format.')
    bytes = (await convertOffice(request, extension as OfficeToPdfRequest['extension'], office)).pdf
  }
  return withPdf(bytes, request.signal, async (pdf) => {
    const pages: number[] = []
    if (pdf.numPages > request.maxPages) throw new Error('Scanned PDF exceeds maxPdfPages; increase the configured limit before retrying.')
    for (let n = 1; n <= pdf.numPages; n += 1) {
      if ((await pdfPageEvidence(pdf, n, request, 1)).visual !== undefined) pages.push(n)
    }
    return inspect({ pages, image: (page, signal) => renderPage(pdf, page, displayName, limits, dpi, signal) })
  })
}
