/** Safe document text, extraction status, source metadata and resolved links. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button, MarkdownText, Tag, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeDocument, KnowledgeId, KnowledgeRead } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeDetailLocation } from './controller.ts'
import { fieldKeys } from './locales.ts'
import { UploadTime } from './UploadTime.tsx'
import css from './KnowledgePage.module.css'

/** Detail data and page-owned actions. */
interface DetailProps extends PropsLocale<'meridianKnowledge'> {
  readonly detail: KnowledgeRead
  readonly location: KnowledgeDetailLocation | null
  readonly busy: boolean
  readonly select: (id: KnowledgeId, location?: KnowledgeDetailLocation) => void
  readonly close: () => void
  readonly returnToHealth?: () => void
  readonly parse: (id: KnowledgeId) => void
  readonly classify: (trigger: HTMLButtonElement) => void
  readonly buildWiki: () => void
  readonly focusGraph: () => void
  readonly remove: () => void
  readonly organize: () => void
}

function OcrEvidence({ detail, t }: Pick<DetailProps, 'detail' | 't'>): ReactNode {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<number>()
  const [limit, setLimit] = useState(40)
  const info = detail.document.ocr
  if (!info || !detail.ocrPages) return null
  const issues = { empty: 'ocrEmpty', failed: 'ocrFailed', limit: 'ocrLimited', uncertain: 'ocrUncertain' } as const
  return <details onToggle={(event) => { setOpen(event.currentTarget.open) }}>
    <summary>{t('ocrSummary', { engine: info.engine === 'windows' ? 'Windows OCR' : info.engine === 'rapid' ? 'RapidOCR' : 'PaddleOCR',
      pages: String(info.pages), count: String(info.reviewPages) })}</summary>
    {info.unscored && <p className={css.notice}>{t('ocrNoScore')}</p>}
    {open && detail.ocrPages.map(item => <details key={item.page} open={page === item.page} onToggle={(event) => {
      if (event.currentTarget.open) { setPage(item.page); setLimit(40) }
      else setPage(current => current === item.page ? undefined : current)
    }}>
      <summary>{t('ocrPage', { page: String(item.page), blocks: String(item.blocks.length), rows: String(item.tableRows) })}
        {item.issue && <Tag tone="warning">{t('wikiNeedsReview')}</Tag>}</summary>
      {item.issue && <p className={css.notice}>{t(issues[item.issue])}</p>}
      {page === item.page && <><ol>{item.blocks.slice(0, limit).map((block) => {
        const text = detail.content.slice(block.start, block.end)
        return <li key={block.start}>{block.suspect ? <mark>{text}</mark> : text}
          <div className={css.muted}>{t('ocrPosition', { x: String(block.x), y: String(block.y),
            width: String(block.width), height: String(block.height) })}
          {block.tableRow && block.tableColumn && <> · {t('ocrCell', { row: String(block.tableRow), column: String(block.tableColumn) })}</>}
          {block.confidence !== undefined && <> · {t('ocrConfidence', { score: String(Math.round(block.confidence * 100)) })}</>}</div>
        </li>
      })}</ol>
      {item.blocks.length > limit && <Button size="sm" onClick={() => { setLimit(limit + 40) }}>{t('ocrMore')}</Button>}</>}
    </details>)}
  </details>
}

const policyFields = ['documentNumber', 'issuer', 'issueDate', 'validity'] as const

