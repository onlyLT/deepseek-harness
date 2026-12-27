/** Search and question text status from the current document and inspection. */
import type { KnowledgeDocument, KnowledgeQuality } from './types.ts'

/**
 * Group a document by text availability, extraction uncertainty and Wiki review status.
 * @param document - current indexed metadata.
 * @param stale - current review marker when supplied separately by the librarian.
 * @returns one mutually exclusive group, without asserting policy validity.
 */
export function knowledgeQuality(document: KnowledgeDocument, stale = document.wikiNeedsReview === true): KnowledgeQuality {
  if (document.status !== 'ready') return 'unavailable'
  return stale || document.error !== undefined || document.ocr?.unscored || (document.ocr?.reviewPages ?? 0) > 0
    ? 'review' : 'readable'
}
