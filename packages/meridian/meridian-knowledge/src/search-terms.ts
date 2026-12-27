/** Query alternatives and the closest supporting passage in searchable text. */
import type { KnowledgeSearchFields } from './search-postings.ts'
import { wholeFigures } from './amount-evidence.ts'
import { bodyOffset, knowledgeLocation } from './markdown.ts'
import type { KnowledgePassage, KnowledgeQueryMode, KnowledgeSearch, KnowledgeSearchHit } from './types.ts'

type KnowledgeEvidence = Pick<KnowledgeSearchHit, 'match' | 'additionalMatches' | 'matchedBy'>

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const numberSuffix = /[〔【（(［\[][\t\p{Zs}]*(?:[0-9０-９][\t\p{Zs}]*){4}[〕】）)］\]][\t\p{Zs}]*(?:[0-9０-９][\t\p{Zs}]*)+号/u
const groupedAmount = /(?<![\d０-９])(?<![\d０-９][.,．，])[\d０-９]{1,3}(?:,[\d０-９]{3})+(?:[.．][\d０-９]+)?(?=[\t\p{Zs}]*(?:[千百万亿]*元|[%％]))/u
const layoutSeparator = /[\t\p{Zs},]/gu
const numberLayout = new RegExp('(?:(?<=[\\p{Script=Han}a-z])[\\t\\p{Zs}]+)?' + numberSuffix.source
  + '|' + groupedAmount.source + '|(?<=[0-9０-９])[\\t\\p{Zs}]+(?=(?:[千百万亿]*元|[%％]))', 'gu')
const figure = /^\d[\d,.]*(?:[千百万亿]*元|%|号)/u

/** Normalize policy numbers, full-width digits, grouped amounts and horizontal spacing before monetary units.
 * @param text - title, metadata, body or query.
 * @returns case-folded text retaining line breaks and unrelated punctuation.
 */
export function searchText(text: string): string {
  return text.normalize('NFC').toLowerCase().replaceAll(/[０-９％．]+/gu, digits => digits.normalize('NFKC'))
    .replaceAll(numberLayout, suffix => suffix.normalize('NFKC').replaceAll(layoutSeparator, '')
      .replace(/[〔【(]/u, '[').replace(/[〕】)]/u, ']'))
}

function occurrence(text: string, term: string, from = 0): number {
  let at = text.indexOf(term, from)
  if (at === -1 || !figure.test(term)) return at
  while (at !== -1 && !wholeFigures(text, at, term)) at = text.indexOf(term, at + 1)
  return at
}

/** Isolate one full document number, retaining the full query for literal phrases and other number formats.
 * @param query - raw user search text.
 * @param mode - matching semantics for this query.
 * @returns the lookup key for published policy metadata.
 */
export function policyNumberTerm(query: string, mode?: KnowledgeQueryMode): string {
  if (mode === 'phrase') return query
  const suffix = numberSuffix.exec(query)
  if (suffix === null) return query
  const prefix = query.slice(0, suffix.index).trimEnd().split(/[\s，,。；;、+＋]+/u).at(-1)
  if (!prefix) return query
  return query.slice(query.lastIndexOf(prefix, suffix.index), suffix.index + suffix[0].length)
}

interface Term {
  readonly literal: string
  readonly parts: readonly string[]
  readonly policy: boolean
}

// Keep single Han characters attached to neighbors. In particular 住宿/费/限/额 becomes 住宿费/限额.
function parts(literal: string): string[] {
  if (figure.test(literal)) return [literal]
  const question = literal.replace(/^请问(?=.{2})/u, '').replace(/[?？]$/u, '')
  const subject = question.replace(/(?:(?:最多)?(?:可以|能)?报(?:销)?(?:多少(?:钱)?|几元)|是多少|多少钱|有哪些)$/u, '')
  const value = subject && subject !== question
    ? subject.replace(/住(?:酒店|宾馆|旅馆)|订(?:酒店|宾馆)|住宿(?!费)/gu, '住宿费').replace(/打车/gu, '出租车')
    : subject || literal
  if (!/^[\p{Script=Han}\d]+$/u.test(value) || !/\p{Script=Han}/u.test(value)) return [literal]
  if (value.length < 4) return [value.length >= 2 ? value : literal]
  const result: string[] = []
  let pending = ''
  for (const { segment, index } of words.segment(value)) {
    if (pending.length >= 2 && segment !== '费' && value.length - index >= 2) {
      result.push(pending)
      pending = ''
    }
    pending += segment
  }
  result.push(pending)
  return result
}

