/** Shared text status, verbatim hit highlighting and the selected-source comparison. */
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeCollection, KnowledgeId, KnowledgePassage, KnowledgeSearchHit } from '@deepseek-ai/dsh-meridian-knowledge/types'
import css from './KnowledgePage.module.css'

type Copy = PropsLocale<'meridianKnowledge'>

/** Text status labels shared by the result filters and the selected documents. */
export const qualityLabels = { readable: 'qualityReadable', review: 'qualityReview', unavailable: 'qualityUnavailable' } as const

/**
 * Mark only exact slices of the supplied text, preserving whitespace and rendering untrusted markup as text.
 * @param props - verbatim passage and non-overlapping UTF-16 ranges.
 * @returns the original text with matches highlighted.
 */
export function HighlightedText({ text, highlights }: { text: string; highlights: KnowledgePassage['highlights'] | undefined }): ReactNode {
  if (!highlights?.length) return text
  const parts: ReactNode[] = []
  let offset = 0
  for (const { start, end } of highlights) {
    parts.push(text.slice(offset, start), <mark className={css.highlight} key={start}>{text.slice(start, end)}</mark>)
    offset = end
  }
  return <>{parts}{text.slice(offset)}</>
}

/**
 * Display a located excerpt or explain a match outside the body. Only unfiltered keywords allow generic previews.
 * @param props - document and localized labels.
 * @returns a compact preview for a result or a selected source.
 */
export function SearchPreview({ hit, t }: Copy & { hit: KnowledgeSearchHit }): ReactNode {
  const { match, additionalMatches, matchedBy } = hit
  if (matchedBy) {
    const label = t(matchedBy === 'title' ? 'matchedTitle' : matchedBy === 'policy' ? 'matchedPolicy' : 'matchedMetadata')
    return <span className={css.documentMeta}>{label}</span>
  }
  if (!match) {
    if (!hit.excerpt || hit.excerpt.startsWith('---')) return null
    const text = hit.excerpt.replace(/(^|\s)## Page \d+(?=\s|$)/gu, '$1')
      .replace(/\[([^\]\n]+)\]\([^)\n]+\)/gu, '$1').replace(/\[\[([^\]\n]+)\]\]/gu, '$1')
      .replaceAll(/\s+/gu, ' ').trim()
    const preview = text.startsWith(hit.title + ' ') ? text.slice(hit.title.length + 1) : text
    return preview && preview !== hit.title ? <span className={css.excerpt}>{preview}</span> : null
  }
  return <>
    <span className={css.excerpt}><HighlightedText text={match.excerpt} highlights={match.highlights} /></span>
    <span className={css.matchMeta}>
      {match.page !== undefined && <span>{t('page', { page: String(match.page) })}</span>}
      <span>{match.line === match.endLine ? t('sourceLine', { line: String(match.line) })
        : t('sourceLines', { start: String(match.line), end: String(match.endLine) })}</span>
      {match.page === undefined && match.heading !== undefined && match.heading !== hit.title && <span>{match.heading}</span>}
      {match.partial && <span>{t('partialMatch')}</span>}
      {additionalMatches && <strong>{t('matchCount', { count: String(additionalMatches.length + 1) })}</strong>}
    </span>
  </>
}

/**
 * Compare selected documents even after a page or query change in the same collection.
 * @param props - selected hits in selection order and actions for individual entries.
 * @returns a scrollable collection of sources with paths, warnings and recorded policy metadata.
 */
export function SelectedSources({ documents, collections, open, remove, t }: Copy & {
  documents: readonly KnowledgeSearchHit[]
  collections: readonly KnowledgeCollection[]
  open: (hit: KnowledgeSearchHit) => void
  remove: (id: KnowledgeId) => void
}): ReactNode {
  return <div className={css.comparison} role="region" aria-label={t('selectionReview')}>
    <div className={css.comparisonHeader} aria-hidden="true">
      <span>{t('selectionDocument')}</span><span>{t('selectionLocation')}</span><span>{t('selectionQuality')}</span>
    </div>
    {documents.map(item => <div key={item.id} className={css.comparisonRow}>
      <button className={css.documentButton} type="button" aria-label={t('selectionOpen', { title: item.title })} onClick={() => { open(item) }}>
        <strong>{item.title}</strong>
        {item.policy && <span className={css.policyMeta}>
          {[item.policy.documentNumber, item.policy.issuer, item.policy.issueDate, item.policy.validity].filter(Boolean).join(' · ')}
        </span>}
        <SearchPreview hit={item} t={t} />
      </button>
      <span>{collections.find(collection => collection.id === item.collectionId)?.name}<br />{item.relativePath}</span>
      <span data-quality={item.quality}>{t(item.kind)} · {t(qualityLabels[item.quality])}</span>
      <Button size="sm" aria-label={t('selectionRemove', { title: item.title })} onClick={() => { remove(item.id) }}>{t('removeFromSelection')}</Button>
    </div>)}
  </div>
}
