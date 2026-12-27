/** Verbatim, independently checked search passages and linked source citations in the document drawer. */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button, IconChevronDownOutline14, IconChevronLeftOutline14, IconChevronRightOutline14, IconCopyOutline16, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeRead } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeDetailLocation } from './controller.ts'
import { HighlightedText } from './SearchPreview.tsx'
import css from './KnowledgePage.module.css'
import reader from './Reader.module.css'

interface CheckedPassage {
  text: string
  offset: number
  clipped: boolean
}

function extractPassage(lines: readonly string[], location: KnowledgeDetailLocation, end: number): CheckedPassage | undefined {
  if (end > lines.length) return undefined
  const passage = lines.slice(location.line - 1, end).join('\n')
  const { excerpt: quote, excerptColumn } = location
  if (quote === undefined) return { text: passage, offset: 0, clipped: false }
  // Topic references carry an exact quotation but no column or source revision.
  if (excerptColumn === undefined && location.page !== undefined) {
    const header = lines.slice(0, location.line - 1).findLast(line => /^## Page \d+\r?$/u.test(line))
    if (header?.trimEnd() !== '## Page ' + String(location.page) || /^## Page \d+$/mu.test(passage)) return undefined
  }
  const offset = excerptColumn === undefined ? passage.indexOf(quote) : excerptColumn - 1
  if (offset < 0 || !passage.startsWith(quote, offset)) return undefined
  if (excerptColumn === undefined && passage.indexOf(quote, offset + 1) >= 0) return undefined
  const clipped = passage.replace(/\r$/u, '') !== quote
  if (excerptColumn !== undefined && !location.clipped && clipped) return undefined
  const before = passage.slice(Math.max(0, offset - 2), offset).normalize('NFKC')
  const after = passage.slice(offset + quote.length, offset + quote.length + 2).normalize('NFKC')
  if (/^\d/u.test(quote.normalize('NFKC')) && /(?:\d[.,]?|[-+−])$/u.test(before)) return undefined
  if (/\d$/u.test(quote.normalize('NFKC')) && /^[.,]?\d/u.test(after)) return undefined
  return { text: quote, offset, clipped }
}

function surroundingText(lines: readonly string[], first: number, end: number): { before: string; after: string } {
  const boundary = /^(?:#{1,6}[ \t]|---\s*$|\.\.\.\s*$)/u
  const before = lines.slice(Math.max(0, first - 3), first - 1)
  const after = lines.slice(end, end + 2)
  const stop = after.findIndex(line => boundary.test(line))
  return { before: before.slice(before.findLastIndex(line => boundary.test(line)) + 1).join('\n'),
    after: after.slice(0, stop < 0 ? after.length : stop).join('\n') }
}

/**
 * Check the indexed excerpt against the opened text before offering to copy that location.
 * @param props - current text, selected positions and navigation actions.
 * @returns a single passage with independent navigation and optional adjacent lines.
 */
export function SourceEvidence({ detail, location: first, heading, openText, t }: PropsLocale<'meridianKnowledge'> & {
  readonly detail: KnowledgeRead
  readonly location: KnowledgeDetailLocation
  readonly heading: RefObject<HTMLHeadingElement>
  readonly openText: (range?: { start: number; end: number }) => void
}): ReactNode {
  const [position, setPosition] = useState(0)
  const [showContext, setShowContext] = useState(false)
  const total = 1 + (first.additionalMatches?.length ?? 0)
  const location = first.additionalMatches?.[position - 1] ?? first
  const end = location.endLine ?? location.line
  const lines = useMemo(() => detail.content.split('\n'), [detail.content])
  const changed = first.sourceUpdatedAt !== undefined && first.sourceUpdatedAt !== detail.document.updatedAt
  const checked = useMemo(() => changed ? undefined : extractPassage(lines, location, end), [changed, lines, location, end])
  const passage = checked?.text ?? ''
  const line = location.line === end ? t('sourceLine', { line: String(location.line) })
    : t('sourceLines', { start: String(location.line), end: String(end) })
  const { title, relativePath } = detail.document
  const label = location.page === undefined ? location.heading : t('page', { page: String(location.page) })
  const column = checked?.clipped ? t('sourceColumn', { column: String(checked.offset + 1) }) : undefined
  const context = [label === title ? undefined : label, line, column].filter(Boolean).join(' · ')
  const { before, after } = surroundingText(lines, location.line, end)
  const citation = `${[title, detail.policy?.documentNumber, context].filter(Boolean).join(' · ')}\n${relativePath}\n\n${passage}`
  const [copy, setCopy] = useState<{ readonly citation: string; readonly copied: boolean } | null>(null)
  const feedback = copy?.citation === citation ? copy.copied : undefined
  const manual = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (feedback !== false) return
    manual.current?.focus()
    manual.current?.select()
  }, [feedback])
  const excerpt = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const target = excerpt.current
    const box = target?.parentElement
    if (box) box.scrollTop = target.offsetTop - box.clientHeight / 3
  }, [showContext, passage, position])
  const contextLine = showContext && checked?.clipped ? lines.slice(location.line - 1, end).join('\n') : ''
  return <section className={`${css.evidence} ${reader.evidence}`} aria-label={t('sourceEvidence')}>
    <div className={css.evidenceHeader}>
      <div className={reader.position}>
        <h3 ref={heading} tabIndex={-1}>{t('sourceEvidence')}</h3>
        <p className={css.muted} aria-live="polite">{context}</p>
      </div>
      {passage.trim() !== '' && <Button size="sm" variant="outline" icon={<IconCopyOutline16 size={14} />} onClick={() => {
        void writeClipboard(citation).then((copied) => { setCopy({ citation, copied }) })
      }}>{t('copyCitation')}</Button>}
    </div>
    {passage.trim() === '' ? <p className={css.muted}>{t('evidenceUnavailable')}</p> : <>
      {location.partial && <p className={css.muted}>{t('partialHint')}</p>}
      {checked?.clipped && <p className={css.muted}>{t('clippedHint')}</p>}
      <pre className={`${css.sourceText} ${css.evidenceText} ${reader.quote}`}>
        {showContext && before && before + '\n'}
        {checked && contextLine.slice(0, checked.offset)}
        <span ref={excerpt}><HighlightedText text={passage} highlights={location.highlights} /></span>
        {checked && contextLine.slice(checked.offset + passage.length)}
        {showContext && after && '\n' + after}
      </pre>
    </>}
    <div className={reader.browse}>
      {passage.trim() !== '' && (before || after || checked?.clipped) && <button type="button"
        className={css.textButton} aria-expanded={showContext} onClick={() => { setShowContext(!showContext) }}>
        {t(showContext ? 'hideContext' : 'showContext')}<IconChevronDownOutline14 />
      </button>}
      <button type="button" className={css.textButton} onClick={() => {
        if (!checked) {
          openText()
          return
        }
        const start = lines.slice(0, location.line - 1).reduce((length, line) => length + line.length + 1, 0)
          + checked.offset
        openText({ start, end: start + passage.length })
      }}>{t('readFullText')}</button>
      {total > 1 && <div className={`${css.matchNavigation} ${reader.navigation}`}>
        <Button size="sm" className={reader.icon} disabled={position === 0} icon={<IconChevronLeftOutline14 />}
          aria-label={t('previousMatch')} title={t('previousMatch')} onClick={() => { setPosition(position - 1) }} />
        <span>{t('matchPosition', { current: String(position + 1), total: String(total) })}</span>
        <Button size="sm" className={reader.icon} disabled={position + 1 === total} icon={<IconChevronRightOutline14 />}
          aria-label={t('nextMatch')} title={t('nextMatch')} onClick={() => { setPosition(position + 1) }} />
      </div>}
    </div>
    {feedback === true && <p role="status" className={css.muted}>{t('copied')}</p>}
    {feedback === false && <label className={css.citationFallback}>
      {t('copyCitationManual')}<textarea ref={manual} readOnly rows={4} value={citation} onFocus={(event) => { event.currentTarget.select() }} />
    </label>}
  </section>
}