function tokenize(request: KnowledgeSearch): Term[] {
  const query = searchText(request.query).trim()
  if (query === '') return []
  const number = policyNumberTerm(query, request.mode)
  if (request.mode === 'phrase') return [{ literal: query, parts: [query], policy: true }]
  const terms: Term[] = []
  const append = (text: string): void => {
    for (const word of text.split(/\s+/u)) {
      if (word !== '') terms.push({ literal: word, parts: parts(word), policy: false })
    }
  }
  if (!numberSuffix.test(number)) append(query)
  else {
    const at = query.indexOf(number)
    append(query.slice(0, at).replace(/[\s，,。；;、+＋]+$/u, ''))
    terms.push({ literal: number, parts: [number], policy: true })
    append(query.slice(at + number.length).replace(/^[\s，,。；;、+＋]+/u, ''))
  }
  return terms
}

interface Occurrence {
  readonly start: number
  readonly end: number
}

interface Passage extends Occurrence {
  readonly first: string
  readonly hits: number
  readonly partial: boolean
  readonly heading: boolean
}

interface SearchPosition {
  readonly word: string
  offset: number
}

// One copyable match stays on one line. Context and highlights share the same excerpt budget.
const matchCharacters = 240
const leadingCharacters = 70
const trailingCharacters = 180

function comparePassages(a: Passage, b: Passage): number {
  return b.hits - a.hits || Number(a.heading) - Number(b.heading)
    || (a.hits > 1 ? (a.end - a.start) - (b.end - b.start) : 0) || a.start - b.start
}

function passageTerms(content: string, terms: readonly Term[]): { positions: SearchPosition[]; missing: boolean } {
  const from = bodyOffset(content)
  const positions: SearchPosition[] = []
  let missing = false
  function include(word: string): boolean {
    if (positions.some(point => point.word === word)) return true
    const offset = occurrence(content, word, from)
    if (offset === -1) return false
    positions.push({ word, offset })
    return true
  }
  for (const { literal, parts } of terms) {
    if (include(literal)) continue
    const previous = positions.length
    if (parts[0] === literal || !parts.every(include)) {
      missing = true
      positions.length = previous
    }
  }
  return { positions, missing }
}

function localPassages(content: string, terms: readonly Term[], limit: number): { spans: Passage[]; positions: SearchPosition[] } {
  const { positions, missing } = passageTerms(content, terms)
  const count = positions.length
  const best: Passage[] = []
  const alternatives = limit > 1 ? new Map<string, Passage>() : undefined
  let lineEnd = -1
  let heading = false
  let current: Passage | undefined
  function retain(passage: Passage): void {
    if (alternatives && passage.partial && !alternatives.has(passage.first)) alternatives.set(passage.first, passage)
    const last = best.at(-1)
    if (last && best.length === limit && comparePassages(passage, last) >= 0) return
    const at = best.findIndex(other => comparePassages(passage, other) < 0)
    best.splice(at < 0 ? best.length : at, 0, passage)
    if (best.length > limit) best.pop()
  }
  // Advancing the leftmost occurrence visits each candidate window once. Only the best windows need highlights.
  let remaining = count
  while (remaining > 0) {
    const first = positions.reduce((a, b) => a.offset <= b.offset ? a : b)
    const start = first.offset
    if (current && (start >= lineEnd || start - current.start >= matchCharacters)) {
      retain(current)
      current = undefined
      if (count === 1 && best.length === limit && !best.at(-1)?.heading) break
    }
    if (lineEnd <= start) {
      lineEnd = content.indexOf('\n', start)
      if (lineEnd < 0) lineEnd = content.length
      const lineStart = content.lastIndexOf('\n', start - 1) + 1
      heading = content[lineStart] === '#' && /^#{1,6}[ \t]/u.test(content.slice(lineStart, lineStart + 7))
    }
    const bound = Math.min(start + matchCharacters, lineEnd)
    let hits = 0
    let end = start
    for (const { word, offset } of positions) {
      if (offset !== start && offset + word.length > bound) continue
      end = Math.max(end, Math.min(offset + word.length, bound))
      hits++
    }
    const passage = { start, end, first: first.word, hits, heading, partial: missing || hits < count || first.word.length > end - start }
    if (!current || comparePassages(passage, current) < 0) current = passage
    const next = occurrence(content, first.word, count === 1 ? Math.max(start + 1, bound) : start + 1)
    if (next === -1) {
      first.offset = Infinity
      remaining--
      if (limit === 1 && current.hits > remaining) break
    } else first.offset = next
  }
  if (current) retain(current)
  if (best[0]?.partial && alternatives && alternatives.size > 1) {
    const distinct = new Map<string, Passage>()
    for (const passage of [...best, ...alternatives.values()].sort(comparePassages)) {
      if (!distinct.has(passage.first)) distinct.set(passage.first, passage)
      if (distinct.size === limit) break
    }
    return { positions, spans: [...new Set([...distinct.values(), ...best])].slice(0, limit) }
  }
  return { positions, spans: best }
}

