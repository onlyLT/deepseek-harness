/** Query alternatives and the closest supporting passage in searchable text. */
import type { KnowledgeSearchFields } from './search-postings.ts'
import type { KnowledgeQueryMode, KnowledgeSearch } from './types.ts'

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const numberSuffix = /[〔【（(［\[]\s*[0-9０-９]{4}\s*[〕】）)］\]]\s*[0-9０-９]+\s*号/u

const numberSuffixGlobal = new RegExp(numberSuffix.source, 'gu')

function bodyOffset(content: string): number {
  return /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u.exec(content)?.[0].length ?? 0
}

/** Normalize equivalent year brackets and digits in a document number without moving the text offsets.
 * @param text - title, metadata, body or query.
 * @returns case-folded search text retaining whitespace and unrelated punctuation.
 */
export function searchText(text: string): string {
  return text.normalize('NFC').toLowerCase().replaceAll(numberSuffixGlobal,
    suffix => suffix.normalize('NFKC').replace(/[〔【(]/u, '[').replace(/[〕】)]/u, ']'))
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
  const question = literal.replace(/^请问(?=.{2})/u, '').replace(/[?？]$/u, '')
  const subject = question.replace(/(?:(?:最多)?(?:可以|能)?报(?:销)?(?:多少(?:钱)?|几元)|是多少|多少钱|有哪些)$/u, '')
  const value = subject && subject !== question
    ? subject.replace(/住(?:酒店|宾馆|旅馆)|订(?:酒店|宾馆)|住宿(?!费)/gu, '住宿费').replace(/打车/gu, '出租车')
    : subject || literal
  if (!/^[\p{Script=Han}\d]+$/u.test(value) || !/\p{Script=Han}/u.test(value)) return [literal]
  if (value.length < 4) return [value.length >= 2 ? value : literal]
  const result: string[] = []
  let pending = ''
  for (const { segment } of words.segment(value)) {
    if (segment === '费' && pending === '' && result.length > 0) {
      result.push((result.pop() ?? '') + segment)
      continue
    }
    pending += segment
    if (pending.length >= 2) { result.push(pending); pending = '' }
  }
  if (pending !== '') result.push((result.pop() ?? '') + pending)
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

interface Passage {
  readonly start: number
  readonly end: number
  readonly sameLine: boolean
}

// Advance the leftmost term until the complete window can move no further. Keep only one occurrence per term.
function closest(content: string, terms: readonly Term[]): Passage | undefined {
  if (terms.length === 0) return undefined
  const from = bodyOffset(content)
  const positions = new Map<string, number>()
  for (const { literal, parts } of terms) {
    const position = content.indexOf(literal, from)
    if (position !== -1) positions.set(literal, position)
    else if (parts.every(part => content.indexOf(part, from) !== -1)) {
      for (const part of parts) positions.set(part, content.indexOf(part, from))
    }
  }
  let best: Passage | undefined
  if (positions.size === 0) return undefined
  let lineEnd = -1
  while (true) {
    let first = ''
    let start = Infinity
    let end = 0
    for (const [word, offset] of positions) {
      if (offset < start) { start = offset; first = word }
      end = Math.max(end, offset + word.length)
    }
    if (lineEnd < start) {
      lineEnd = content.indexOf('\n', start)
      if (lineEnd === -1) lineEnd = content.length
    }
    const sameLine = end <= lineEnd
    if (!best || (sameLine && !best.sameLine) || (sameLine === best.sameLine && end - start < best.end - best.start)) {
      best = { start, end, sameLine }
    }
    if (positions.size === 1) break
    const next = content.indexOf(first, start + 1)
    if (next === -1) break
    positions.set(first, next)
  }
  return best
}

function weight(fields: KnowledgeSearchFields, term: string, titleOnly: boolean): number {
  if (fields.title.includes(term)) return 4
  if ((titleOnly ? fields.name : fields.metadata).includes(term)) return 2
  if (!titleOnly && fields.content.includes(term)) return 1
  return 0
}

function splitMatches(fields: KnowledgeSearchFields, term: Term, titleOnly: boolean): boolean {
  if (term.parts.length === 1 && term.parts[0] === term.literal) return false
  // Inferred terms must share a field. Only explicit whitespace can join e.g. a tag with a body match.
  const matches = (text: string) => term.parts.every(part => text.includes(part))
  if (matches(fields.title) || matches(fields.name)) return true
  if (titleOnly) return false
  const from = bodyOffset(fields.content)
  return term.parts.every(part => fields.content.indexOf(part, from) !== -1)
}

/** Retain whitespace-delimited alternatives. A split Chinese word still requires all its parts. */
export class SearchTerms {
  private readonly terms: readonly Term[]
  private readonly evidence: readonly Term[]
  /** Required substrings for narrowing the index. An empty term retains all candidates for that alternative. */
  readonly candidates: readonly string[]

  /** @param request - query, field and matching mode for a single prepared search. */
  constructor(private readonly request: KnowledgeSearch) {
    this.terms = tokenize(request)
    this.evidence = this.terms.length > 1 ? this.terms.filter(term => !term.policy) : this.terms
    // A rewritten question can still occur verbatim. Only mandatory substrings can narrow postings.
    this.candidates = this.terms.flatMap(term => term.parts.every(part => term.literal.includes(part)) ? term.parts : [''])
  }

  /** Match one document, preferring published numbers, literal terms and evidence close together.
   * @param text - normalized searchable fields.
   * @param policy - whether the current policy record matches the requested document number.
   * @returns ranking weight, or undefined for documents outside the query.
   */
  score(text: KnowledgeSearchFields, policy: boolean): number | undefined {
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
    const span = closest(text.content, this.evidence)
    if (!span) return score
    return score + (span.sameLine ? 0.5 : 0) + 0.5 / (1 + span.end - span.start)
  }

  /** Locate the strongest passage, preserving original source offsets even when NFC composition shortened text.
   * @param raw - original text used to calculate line numbers.
   * @param normalized - indexed search text.
   * @returns the original match range, or undefined for a metadata-only hit.
   */
  location(raw: string, normalized: string): { offset: number; length: number } | undefined {
    if (this.request.field === 'title') return undefined
    // In a number-plus-keywords query the policy number identifies the document, the keywords identify the clause.
    const span = closest(normalized, this.evidence)
      ?? (this.evidence.length < this.terms.length ? closest(normalized, this.terms) : undefined)
    if (!span) return undefined
    const original = (position: number): number => {
      if (raw.length === normalized.length) return position
      let low = 0
      let high = raw.length
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (searchText(raw.slice(0, middle)).length <= position) low = middle
        else high = middle - 1
      }
      return low
    }
    const offset = original(span.start)
    return { offset, length: original(span.end) - offset }
  }
}
