/** Extraction fixtures stay in memory and do not execute installed Office engines. */
import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OfficeToPdfRequest, OfficeToPdfResult } from '@deepseek-ai/dsh-office-to-pdf/types'
import type { LocalOcr, OcrInputPage } from '../src/ocr-engine.ts'
import { extractDocument, needsVisualSource, withVisualSource, type ExtractRequest } from '../src/extract.ts'

const imageLimits = { maxImageBytes: 1_048_576, maxImagesPerMessage: 1, maxMessageImageBytes: 1_048_576,
  maxImageDimension: 300, maxImagePixels: 90_000, mediaTypes: ['image/png'] as const }

function request(path: string, text: string | Uint8Array, options: Partial<ExtractRequest> = {}): ExtractRequest {
  return { path, bytes: typeof text === 'string' ? new TextEncoder().encode(text) : text,
    maxBytes: 1024 * 1024, maxChars: 1000, maxPages: 10, minImagePagePercent: 25,
    signal: new AbortController().signal, ...options }
}

function pdf(pages: readonly (string | null)[], chinese = false, images: Readonly<Record<number, string>> = {}): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] >>`,
    chinese
      ? `<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [${4 + pages.length * 2} 0 R] >>`
      : '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (const [index, text] of pages.entries()) {
    const lines = text?.split('\n').map((line, index) => {
      const encoded = chinese ? `<${Buffer.from(line, 'utf16le').swap16().toString('hex')}>` : `(${line})`
      return `${index > 0 ? '0 -16 Td ' : ''}${encoded} Tj`
    }).join(' ')
    const image = images[index + 1]
    const resources = image === undefined ? '' : ` /XObject << /Scan ${4 + pages.length * 2 + Number(chinese)} 0 R >>`
    const raster = image === undefined ? '' : `q ${image} cm /Scan Do Q `
    const content = raster + (text === null ? '0.5 g 10 10 50 50 re f' : `BT /F1 12 Tf 10 80 Td ${lines} ET`)
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 3 0 R >>${resources} >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  }
  if (chinese) objects.push('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>')
  if (Object.keys(images).length > 0) {
    const pixels = '0000ff00ffffffff0000ff00ffffffff>'
    objects.push(`<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${pixels.length} >>\nstream\n${pixels}\nendstream`)
  }
  let body = '%PDF-1.4\n'
  const locations = objects.map((object, index) => {
    const offset = body.length
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${offset.toString().padStart(10, '0')} 00000 n `
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${locations.join('\n')}\ntrailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(body)
}

function conversion(bytes: Uint8Array): OfficeToPdfResult {
  return { pdf: bytes, missingFonts: [], cacheKey: brandString<OfficeToPdfResult['cacheKey']>('fixture'),
    generation: brandString<OfficeToPdfResult['generation']>('fixture') }
}

