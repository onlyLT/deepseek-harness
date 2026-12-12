/** Read worksheet values without opening external relationships or evaluating formulas. */
import type { Readable } from 'node:stream'
import { crc32 } from 'node:zlib'
import { SaxesParser, type SaxesTagNS } from 'saxes'
import { fromBuffer, type Entry, type ZipFile } from 'yauzl'
import type { ExtractRequest, ExtractResult } from './extract.ts'

type XmlReader = (path: string, handlers: {
  open(tag: SaxesTagNS): void
  close?(tag: SaxesTagNS): void
  text?(this: void, value: string): void
}) => Promise<void>

function parts(zip: ZipFile, { signal, maxBytes }: ExtractRequest): Promise<Map<string, Entry>> {
  const files = new Map<string, Entry>()
  return new Promise((resolve, reject) => {
    let remaining = maxBytes
    zip.once('error', reject)
    zip.once('end', () => { resolve(files) })
    zip.on('entry', (entry: Entry) => {
      if (signal.aborted) {
        reject(signal.reason instanceof Error ? signal.reason : new Error('Workbook extraction cancelled.'))
        return
      }
      const name = entry.fileName
      if (/^xl\/(?:(?:workbook|sharedStrings|styles|worksheets\/[^/]+)\.xml|_rels\/workbook\.xml\.rels)$/u.test(name)) {
        remaining -= entry.uncompressedSize
        if (remaining < 0) { reject(new Error('Uncompressed XLSX parts exceed the extraction byte limit.')); return }
        if (files.has(name)) { reject(new Error('Duplicate XLSX part.')); return }
        files.set(name, entry)
      }
      zip.readEntry()
    })
    zip.readEntry()
  })
}

function xmlReader(zip: ZipFile, files: Map<string, Entry>, signal: AbortSignal): XmlReader {
  return async (path, handlers) => {
    signal.throwIfAborted()
    const entry = files.get(path)
    if (entry === undefined) throw new Error(`Missing XLSX part: ${path}`)
    // Each part is admitted once against the total uncompressed size.
    files.delete(path)
    const stream = await new Promise<Readable>((resolve, reject) => {
      zip.openReadStream(entry, (error, data) => {
        if (error === null) resolve(data)
        else reject(error)
      })
    })
    const parser = new SaxesParser({ xmlns: true })
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let depth = 0
    let crc = 0
    parser.on('doctype', () => { throw new Error('XLSX document types are unsupported.') })
    parser.on('opentag', (tag) => {
      if (++depth > 128) throw new Error('XLSX XML nesting exceeds the parser safety limit.')
      handlers.open(tag)
    })
    parser.on('closetag', (tag) => { depth -= 1; handlers.close?.(tag) })
    if (handlers.text !== undefined) {
      parser.on('text', handlers.text)
      parser.on('cdata', handlers.text)
    }
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      signal.throwIfAborted()
      crc = crc32(chunk, crc)
      parser.write(decoder.decode(chunk, { stream: true }))
    }
    parser.write(decoder.decode()).close()
    if (crc !== entry.crc32) throw new Error('Corrupt XLSX part checksum.')
  }
}

interface Sheet {
  name: string
  path: string
}

