/** Office-free XLSX fixtures use invented sheet names, values and addresses. */
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { extractDocument, type ExtractRequest } from '../src/extract.ts'

function workbook(body: string, parts: Record<string, string> = {}): ExtractRequest {
  const files = {
    'xl/workbook.xml': '<workbook xmlns:r="urn:relationships"><sheets><sheet name="预算" r:id="sheet2" /></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="sheet2" Type="urn:office/worksheet" Target="/xl/worksheets/plan.xml"/></Relationships>',
    'xl/worksheets/plan.xml': `<worksheet><sheetData>${body}</sheetData></worksheet>`,
    ...parts,
  }
  return { path: 'plan.xlsx', bytes: zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)]))),
    maxBytes: 1024 * 1024, maxChars: 1000, maxPages: 10, minImagePagePercent: 25, signal: new AbortController().signal }
}

describe('XLSX original extraction', () => {
  it('keeps sheet order, sparse addresses, exact decimals and shared and inline rich text', async () => {
    const request = workbook('<row r="5"><c r="B5" t="s"><v>0</v></c><c r="AA5"><v>1234567890123.0040</v></c></row>'
      + '<row r="9"><c r="A9" t="inlineStr"><is><t>甲&amp;乙</t></is></c><c r="B9" t="b"><v>0</v></c></row>', {
      'xl/workbook.xml': '<workbook xmlns:r="urn:relationships"><sheets><sheet name="甲" r:id="sheet2" /><sheet name="乙" r:id="sheet1" /></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="sheet1" Type="urn:office/worksheet" Target="worksheets/b.xml"/>'
        + '<Relationship Id="sheet2" Type="urn:office/worksheet" Target="/xl/worksheets/plan.xml"/></Relationships>',
      'xl/worksheets/b.xml': '<worksheet><sheetData><row><c r="C2"><v>-350</v></c></row></sheetData><mergeCells><mergeCell ref="C2:D2"/></mergeCells></worksheet>',
      'xl/sharedStrings.xml': '<sst><si><r><t>培</t></r><r><t>训</t></r><rPh><t>pinyin</t></rPh></si></sst>',
    })
    const bytes = request.bytes.slice()
    expect(await extractDocument(request)).toEqual({ status: 'ready', truncated: false,
      text: '## Sheet: 甲\nB5=培训\tAA5=1234567890123.0040\nA9=甲&乙\tB9=FALSE\n\n## Sheet: 乙\nC2=-350\nMerged: C2:D2' })
    expect(request.bytes).toEqual(bytes)
  })

  it('does not evaluate formulas or silently pass through unverified caches, errors, or number formats', async () => {
    const request = workbook('<row><c r="B1"><f>SUM(A1:A2)</f><v>350</v></c><c r="C1"><f>HYPERLINK("invalid")</f></c>'
      + '<c r="D1" t="e"><v>#REF!</v></c><c r="E1" s="1"><v>0.05</v></c></row>', {
      'xl/styles.xml': '<styleSheet><cellXfs><xf/><xf numFmtId="10"/></cellXfs></styleSheet>',
    })
    const result = await extractDocument(request)
    expect(result.text).toBe('## Sheet: 预算\nB1=350 [cached]\tD1=#REF!\tE1=0.05')
    expect(result.error).toContain('not recalculated')
    expect(result.error).toContain('Excel errors')
    expect(result.error).toContain('percentage')
  })

  it('omits hidden rows, columns and sheets and reports drawings without reading images', async () => {
    const result = await extractDocument(workbook('', {
      'xl/workbook.xml': '<workbook xmlns:r="urn:relationships"><sheets><sheet name="预算" r:id="sheet2"/><sheet name="隐藏" state="veryHidden" r:id="other"/></sheets></workbook>',
      'xl/worksheets/plan.xml': '<worksheet><cols><col min="1" max="2" hidden="true"/></cols><sheetData><row hidden="1"><c r="C1"><v>42</v></c></row>'
        + '<row><c r="A2"><v>89</v></c><c r="C2"><v>5</v></c></row></sheetData><drawing/></worksheet>',
    }))
    expect(result.text).toBe('## Sheet: 预算\nC2=5')
    expect(result.error).toContain('omitted')
    expect(result.error).toContain('Drawing')
  })

  it('never cuts a numeric cell, and includes headers and addresses in the budget', async () => {
    const request = workbook('<row><c r="A1"><v>123.45</v></c><c r="B1"><v>999</v></c></row>')
    const label = '## Sheet: 预算\nA1=123.45'
    expect(await extractDocument({ ...request, maxChars: label.length + 5 })).toEqual({ text: label, status: 'ready', truncated: true })
    expect(await extractDocument({ ...request, maxChars: label.length + 7 })).toEqual({ text: label + '\tB1=999', status: 'ready', truncated: false })
    expect(await extractDocument({ ...request, maxChars: label.length - 1 })).toMatchObject({ text: '', status: 'unsupported', truncated: true })
    expect(await extractDocument(workbook('<row/>'))).toMatchObject({ text: '', status: 'unsupported', truncated: false })
  })

  it('checks expanded XML byte budgets and rejects external targets, doctypes and missing shared values', async () => {
    const large = workbook('<row>' + ' '.repeat(5000) + '</row>')
    await expect(extractDocument({ ...large, maxBytes: large.bytes.length })).rejects.toThrow('Uncompressed')
    await expect(extractDocument(workbook('', {
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="sheet2" Type="urn:office/worksheet" TargetMode="External" Target="worksheets/plan.xml"/></Relationships>',
    }))).rejects.toThrow('relationship')
    await expect(extractDocument(workbook('', { 'xl/workbook.xml': '<!DOCTYPE workbook><workbook/>' }))).rejects.toThrow('document types')
    await expect(extractDocument(workbook('<row><c r="A1" t="s"><v>3</v></c></row>'))).rejects.toThrow('shared string')
    await expect(extractDocument(workbook('<row><c r="A0"><v>3</v></c></row>'))).rejects.toThrow('address')
  })
})