function originalOffset(raw: string, position: number): number {
  let low = 0
  let high = raw.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (raw.slice(0, middle).normalize('NFC').toLowerCase().length <= position) low = middle
    else high = middle - 1
  }
  return low
}

type SourceOffset = (position: number, end?: boolean) => number

// A normalized key drops layout spaces. A range ending before a gap must not include it.
function sourceOffsets(raw: string, normalized: string): SourceOffset {
  const unchanged = !raw.includes('\u0130') && raw.normalize('NFC') === raw
  if (unchanged && raw.length === normalized.length) return position => position
  const folded = raw.normalize('NFC').toLowerCase()
  const gaps: number[] = []
  if (folded.length !== normalized.length) {
    for (const match of folded.matchAll(numberLayout)) {
      for (const separator of match[0].matchAll(layoutSeparator)) gaps.push(match.index + separator.index - gaps.length)
    }
  }
  return (position, end) => {
    const offset = position + gaps.findLastIndex(gap => gap < position || (!end && gap === position)) + 1
    return unchanged ? offset : originalOffset(raw, offset)
  }
}

function passageLocation(raw: string, normalized: string, span: Passage, positions: readonly SearchPosition[],
  original: SourceOffset): KnowledgePassage {
  const offset = original(span.start)
  const originalEnd = original(span.end, true)
  const end = Math.min(originalEnd, offset + matchCharacters)
  const location = knowledgeLocation(raw, offset, end - offset)
  const lineStart = offset - location.column + 1
  const newline = raw.indexOf('\n', offset)
  const boundary = newline < 0 ? raw.length : newline
  const lineEnd = boundary - Number(raw[boundary - 1] === '\r')
  let start = Math.max(lineStart, offset - leadingCharacters)
  let stop = Math.min(lineEnd, end + trailingCharacters)
  // Drop partial numbers in the surrounding text without moving the matched characters.
  if (start > lineStart && !wholeFigures(raw, start, raw.slice(start, lineEnd))) {
    start = offset - raw.slice(start, offset).replace(/^[\d０-９.,．，]+(?:[千百万亿]*元|[%％号])?/u, '').length
  }
  if (stop < lineEnd && !wholeFigures(raw, lineStart, raw.slice(lineStart, stop))) {
    stop = end + raw.slice(end, stop).replace(/[+＋−－-]?[\d０-９.,．，]+$/u, '').length
  }
  if (start > lineStart && /[\uDC00-\uDFFF]/u.test(raw.charAt(start))) start++
  if (stop < lineEnd && /[\uDC00-\uDFFF]/u.test(raw.charAt(stop))) stop--
  const highlights: Occurrence[] = []
  const ranges: Occurrence[] = []
  for (const { word } of positions) {
    const start = occurrence(normalized, word, span.start)
    if (start < 0 || start >= span.end) continue
    if (start + word.length <= span.end || start === span.start) ranges.push({ start, end: Math.min(start + word.length, span.end) })
  }
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const left = original(range.start) - start
    const right = Math.min(stop, original(range.end, true)) - start
    const previous = highlights.at(-1)
    if (previous && previous.end > left) {
      highlights[highlights.length - 1] = { start: previous.start, end: Math.max(previous.end, right) }
    } else if (right > left) highlights.push({ start: left, end: right })
  }
  return { ...location, excerpt: raw.slice(start, stop), excerptColumn: start - lineStart + 1, highlights,
    ...(span.partial || originalEnd > stop ? { partial: true } : {}),
    ...(start !== lineStart || stop !== lineEnd ? { clipped: true } : {}) }
}

function weight(fields: KnowledgeSearchFields, term: string, titleOnly: boolean): number {
  if (occurrence(fields.title, term) !== -1) return 4
  if (occurrence(titleOnly ? fields.name : fields.metadata, term) !== -1) return 2
  if (!titleOnly && occurrence(fields.content, term) !== -1) return 1
  return 0
}