async function sheets(read: XmlReader, warnings: Set<string>): Promise<Sheet[]> {
  const targets = new Map<string, string>()
  await read('xl/_rels/workbook.xml.rels', { open({ local, attributes }) {
    if (local !== 'Relationship' || !attributes.Type?.value.endsWith('/worksheet')) return
    const id = attributes.Id?.value
    const target = attributes.Target?.value.replace(/^\/xl\//u, '')
    if (attributes.TargetMode?.value === 'External' || !id || targets.has(id) || !target || !/^worksheets\/[^/]+\.xml$/u.test(target)) {
      throw new Error('Invalid XLSX worksheet relationship.')
    }
    targets.set(id, `xl/${target}`)
  } })
  const result: Sheet[] = []
  await read('xl/workbook.xml', { open({ local, attributes }) {
    if (local !== 'sheet') return
    if (attributes.state !== undefined && attributes.state.value !== 'visible') {
      warnings.add('Hidden sheets, rows or columns were omitted.')
      return
    }
    const id = Object.values(attributes).find(attr => attr.local === 'id')?.value
    const path = id === undefined ? undefined : targets.get(id)
    const name = attributes.name?.value
    if (!name || !path) throw new Error('Unresolved XLSX sheet.')
    result.push({ name, path })
  } })
  return result
}

async function sharedStrings(read: XmlReader, maxChars: number): Promise<string[]> {
  const strings: string[] = []
  let content = ''
  let phonetic = false
  let reading = false
  await read('xl/sharedStrings.xml', {
    open({ local }) {
      if (local === 'rPh') phonetic = true
      if (local === 't') reading = !phonetic
    },
    text(value) { if (reading) content += value },
    close({ local }) {
      if (local === 'rPh') phonetic = false
      if (local === 't') reading = false
      if (local === 'si') {
        if (strings.length >= maxChars) throw new Error('XLSX shared string count exceeds maxTextCharacters.')
        strings.push(singleLine(content))
        content = ''
      }
    },
  })
  return strings
}

async function cellFormats(read: XmlReader): Promise<string[]> {
  const formats: string[] = []
  let inFormats = false
  await read('xl/styles.xml', {
    open({ local, attributes }) {
      if (local === 'cellXfs') inFormats = true
      if (inFormats && local === 'xf') formats.push(attributes.numFmtId?.value ?? '0')
    },
    close({ local }) { if (local === 'cellXfs') inFormats = false },
  })
  return formats
}

interface Cell {
  address: string
  type: string
  style: number
  formula: boolean
  value: string
}

function display(cell: Cell, strings: string[], formats: string[], warnings: Set<string>): string {
  const { value, type, style } = cell
  if (cell.formula) warnings.add('Formula results are cached, may be missing or stale, and were not recalculated.')
  if (value === '') return ''
  if (type === 's') {
    const text = strings[Number(value)]
    if (!/^\d+$/u.test(value) || text === undefined) throw new Error('Invalid XLSX shared string reference.')
    return text
  }
  if (type === 'b' && (value === '1' || value === '0')) return value === '1' ? 'TRUE' : 'FALSE'
  if (type === 'e') { warnings.add('Some cells contain Excel errors.'); return value }
  if (type === 'inlineStr' || type === 'str' || type === 'd') return singleLine(value)
  if (type !== 'n' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/u.test(value) || !Number.isFinite(Number(value))) {
    throw new Error('Invalid XLSX numeric cell.')
  }
  const format = formats[style] ?? (style === 0 ? '0' : undefined)
  if (format !== '0') warnings.add('Numbers use stored values. Check date, percentage and custom display formats in the workbook.')
  return value
}

function singleLine(value: string): string {
  return value.replace(/[\r\n\t]+/gu, ' ').trim()
}

async function worksheet(
  read: XmlReader, sheet: Sheet, warnings: Set<string>, emit: (cell: Cell, first: boolean) => boolean,
  merge: (range: string) => void,
): Promise<void> {
  let cell: Cell | undefined
  let active = false
  let phonetic = false
  let hidden = false
  let first = true
  const hiddenColumns = new Uint8Array(16_385)
  await read(sheet.path, {
    open({ local, attributes }) {
      if (local === 'drawing' || local === 'legacyDrawing') warnings.add('Drawing contents were not indexed.')
      if (local === 'mergeCell') {
        const range = attributes.ref?.value
        if (!range || !/^[A-Z]{1,3}[1-9]\d{0,6}:[A-Z]{1,3}[1-9]\d{0,6}$/u.test(range)) throw new Error('Invalid XLSX merged cell range.')
        merge(range)
      }
      if (local === 'row' || local === 'col') {
        const hide = attributes.hidden?.value === '1' || attributes.hidden?.value === 'true'
        if (hide) warnings.add('Hidden sheets, rows or columns were omitted.')
        if (local === 'row') { hidden = hide; first = true }
        else if (hide) {
          const min = Number(attributes.min?.value)
          const max = Number(attributes.max?.value)
          if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 16384) {
            throw new Error('Invalid hidden XLSX column range.')
          }
          hiddenColumns.fill(1, min, max + 1)
        }
      }
      if (local === 'c' && !hidden) {
        const address = attributes.r?.value ?? ''
        const letters = /^([A-Z]{1,3})[1-9]\d{0,6}$/u.exec(address)?.[1]
        if (!letters) throw new Error('Missing or invalid XLSX cell address.')
        const column = Array.from(letters).reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0)
        if (column > 16_384 || Number(address.slice(letters.length)) > 1_048_576) throw new Error('XLSX coordinate exceeds worksheet dimensions.')
        if (hiddenColumns[column]) return
        cell = { address, type: attributes.t?.value ?? 'n', style: Number(attributes.s?.value ?? '0'), formula: false, value: '' }
      }
      if (cell === undefined) return
      if (local === 'f') cell.formula = true
      if (local === 'rPh') phonetic = true
      if (local === 'v' || (local === 't' && cell.type === 'inlineStr' && !phonetic)) active = true
    },
    text(value) { if (cell && active) cell.value += value },
    close({ local }) {
      if (local === 'rPh') phonetic = false
      if (local === 'v' || local === 't') active = false
      if (local === 'c' && cell !== undefined) {
        if (emit(cell, first)) first = false
        cell = undefined
      }
    },
  })
}