describe('knowledge original extraction', () => {
  it.each(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'yaml', 'yml', 'log'])('reads Unicode .%s without changing source bytes', async (extension) => {
    const input = request(`document.${extension}`, '\uFEFF预算依据\r\n项目：教育')
    const original = Uint8Array.from(input.bytes)
    expect(await extractDocument(input)).toEqual({ status: 'ready', text: '预算依据\n项目：教育', truncated: false })
    expect(input.bytes).toEqual(original)
  })

  it('supports BOM-marked UTF-16 documents', async () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('财政表格', 'utf16le')])
    expect(await extractDocument(request('budget.txt', bytes))).toMatchObject({ status: 'ready', text: '财政表格' })
    const bigEndian = Buffer.from([0xfe, 0xff, 0x8d, 0x22, 0x65, 0x3f])
    expect(await extractDocument(request('budget.txt', bigEndian))).toMatchObject({ text: '财政' })
  })

  it('keeps HTML content and table cells while excluding executable and hidden elements', async () => {
    const result = await extractDocument(request('source.HTML', '<!doctype html><html><head><title>Ignored</title></head><body><!-- Comment --><h1>预算 &amp; 政策</h1><script>run()</script><div hidden>Hidden</div><div aria-hidden="true">Also hidden</div><template>Template</template><table><tr><td>项目</td><td>100</td></tr></table><p>补助 <b>标准</b></p></body></html>'))
    expect(result.status).toBe('ready')
    expect(result.text).toContain('预算 & 政策')
    expect(result.text).toContain('项目\t100')
    expect(result.text).toContain('补助 标准')
    expect(result.text).not.toMatch(/Ignored|run|Hidden|hidden|Template|Comment/)
  })

  it('enforces tiny and exact character limits without leaving half a Unicode character', async () => {
    expect(await extractDocument(request('a.md', '甲😀乙', { maxChars: 2 }))).toEqual({ status: 'ready', text: '甲', truncated: true })
    expect(await extractDocument(request('a.md', '甲😀乙', { maxChars: 4 }))).toEqual({ status: 'ready', text: '甲😀乙', truncated: false })
    expect(await extractDocument(request('a.txt', '', { maxChars: 1 }))).toMatchObject({ status: 'unsupported', text: '', truncated: false })
    const html = await extractDocument(request('a.html', '<p>甲乙丙丁</p><p>后文</p>', { maxChars: 2 }))
    expect(html.text.length).toBeLessThanOrEqual(2)
    expect(html.truncated).toBe(true)
  })

  it.each([['a.txt', '\r\n  \u200b'], ['a.html', '<script>hidden</script><p hidden>budget</p>']])(
    'reports empty and hidden-only .%s sources without indexing them', async (path, text) => {
      const result = await extractDocument(request(path, text))
      expect(result).toMatchObject({ text: '', status: 'unsupported' })
      expect(result.error).toContain('visible text')
    })

  it('reads Chinese Excel CSV exports with an explicit encoding warning and rejects binary or incorrectly marked inputs', async () => {
    const csv = Buffer.from('cfeec4bf2cbdf0b6ee0d0ac5e0d1b52c333530', 'hex')
    const result = await extractDocument(request('sample.csv', csv))
    expect(result).toMatchObject({ text: '项目,金额\n培训,350', status: 'ready', truncated: false })
    expect(result.error).toContain('GB18030')
    await expect(extractDocument(request('sample.json', csv))).rejects.toThrow()
    await expect(extractDocument(request('sample.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), csv])))).rejects.toThrow()
    await expect(extractDocument(request('sample.txt', Buffer.from([0xa1, 0xa1])))).rejects.toThrow()
    expect(await extractDocument(request('sample.csv', Buffer.concat([csv, Buffer.from([1])])))).toMatchObject({ status: 'unsupported' })
  })

  it('rejects a multibyte original exceeding its byte allowance', async () => {
    await expect(extractDocument(request('a.txt', '财政', { maxBytes: 5 }))).rejects.toThrow('byte limit')
    expect(await extractDocument(request('a.txt', '财政', { maxBytes: 6 }))).toMatchObject({ text: '财政' })
  })

  it('does not report binary or invalid Unicode text as parsed content', async () => {
    expect(await extractDocument(request('a.txt', 'binary\0data'))).toMatchObject({ status: 'unsupported', text: '' })
    await expect(extractDocument(request('a.txt', Uint8Array.of(0xff)))).rejects.toThrow()
  })

  it.each(['wps', 'ofd', 'zip', 'unknown'])('preserves .%s as explicitly unsupported', async (extension) => {
    expect(await extractDocument(request(`original.${extension}`, 'bytes'))).toMatchObject({ status: 'unsupported', text: '', truncated: false })
  })

  it.each(['png', 'jpg'])('reports visual recognition requirements for .%s', async (extension) => {
    const result = await extractDocument(request(`scan.${extension}`, 'bytes'))
    expect(result).toMatchObject({ status: 'needs-ocr', text: '' })
    expect(result.error).toContain('Visual recognition')
    expect(needsVisualSource({ extension })).toBe(true)
  })

  it.each(['tiff', 'tif', 'bmp', 'heic'])('offers an accepted conversion target for unsupported .%s images', async (extension) => {
    const result = await extractDocument(request('scan.' + extension, 'bytes'))
    expect(result.status).toBe('unsupported')
    expect(result.error).toContain('PNG')
    expect(needsVisualSource({ extension })).toBe(false)
  })

  it('extracts actual PDF text with original page numbers and retains owned input bytes', async () => {
    const bytes = pdf(['Budget standard 100', 'Fiscal source 200'])
    const original = Uint8Array.from(bytes)
    expect(await extractDocument(request('original.pdf', bytes))).toEqual({ status: 'ready',
      text: '## Page 1\n\nBudget standard 100\n\n## Page 2\n\nFiscal source 200', truncated: false })
    expect(bytes).toEqual(original)
  })

  it('reports PDF pages without selectable text instead of treating them as parsed', async () => {
    expect(await extractDocument(request('scanned.pdf', pdf([null])))).toMatchObject({ status: 'needs-ocr', text: '', truncated: false })
    const mixed = await extractDocument(request('mixed.pdf', pdf([null, 'Known text'])))
    expect(mixed).toMatchObject({ status: 'ready', text: '## Page 2\n\nKnown text' })
    expect(mixed.error).toContain(': 1.')
  })

  it('keeps searchable captions and renders pages with large raster content alongside text', async () => {
    const input = request('annex.pdf', pdf(['Selectable header', 'Selectable body', 'Selectable body'], false, {
      1: '170 0 0 65 15 10',
      2: '16 0 0 16 10 90',
      3: '200 0 0 60 190 0',
    }))
    const extracted = await extractDocument(input)
    expect(extracted.status).toBe('ready')
    expect(extracted.text).toContain('## Page 1\n\nSelectable header')
    expect(extracted.error).toBe('Pages with substantial raster images require visual recognition alongside selectable text: 1.')
    expect(needsVisualSource({ extension: 'pdf', error: extracted.error! })).toBe(true)
    await withVisualSource(input, 'annex.pdf', imageLimits, 180, async (source) => {
      expect(source.pages).toEqual([1])
      expect(await source.image(1, input.signal)).toMatchObject({ mediaType: 'image/png', name: 'annex.pdf · 1.png' })
    })
    expect((await extractDocument({ ...input, minImagePagePercent: 60 })).error).toBeUndefined()
  })

  it('renders the exact scanned pages of a mixed PDF as bounded PNG attachments', async () => {
    const input = request('mixed.pdf', pdf(['Known text', null, 'Other text', null]))
    const original = Uint8Array.from(input.bytes)
    await withVisualSource(input, 'mixed.pdf', imageLimits, 180, async (source) => {
      expect(source.pages).toEqual([2, 4])
      const image = await source.image(4, input.signal)
      expect(image.mediaType).toBe('image/png')
      const png = Buffer.from(image.data)
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      expect(png.readUInt32BE(16)).toBe(300)
      expect(png.readUInt32BE(20)).toBe(150)
    })
    expect(input.bytes).toEqual(original)
    await expect(withVisualSource({ ...input, maxPages: 3 }, 'mixed.pdf', imageLimits, 180, async () => {}))
      .rejects.toThrow('exceeds maxPdfPages')
  })

  it('bounds PDF page traversal and text including page labels', async () => {
    const bytes = pdf(['Page one', 'Page two'])
    const limited = await extractDocument(request('large.pdf', bytes, { maxPages: 1 }))
    expect(limited).toMatchObject({ status: 'ready', text: '## Page 1\n\nPage one', truncated: true })
    expect(limited.error).toContain('maxPdfPages')
    const mixed = await extractDocument(request('mixed.pdf', pdf([null, 'Text', 'Skipped', 'Skipped']), { maxPages: 2 }))
    expect(mixed.error).toContain('visual recognition when scanned: 1.')
    expect(mixed.error).toContain('Pages 3–4 were not inspected')
    expect(needsVisualSource({ extension: 'pdf', error: mixed.error! })).toBe(true)
    const short = await extractDocument(request('large.pdf', bytes, { maxChars: 5 }))
    expect(short).toMatchObject({ text: '', status: 'unsupported', truncated: true })
    expect(short.error).toContain('maxTextCharacters')
    const part = await extractDocument(request('large.pdf', bytes, { maxChars: 21 }))
    expect(part).toMatchObject({ text: limited.text, status: 'ready', truncated: true })
    expect(part.error).toContain('incomplete from page 2')
    expect(await extractDocument(request('scan.pdf', pdf([null, 'Later text']), { maxPages: 1 }))).toMatchObject({ status: 'needs-ocr', truncated: true })
  })

  it('rejects invalid PDF bytes', async () => {
    await expect(extractDocument(request('corrupt.pdf', 'not a PDF'))).rejects.toThrow()
  })

  it('preserves PDF line breaks', async () => {
    expect(await extractDocument(request('lines.pdf', pdf(['First line\nSecond line'])))).toMatchObject({ text: '## Page 1\n\nFirst line\nSecond line' })
  })

  it('decodes Chinese CID fonts using bundled Adobe CMaps without embedded Unicode maps', async () => {
    expect(await extractDocument(request('fiscal.pdf', pdf(['财政知识'], true)))).toMatchObject({
      status: 'ready', text: '## Page 1\n\n财政知识', truncated: false,
    })
  })

  it('cancels an admitted PDF load and releases its cancellation listener', async () => {
    const controller = new AbortController()
    const reason = new Error('Cancel pending PDF load')
    const original = controller.signal.addEventListener.bind(controller.signal)
    const listener = vi.spyOn(controller.signal, 'addEventListener').mockImplementation((type, callback, options) => {
      original(type, callback, options)
      controller.abort(reason)
    })
    const remove = vi.spyOn(controller.signal, 'removeEventListener')
    try {
      await expect(extractDocument(request('cancelled.pdf', pdf(['Pending text']), { signal: controller.signal }))).rejects.toBe(reason)
      expect(remove).toHaveBeenCalledOnce()
      expect(await extractDocument(request('next.pdf', pdf(['Next document'])))).toMatchObject({ text: '## Page 1\n\nNext document' })
    } finally { listener.mockRestore(); remove.mockRestore() }
  })

  it.each(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'])('uses the configured converter for .%s', async (extension) => {
    const input = request(`/authorized/budget.${extension}`, 'source bytes')
    const convert = vi.fn(async (source: OfficeToPdfRequest, signal?: AbortSignal) => {
      expect(source.extension).toBe(extension)
      expect(source.source.bytes).toBe(input.bytes.length)
      expect(signal).toBe(input.signal)
      const read = await source.source.read(input.signal, input.bytes.length)
      expect(read.bytes).toEqual(input.bytes)
      expect(read.bytes).not.toBe(input.bytes)
      expect(read.version).toBe(source.source.version)
      await expect(source.source.read(input.signal, 1)).rejects.toThrow('byte reservation')
      return conversion(pdf(['Converted Office text']))
    })
    expect(await extractDocument({ ...input, officeToPdf: { convert } })).toMatchObject({ status: 'ready', text: '## Page 1\n\nConverted Office text' })
    expect(convert).toHaveBeenCalledTimes(1)
  })

  it('reports missing conversion capability without claiming Office extraction succeeded', async () => {
    const result = await extractDocument(request('a.docx', 'bytes'))
    expect(result).toMatchObject({ status: 'unsupported', text: '' })
    expect(result.error).toContain('Office-to-PDF')
  })

  it('preserves cancellation before extraction and after an Office conversion', async () => {
    const reason = new Error('Extraction cancelled')
    await expect(extractDocument(request('a.md', 'text', { signal: AbortSignal.abort(reason) }))).rejects.toBe(reason)
    const controller = new AbortController()
    const convert = vi.fn(async () => { controller.abort(reason); return conversion(pdf(['Text'])) })
    await expect(extractDocument(request('a.doc', 'bytes', { signal: controller.signal, officeToPdf: { convert } }))).rejects.toBe(reason)
  })
})