/** Parse only generated topic references whose IDs also resolve to original documents. */
function topicReferences(detail: KnowledgeRead): { document: KnowledgeDocument; location: KnowledgeDetailLocation }[] {
  const references: { document: KnowledgeDocument; location: KnowledgeDetailLocation }[] = []
  if (detail.document.kind !== 'wiki' || detail.links.length === 0) return references
  const header = '\n## 原文证据\n\n'
  const start = detail.content.lastIndexOf(header)
  if (start < 0) return references
  const originals = new Map(detail.links.filter(link => link.kind === 'source').map(link => [link.id, link]))
  const lines = detail.content.slice(start + header.length).split('\n')
  for (const [index, line] of lines.entries()) {
    const match = /^〔\d+〕 \[\[([^\]]+)\]\] 第 (\d+)(?:–(\d+))? 行(?:，PDF 第 \d+ 页)?$/u.exec(line)
    if (match === null || lines[index + 1] !== '') continue
    const document = originals.get(match[1] as KnowledgeId)
    const first = Number(match[2])
    const end = Number(match[3] ?? match[2])
    if (document === undefined || !Number.isSafeInteger(first) || !Number.isSafeInteger(end) || first < 1 || end < first) continue
    const quote: string[] = []
    for (let i = index + 2; i < lines.length; i++) {
      const text = lines[i]
      if (!text?.startsWith('    ')) break
      quote.push(text.slice(4))
    }
    const excerpt = quote.join('\n')
    if (quote.length === end - first + 1 && excerpt.trim() !== '') {
      references.push({ document, location: { line: first, endLine: end, excerpt } })
    }
  }
  return references
}

function extractPassage(content: string, location: KnowledgeDetailLocation, end: number): string {
  const lines = content.split('\n')
  if (end > lines.length) return ''
  // The recorded excerpt must still span the match, even if the same words appear elsewhere.
  if (location.excerpt !== undefined && location.column !== undefined) {
    const offset = lines.slice(0, location.line - 1).reduce((sum, line) => sum + line.length + 1, location.column - 1)
    const start = content.lastIndexOf(location.excerpt, offset)
    if (start < 0 || start + location.excerpt.length <= offset) return ''
  }
  const passage = lines.slice(location.line - 1, end).join('\n')
  if (location.column === undefined && location.excerpt !== undefined) {
    const quote = location.excerpt
    const offset = passage.indexOf(quote)
    if (offset < 0) return ''
    const before = passage.slice(Math.max(0, offset - 2), offset).normalize('NFKC')
    const after = passage.slice(offset + quote.length, offset + quote.length + 2).normalize('NFKC')
    if (/^\d/u.test(quote.normalize('NFKC')) && /(?:\d[.,]?|[-+])$/u.test(before)) return ''
    if (/\d$/u.test(quote.normalize('NFKC')) && /^[.,]?\d/u.test(after)) return ''
  }
  return passage
}

function SourceEvidence({ detail, location, heading, openText, t }: PropsLocale<'meridianKnowledge'> & {
  readonly detail: KnowledgeRead
  readonly location: KnowledgeDetailLocation
  readonly heading: RefObject<HTMLHeadingElement>
  readonly openText: () => void
}): ReactNode {
  const end = location.endLine ?? location.line
  const passage = useMemo(() => extractPassage(detail.content, location, end), [detail.content, location, end])
  const line = location.line === end ? t('sourceLine', { line: String(location.line) })
    : t('sourceLines', { start: String(location.line), end: String(end) })
  const { title, relativePath } = detail.document
  const label = location.page === undefined ? location.heading : t('page', { page: String(location.page) })
  const context = [label === title ? undefined : label, line].filter(Boolean).join(' · ')
  const citation = `${[title, detail.policy?.documentNumber, context].filter(Boolean).join(' · ')}\n${relativePath}\n\n${passage}`
  const [copy, setCopy] = useState<{ readonly citation: string; readonly copied: boolean } | null>(null)
  const feedback = copy?.citation === citation ? copy.copied : undefined
  const manual = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (feedback !== false) return
    manual.current?.focus()
    manual.current?.select()
  }, [feedback])
  return <section className={css.evidence} aria-label={t('sourceEvidence')}>
    <div className={css.evidenceHeader}>
      <div>
        <h3 ref={heading} tabIndex={-1}>{t('sourceEvidence')}</h3>
        <p className={css.muted}>{context}</p>
      </div>
      {passage.trim() !== '' && <Button size="sm" variant="outline" onClick={() => {
        void writeClipboard(citation).then((copied) => { setCopy({ citation, copied }) })
      }}>{t('copyCitation')}</Button>}
    </div>
    {passage.trim() === '' ? <p className={css.muted}>{t('evidenceUnavailable')}</p>
      : <pre className={`${css.sourceText} ${css.evidenceText}`}>{passage}</pre>}
    {feedback === true && <p role="status" className={css.muted}>{t('copied')}</p>}
    {feedback === false && <label className={css.citationFallback}>
      {t('copyCitationManual')}<textarea ref={manual} readOnly rows={4} value={citation} onFocus={(event) => { event.currentTarget.select() }} />
    </label>}
    <button type="button" className={css.textButton} onClick={openText}>{t('readFullText')}</button>
  </section>
}

