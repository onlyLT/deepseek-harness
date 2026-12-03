/** Bounded text extraction from authorized originals; source bytes are never modified. */
import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import type { TextItem } from 'pdfjs-dist/types/src/display/api.js'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OfficeSourceKey, OfficeToPdfRequest, OfficeToPdfResult } from '@deepseek-ai/dsh-office-to-pdf/types'

/** Authorized bytes and deployment limits for one extraction operation. */
export interface ExtractRequest {
  readonly path: string
  readonly bytes: Uint8Array
  readonly maxBytes: number
  readonly maxChars: number
  readonly maxPages: number
  readonly signal: AbortSignal
  readonly officeToPdf?: {
    /**
     * @param request - source identity and deferred byte read.
     * @param signal - extraction cancellation.
     * @returns caller-owned converted PDF bytes.
     */
    convert(request: OfficeToPdfRequest, signal?: AbortSignal): Promise<OfficeToPdfResult>
  }
}

/** Selectable text and explicit limitations; OCR is never inferred from a successful file read. */
export interface ExtractResult {
  readonly text: string
  readonly status: 'ready' | 'needs-ocr' | 'unsupported'
  readonly truncated: boolean
  readonly error?: string
}

const textExtensions = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.xml', '.yaml', '.yml', '.log'])
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.tif', '.tiff', '.bmp', '.heic'])
const hiddenElements = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'head'])
const blockElements = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul'])

function bounded(text: string, maxChars: number): { text: string; truncated: boolean } {
  let end = Math.min(text.length, maxChars)
  if (end < text.length && end > 0 && /[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end -= 1
  return { text: text.slice(0, end), truncated: text.length > end }
}

function decode(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  return new TextDecoder(encoding, { fatal: true }).decode(bytes).replaceAll('\r\n', '\n')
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

async function pdfText(bytes: Uint8Array, request: ExtractRequest): Promise<ExtractResult> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  request.signal.throwIfAborted()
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
  request.signal.addEventListener('abort', onAbort, { once: true })
  try {
    const pdf = await task.promise
    request.signal.throwIfAborted()
    let text = ''
    let truncated = pdf.numPages > request.maxPages
    const blankPages: number[] = []
    for (let n = 1; n <= Math.min(pdf.numPages, request.maxPages); n += 1) {
      request.signal.throwIfAborted()
      const page = await pdf.getPage(n)
      try {
        const content = await page.getTextContent({ includeMarkedContent: false })
        request.signal.throwIfAborted()
        let body = ''
        // PDF.js returns only text items when marked content is disabled.
        for (const item of content.items as TextItem[]) {
          body += (item.str + (item.hasEOL ? '\n' : ' ')).slice(0, request.maxChars + 1 - body.length)
          if (body.length > request.maxChars) break
        }
        if (body.trim().length === 0) { blankPages.push(n); continue }
        const next = bounded(`${text}${text ? '\n\n' : ''}## Page ${n}\n\n${body.trim()}`, request.maxChars)
        text = next.text
        if (next.truncated) { truncated = true; break }
      } finally { page.cleanup() }
    }
    if (text.length === 0) return { text, status: 'needs-ocr', truncated,
      error: 'No selectable PDF text was found within the extraction limits. OCR is required to read scanned pages.' }
    return { text, status: 'ready', truncated, ...(blankPages.length === 0 ? {} : {
      error: `Pages without selectable text require OCR if they contain scanned content: ${blankPages.join(', ')}.`,
    }) }
  } catch (error) {
    request.signal.throwIfAborted()
    throw error
  } finally {
    request.signal.removeEventListener('abort', onAbort)
    await destroy()
  }
}

/**
 * Extract text without executing document scripts, macros, links, or embedded commands.
 * @param request - authorized source bytes, configured bounds, and optional Office converter.
 * @returns bounded text, with unsupported formats and OCR requirements recorded explicitly.
 * @throws Malformed text/PDF, input beyond the byte limit, conversion failure, or caller cancellation.
 */
export async function extractDocument(request: ExtractRequest): Promise<ExtractResult> {
  request.signal.throwIfAborted()
  if (request.bytes.byteLength > request.maxBytes) throw new Error('Document exceeds the configured extraction byte limit.')
  const extension = extname(request.path).toLowerCase()
  if (textExtensions.has(extension) || extension === '.html' || extension === '.htm') {
    const text = decode(request.bytes)
    if (text.includes('\0')) return { text: '', status: 'unsupported', truncated: false,
      error: 'The file contains binary data rather than supported Unicode text.' }
    const result = extension === '.html' || extension === '.htm' ? htmlText(text, request.maxChars) : bounded(text, request.maxChars)
    return { ...result, status: 'ready' }
  }
  if (extension === '.pdf') return pdfText(request.bytes, request)
  if (extension === '.doc' || extension === '.docx' || extension === '.xls'
    || extension === '.xlsx' || extension === '.ppt' || extension === '.pptx') {
    if (!request.officeToPdf) return { text: '', status: 'unsupported', truncated: false,
      error: 'Office extraction requires the configured Office-to-PDF provider.' }
    const version = createHash('sha256').update(request.bytes).digest('hex')
    const converted = await request.officeToPdf.convert({
      extension: extension.slice(1) as OfficeToPdfRequest['extension'], priority: 'foreground',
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
    request.signal.throwIfAborted()
    return pdfText(converted.pdf, request)
  }
  if (imageExtensions.has(extension)) return { text: '', status: 'needs-ocr', truncated: false,
    error: 'Image originals are preserved. OCR is required to extract their text.' }
  return { text: '', status: 'unsupported', truncated: false,
    error: 'This file format is preserved but has no configured text extractor.' }
}