function localProvider(read: (image: Uint8Array) => Promise<OcrInputPage>, overrides: Partial<LocalOcr> = {}): LocalOcr {
  return { engine: 'paddle', pixels: 90_000, pages: 10, dpi: 120, threshold: 0.9, vision: true, timeout: 10_000,
    start: async () => ({ read, close: () => {} }), ...overrides }
}
function box(text: string, x: number, y: number, confidence = 0.99) {
  return { text, x, y, width: 45, height: 12, confidence }
}

describe('offline recognition', () => {
  it('reads only raster pages, suppresses duplicate embedded text and limits visual review to the one uncertain row', async () => {
    const read = vi.fn().mockResolvedValueOnce({ width: 200, height: 100, blocks: [
      box('Selectable header', 10, 12), box('资金分配', 10, 50),
    ] }).mockResolvedValueOnce({ width: 200, height: 100, blocks: [
      box('标准', 120, 20), box('项目', 10, 20), box('350元', 120, 45, 0.61), box('住宿', 10, 45),
    ] })
    const input = request('mix.pdf', pdf(['Selectable header', 'Native text', null], false, { 1: '170 0 0 65 15 10' }),
      { ocr: localProvider(read) })
    const result = await extractDocument(input)
    expect(read).toHaveBeenCalledTimes(2)
    expect(result.text).toBe('## Page 1\n\nSelectable header\n资金分配\n\n## Page 2\n\nNative text\n\n## Page 3\n\n项目 | 标准\n住宿 | 350元')
    expect(result.ocr).toMatchObject({ engine: 'paddle', pages: 2, reviewPages: 1, vision: true })
    expect(result.ocrPages?.[1]).toMatchObject({ page: 3, tableRows: 2, issue: 'uncertain' })
    const block = result.ocrPages![1]!.blocks.find(b => b.suspect)!
    expect(block.confidence).toBe(0.61)
    expect(result.text.slice(block.start, block.end)).toBe('350元')
    await withVisualSource(input, 'mix.pdf', imageLimits, 180, async (source) => {
      expect(source.pages).toEqual([3])
      await expect(source.image(1, input.signal)).rejects.toThrow('not selected')
      const image = await source.image(3, input.signal)
      expect(image.name).toBe('OCR review 3.png')
      expect(Buffer.from(image.data).readUInt32BE(20)).toBeLessThan(150)
    }, result.ocrPages)
  })

  it('keeps native PDFs entirely local without starting a worker or inventing confidence', async () => {
    const start = vi.fn()
    const input = request('text.pdf', pdf(['Budget 2026']), { ocr: localProvider(vi.fn(), { start }) })
    expect(await extractDocument(input)).toEqual({ status: 'ready', text: '## Page 1\n\nBudget 2026', truncated: false })
    expect(start).not.toHaveBeenCalled()
    const image = await extractDocument(request('photo.png', 'example', { ocr: localProvider(async () =>
      ({ width: 200, height: 100, blocks: [box('预算', 10, 10)] })) }))
    expect(needsVisualSource({ extension: 'png', ocr: image.ocr! })).toBe(false)
    expect(image.ocr?.reviewPages).toBe(0)
  })

  it('keeps successful pages searchable and closes the worker on a failed or blank page', async () => {
    const close = vi.fn()
    const read = vi.fn().mockRejectedValueOnce(new Error('bad image')).mockResolvedValueOnce({ width: 100, height: 100, blocks: [] })
    const result = await extractDocument(request('partial.pdf', pdf(['Good', null, null]), { ocr: localProvider(read,
      { vision: false, start: async () => ({ read, close }) }) }))
    expect(result.text).toBe('## Page 1\n\nGood')
    expect(result.ocrPages?.map(p => p.issue)).toEqual(['failed','empty'])
    expect(result.error).toContain('2, 3')
    expect(needsVisualSource({ extension: 'pdf', ocr: result.ocr! })).toBe(false)
    expect(close).toHaveBeenCalledOnce()
  })

  it('stops at page and text limits without sending skipped pages to a model', async () => {
    const read = vi.fn().mockResolvedValue({ width: 150, height: 100, blocks: [box('测试金额', 10, 5)] })
    const result = await extractDocument(request('large.pdf', pdf([null, null, 'Last page']), { ocr: localProvider(read, { pages: 1 }) }))
    expect(read).toHaveBeenCalledOnce()
    expect(result.text).toContain('Last page')
    expect(result).toMatchObject({ truncated: true, ocr: { pages: 1, vision: false } })
    const short = await extractDocument(request('small.png', 'image', { maxChars: 3, ocr: localProvider(read) }))
    expect(short).toMatchObject({ text: '', truncated: true, ocr: { vision: false } })
    expect(short.ocrPages?.[0]?.blocks).toEqual([])
  })

  it('propagates cancellation while reading a page and closes the OCR session', async () => {
    const controller = new AbortController()
    const close = vi.fn()
    const read = vi.fn().mockImplementation(async () => { controller.abort(new Error('cancel OCR')); throw controller.signal.reason })
    await expect(extractDocument(request('scan.jpg', 'image', { signal: controller.signal,
      ocr: localProvider(read, { start: async () => ({ read, close }) }) }))).rejects.toThrow('cancel OCR')
    expect(close).toHaveBeenCalledOnce()
  })
})