/**
 * Render original text or untrusted Wiki Markdown beside explicit references.
 * @param props - the selected document and its actions.
 * @returns the detail pane.
 */
export function DocumentDetail({
  detail, location, busy, select, close, returnToHealth, parse, classify, buildWiki, focusGraph, remove, organize, t,
}: DetailProps): ReactNode {
  const document = detail.document
  const citations = useMemo(() => topicReferences(detail), [detail])
  const heading = useRef<HTMLHeadingElement>(null)
  const evidenceHeading = useRef<HTMLHeadingElement>(null)
  const fullText = useRef<HTMLElement>(null)
  useEffect(() => { (evidenceHeading.current ?? heading.current)?.focus() }, [document.id, location])
  const labels = useMemo(() => ({ code: { copyLabel: t('copyCode'), copiedLabel: t('copied') }, footnotes: t('links') }), [t])
  const markdown = document.kind === 'wiki' || document.extension === 'md'
  const frontmatter = markdown ? /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u.exec(detail.content)?.[0] : undefined
  const body = frontmatter === undefined ? detail.content : detail.content.slice(frontmatter.length)
  const visualWiki = detail.ingestion?.phase === 'completed'
    && (detail.ingestion.visual || document.status === 'unsupported') && detail.backlinks.some(item => item.kind === 'wiki')
  const refs = (items: readonly KnowledgeDocument[]): ReactNode => items.length === 0
    ? <p className={css.muted}>{t('noLinks')}</p>
    : <ul className={css.references}>{items.map(item => <li key={item.id}>
      <button className={css.textButton} type="button" onClick={() => { select(item.id) }}>{item.title}</button>
    </li>)}</ul>
  return <aside data-knowledge-detail className={css.detail} aria-label={t('documentDetail')} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
    <div className={css.detailHeader}>
      <div><Tag>{t(document.kind)}</Tag><h2 ref={heading} tabIndex={-1}>{document.title}</h2></div>
      <div className={css.actions}>
        {returnToHealth !== undefined && <Button size="sm" variant="outline" onClick={returnToHealth}>{t('healthResume')}</Button>}
        <Button size="sm" onClick={close}>{t('closeDetail')}</Button>
      </div>
    </div>
    {document.wikiNeedsReview && <p className={css.notice}>{t('wikiReviewHint')}</p>}
    {citations.length > 0 && <section>
      <h3>{t('locatedEvidence')}</h3>
      <ul className={css.references}>{citations.map((citation, index) => <li key={index}>
        <button className={css.textButton} type="button" onClick={() => { select(citation.document.id, citation.location) }}>
          {t('verifySource', { title: citation.document.title, location: citation.location.endLine === citation.location.line
            ? t('sourceLine', { line: String(citation.location.line) })
            : t('sourceLines', { start: String(citation.location.line), end: String(citation.location.endLine) }) })}
        </button>
      </li>)}</ul>
    </section>}
    {location !== null && <SourceEvidence detail={detail} location={location} heading={evidenceHeading}
      openText={() => { fullText.current?.focus() }} t={t} />}
    <div className={css.actions}><Tag>{t(document.status)}</Tag>{document.readOnly && <Tag>{t('readOnly')}</Tag>}
      {document.category !== '' && <Tag>{document.category}</Tag>}{document.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}
    </div>
    {detail.policy !== undefined && <section>
      <h3>{t('policyRecordedMetadata')}</h3>
      <dl className={`${css.metadata} ${css.policyMetadata}`}>{policyFields.map((field) => {
        const value = detail.policy?.[field]
        return value === undefined ? null : <div key={field}><dt>{t(fieldKeys[field])}</dt><dd>{value}</dd></div>
      })}{detail.policy.validity === undefined && <div><dt>{t('fieldValidity')}</dt><dd>{t('fieldNotInSource')}</dd></div>}</dl>
      <p className={css.muted}>{t('policyValidityHint')}</p>
    </section>}
    <dl className={css.metadata}><dt>{t('originalPath')}</dt><dd>{document.relativePath}</dd></dl>
    <p className={css.muted}><UploadTime document={document} t={t} /></p>
    <a className={css.download} href={`/api/knowledge/source?id=${encodeURIComponent(document.id)}`} download>{t('downloadOriginal')}</a>
    <div className={css.actions}>
      <Button size="sm" variant="outline" disabled={busy} onClick={organize}>{t('curationTitle')}</Button>
      <Button size="sm" variant="primary" disabled={busy} onClick={buildWiki}>{t('buildWiki')}</Button>
      <Button size="sm" onClick={focusGraph}>{t('graphFocus')}</Button>
      <Button size="sm" disabled={busy} onClick={remove}>{t('deleteDocument')}</Button>
    </div>
    <details><summary>{t('advancedOperations')}</summary><div className={css.actions}>
      {document.kind === 'source' && <Button size="sm" disabled={busy} onClick={() => { parse(document.id) }}>{t(document.status === 'ready' ? 'reparse' : 'parse')}</Button>}
      <Button size="sm" disabled={busy} onClick={(event) => { classify(event.currentTarget) }}>{t('classify')}</Button>
    </div></details>
    <OcrEvidence key={document.id} detail={detail} t={t} />
    {visualWiki ? <p className={css.notice}>{t('visualWikiHint')}</p>
      : document.status !== 'ready' && <p className={css.notice}>{t(document.status === 'unparsed' ? 'parseHint' : document.status === 'failed' ? 'failedHint' : 'unsupportedHint')}</p>}
    {document.error !== undefined && <section><h3>{t('documentWarning')}</h3><p className={css.error}>{document.error}</p></section>}
    <section className={css.documentContent} ref={fullText} tabIndex={location === null ? undefined : -1}
      aria-label={location === null ? undefined : t('readFullText')}>
      {frontmatter !== undefined && <details className={css.documentProperties}>
        <summary>{t('documentProperties')}</summary><pre className={css.sourceText}>{frontmatter}</pre>
      </details>}
      {body === '' ? <p className={css.muted}>{t('emptyText')}</p>
        : markdown ? <MarkdownText text={body} labels={labels} /> : <pre className={css.sourceText}>{body}</pre>}
    </section>
    <section><h3>{t('links')}</h3>{refs(detail.links)}</section>
    <section><h3>{t('backlinks')}</h3>{refs(detail.backlinks)}</section>
    {detail.unresolvedLinks !== undefined && detail.unresolvedLinks.length > 0 && <section>
      <h3>{t('unresolvedLinks')}</h3><p className={css.muted}>{t('unresolvedHint')}</p>
      <ul className={css.references}>{detail.referenceIssues !== undefined && detail.referenceIssues.length > 0
        ? detail.referenceIssues.map((issue, index) => <li key={index}>{issue.target} · {t(issue.reason === 'outside' ? 'referenceOutside' : issue.reason === 'ambiguous' ? 'referenceAmbiguous' : issue.reason === 'invalid' ? 'referenceInvalid' : 'referenceMissing')}{issue.line === undefined ? '' : ` · ${t('sourceLine', { line: String(issue.line) })}`}</li>)
        : detail.unresolvedLinks.map(link => <li key={link}>{link}</li>)}</ul>
    </section>}
  </aside>
}