/**
 * Extract visible XLSX cells in workbook order. The character limit applies to complete cells, including labels.
 * @param request - authorized workbook bytes, extraction limits and cancellation signal.
 * @returns raw cell values with references and warnings for incomplete or unverified values.
 */
export async function extractWorkbook(request: ExtractRequest): Promise<ExtractResult> {
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    fromBuffer(Buffer.from(request.bytes.buffer, request.bytes.byteOffset, request.bytes.byteLength),
      { lazyEntries: true, strictFileNames: true, validateEntrySizes: true },
      (error, file) => {
        if (error === null) resolve(file)
        else reject(error)
      })
  })
  try {
    const files = await parts(zip, request)
    const read = xmlReader(zip, files, request.signal)
    const warnings = new Set<string>()
    const worksheets = await sheets(read, warnings)
    const strings = files.has('xl/sharedStrings.xml') ? await sharedStrings(read, request.maxChars) : []
    const formats = files.has('xl/styles.xml') ? await cellFormats(read) : []
    const output = { text: '', truncated: false }
    function append(entry: string): boolean {
      if (output.truncated) return false
      if (output.text.length + entry.length > request.maxChars) { output.truncated = true; return false }
      output.text += entry
      return true
    }
    for (const sheet of worksheets) {
      let start = true
      await worksheet(read, sheet, warnings, (cell, first) => {
        if (output.truncated) return false
        const value = display(cell, strings, formats, warnings)
        if (!value) return false
        const header = start ? `${output.text ? '\n\n' : ''}## Sheet: ${singleLine(sheet.name)}\n` : first ? '\n' : '\t'
        const entry = `${header}${cell.address}=${value}${cell.formula ? ' [cached]' : ''}`
        if (!append(entry)) return false
        start = false
        return true
      }, (range) => {
        if (!start) append(`\nMerged: ${range}`)
      })
      if (output.truncated) break
    }
    if (!output.text) warnings.add('No visible XLSX cell values were found within the extraction limits.')
    return { ...output, status: output.text ? 'ready' : 'unsupported', ...(warnings.size ? { error: [...warnings].join(' ') } : {}) }
  } finally { zip.close() }
}
