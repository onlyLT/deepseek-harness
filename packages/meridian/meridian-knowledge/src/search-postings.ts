/** Bounded substring candidates for normalized knowledge fields. */
import type { KnowledgeId } from './types.ts'

type Posting = KnowledgeId | Set<KnowledgeId>

/** Searchable strings share the exact normalization used by the scoring matcher. */
export interface KnowledgeSearchFields {
  readonly title: string
  readonly name: string
  readonly metadata: string
  readonly content: string
}

// Common Han words need a two-character key. Use it instead of a trigram at that position
// so indexing a long Chinese document does not consume two posting slots per character.
function fingerprint(text: string, offset: number): number | undefined {
  const a = text.charCodeAt(offset)
  const b = text.charCodeAt(offset + 1)
  if (a >= 0x3400 && a <= 0x9fff && b >= 0x3400 && b <= 0x9fff) return a * 65536 + b
  if (offset + 2 >= text.length) return undefined
  const c = text.charCodeAt(offset + 2)
  return (Math.imul(a, 0x1f123bb5) ^ Math.imul(b, 0x5f356495) ^ c) >>> 0
}

function fingerprints(fields: KnowledgeSearchFields, limit: number): Set<number> | undefined {
  const values = new Set<number>()
  for (const text of [fields.title, fields.name, fields.metadata, fields.content]) {
    for (let offset = 0; offset <= text.length - 2; offset += 1) {
      const key = fingerprint(text, offset)
      if (key === undefined) continue
      values.add(key)
      if (values.size > limit) return undefined
    }
  }
  return values
}

function postingSize(posting: Posting | undefined): number {
  return typeof posting === 'string' ? 1 : posting?.size ?? 0
}

/** Discard candidates only when a mandatory substring key is absent. Scoring checks the original normalized strings. */
export class KnowledgeSearchPostings {
  private readonly grams = new Map<number, Posting>()
  private readonly overflow = new Set<KnowledgeId>()
  private used = 0

  /** @param maximum - maximum distinct substring key/document pairs retained, with zero disabling the accelerator. */
  constructor(private readonly maximum: number) {}

  /** Drop the previous snapshot's postings and fallback documents. */
  clear(): void {
    this.grams.clear()
    this.overflow.clear()
    this.used = 0
  }

  /**
   * Index a document or retain it as a fallback candidate when the posting budget is exhausted.
   * @param id - newly indexed document identity.
   * @param fields - admitted normalized strings.
   */
  add(id: KnowledgeId, fields: KnowledgeSearchFields): void {
    if (this.maximum === 0) return
    const values = fingerprints(fields, this.maximum - this.used)
    if (values === undefined) {
      this.overflow.add(id)
      return
    }
    for (const key of values) {
      const posting = this.grams.get(key)
      if (posting === undefined) this.grams.set(key, id)
      else if (typeof posting === 'string') this.grams.set(key, new Set([posting, id]))
      else posting.add(id)
    }
    this.used += values.size
  }

  /**
   * Release postings when the document's published metadata or content changes.
   * @param id - previous document identity.
   * @param fields - previously indexed normalized strings.
   */
  remove(id: KnowledgeId, fields: KnowledgeSearchFields): void {
    if (this.maximum === 0 || this.overflow.delete(id)) return
    const values = fingerprints(fields, this.used)
    if (values === undefined) throw new Error('Knowledge search postings exceed their retained budget.')
    for (const key of values) {
      const posting = this.grams.get(key)
      if (typeof posting === 'string') this.grams.delete(key)
      else if (posting !== undefined) {
        posting.delete(id)
        if (posting.size === 1) this.grams.set(key, posting.values().next().value as KnowledgeId)
      }
    }
    this.used -= values.size
  }

  /**
   * Select the rarest mandatory key, or one key for each alternative.
   * @param terms - already normalized and tokenized query.
   * @param any - whether a single query term can match independently.
   * @param population - complete document count for choosing between postings and a sequential scan.
   * @param policyMatches - exact policy-number matches independent of text.
   * @returns candidate identities, or undefined when all documents need examination.
   */
  candidates(terms: readonly string[], any: boolean, population: number,
    policyMatches?: ReadonlySet<KnowledgeId>): Iterable<KnowledgeId> | undefined {
    if (this.maximum === 0 || terms.length === 0 || (any && terms.some(term => term.length < 2))) return undefined
    const fallbackSize = this.overflow.size + (policyMatches?.size ?? 0)
    const maxCandidates = population / 2
    if (fallbackSize > maxCandidates) return undefined
    let rarest: Posting | undefined
    let smallest = Number.POSITIVE_INFINITY
    const union = any || this.overflow.size > 0 || (policyMatches?.size ?? 0) > 0 ? new Set(this.overflow) : undefined
    for (const term of terms) {
      if (term.length < 2) continue
      if (any) {
        rarest = undefined
        smallest = Number.POSITIVE_INFINITY
      }
      for (let offset = 0; offset <= term.length - 2 && smallest !== 0; offset += 1) {
        const key = fingerprint(term, offset)
        if (key === undefined) continue
        const posting = this.grams.get(key)
        const size = postingSize(posting)
        if (size < smallest) {
          rarest = posting
          smallest = size
        }
      }
      if (any && union !== undefined) {
        if (smallest > maxCandidates) return undefined
        this.addPosting(union, rarest)
        if (union.size > maxCandidates) return undefined
      }
    }
    if (smallest === Number.POSITIVE_INFINITY) return undefined
    if (!any && smallest + fallbackSize > maxCandidates) return undefined
    if (union === undefined) return typeof rarest === 'string' ? [rarest] : rarest ?? []
    if (!any) this.addPosting(union, rarest)
    if (policyMatches !== undefined) for (const id of policyMatches) union.add(id)
    return union
  }

  private addPosting(target: Set<KnowledgeId>, posting: Posting | undefined): void {
    if (typeof posting === 'string') target.add(posting)
    else if (posting !== undefined) for (const id of posting) target.add(id)
  }
}