function splitMatches(fields: KnowledgeSearchFields, term: Term, titleOnly: boolean): boolean {
  if (term.parts.length === 1 && term.parts[0] === term.literal) return false
  // Inferred terms must share a field. Only explicit whitespace can join e.g. a tag with a body match.
  const matches = (text: string) => term.parts.every(part => occurrence(text, part) !== -1)
  if (matches(fields.title) || matches(fields.name)) return true
  if (titleOnly) return false
  const from = bodyOffset(fields.content)
  return term.parts.every(part => occurrence(fields.content, part, from) !== -1)
}

/** Retain whitespace-delimited alternatives. A split Chinese word still requires all its parts. */
export class SearchTerms {
  private readonly terms: readonly Term[]
  private readonly evidence: readonly Term[]
  private readonly adjacent: string | undefined
  /** Required substrings for narrowing the index. An empty term retains all candidates for that alternative. */
  readonly candidates: readonly string[]

  /** @param request - query, field and matching mode for a single prepared search. */
  constructor(private readonly request: KnowledgeSearch) {
    this.terms = tokenize(request)
    this.evidence = this.terms.length > 1 ? this.terms.filter(term => !term.policy) : this.terms
    const joined = this.evidence.map(term => term.literal).join('')
    this.adjacent = this.evidence.length > 1 && joined.length <= matchCharacters && !this.evidence.some(term => figure.test(term.literal))
      ? joined : undefined
    // A rewritten question can still occur verbatim. Only mandatory substrings can narrow postings.
    this.candidates = this.terms.flatMap(term => term.parts.every(part => term.literal.includes(part)) ? term.parts : [''])
  }

  /** Match one document, preferring published numbers, literal terms and evidence close together.
   * @param text - normalized searchable fields.
   * @param policy - whether the current policy record matches the requested document number.
   * @returns ranking weight, or undefined for documents outside the query.
   */
  score(text: KnowledgeSearchFields, policy: boolean): number | undefined {
    if (this.request.field === 'number') return policy ? 1 : undefined
    const titleOnly = this.request.field === 'title'
    if (policy && !this.terms.some(term => term.policy)) return 5 * this.terms.length
    let score = 0
    for (const term of this.terms) {
      const literal = policy && term.policy ? 5 * this.terms.length : weight(text, term.literal, titleOnly)
      if (literal !== 0) score += literal
      else if (splitMatches(text, term, titleOnly)) score += 1
      else if (this.request.mode !== 'any') return undefined
    }
    if (score === 0 && this.terms.length > 0) return undefined
    if (titleOnly || this.candidates.length < 2) return score
    // Adjacent terms in query order get the full proximity bonus without enumerating repeated lines.
    if (this.adjacent && text.content.indexOf(this.adjacent, bodyOffset(text.content)) !== -1) return score + 1
    const [span] = localPassages(text.content, this.evidence, 1).spans
    if (!span) return score
    const proximity = 1 / (1 + span.end - span.start)
    return score + (span.partial ? 0 : 0.5) + 0.5 * (1 - (1 - proximity) / span.hits)
  }

  /**
   * Locate independently citable passages, preserving positions in the original unnormalized text.
   * @param raw - source text retained by the index.
   * @param fields - normalized fields used for this search.
   * @param policy - whether the current document number matches.
   * @param limit - maximum number of passages to return.
   * @returns bounded excerpts or the field responsible for a match outside the body.
   */
  evidenceFor(raw: string, fields: KnowledgeSearchFields, policy: boolean, limit: number): KnowledgeEvidence {
    if (this.request.field === 'number') return { matchedBy: 'policy' }
    if (this.terms.length === 0) return {}
    if (this.request.field === 'title') return { matchedBy: 'title' }
    // A document number selects the policy. Other keywords locate its clauses.
    let result = localPassages(fields.content, this.evidence, limit)
    if (!result.spans.length && this.evidence.length < this.terms.length) result = localPassages(fields.content, this.terms, limit)
    const [first, ...others] = result.spans
    if (first === undefined) {
      if (policy) return { matchedBy: 'policy' }
      const title = this.terms.some(term => weight(fields, term.literal, true) !== 0 || splitMatches(fields, term, true))
      return { matchedBy: title ? 'title' : 'metadata' }
    }
    const original = sourceOffsets(raw, fields.content)
    const locate = (span: Passage) => passageLocation(raw, fields.content, span, result.positions, original)
    return { match: locate(first), ...(others.length === 0 ? {} : { additionalMatches: others.map(locate) }) }
  }
}
