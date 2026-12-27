/** Safe document text, extraction status, source metadata and resolved links. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, IconChevronLeftOutline14, IconCloseOutline16, IconDownloadOutline16, IconTrashOutline16, MarkdownText, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeDocument, KnowledgeId, KnowledgeRead } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeDetailLocation, KnowledgeState } from './controller.ts'
import { fieldKeys } from './locales.ts'
import { UploadTime } from './UploadTime.tsx'
import { SourceEvidence } from './SourceEvidence.tsx'
import css from './KnowledgePage.module.css'
import reader from './Reader.module.css'

/** Detail data and page-owned actions. */
interface DetailProps extends PropsLocale<'meridianKnowledge'> {
  readonly detail: KnowledgeRead
  readonly location: KnowledgeDetailLocation | null
  readonly busy: boolean
  readonly select: (id: KnowledgeId, location?: KnowledgeDetailLocation) => void
  readonly close: () => void
  readonly returnToHealth?: () => void
  readonly previous: KnowledgeState['previousDocuments'][number] | undefined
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
  const issues = { empty: t('ocrEmpty'), failed: t('ocrFailed'), limit: t('ocrLimited'), uncertain: t('ocrUncertain') }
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
      {item.issue && <p className={css.notice}>{issues[item.issue]}</p>}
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
    const match = /^〔\d+〕 \[\[([^\]]+)\]\] 第 (\d+)(?:–(\d+))? 行(?:，PDF 第 (\d+) 页)?$/u.exec(line)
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
      references.push({ document, location: { line: first, endLine: end, excerpt,
        ...(match[4] === undefined ? {} : { page: Number(match[4]) }) } })
    }
  }
  return references
}

/**
 * Keep the reader controls in reach while scrolling the document and its source evidence.
 * @param props - the selected document and its actions.
 * @returns the detail pane.
 */
export function DocumentDetail({
  detail, location, busy, select, close, previous, returnToHealth, parse, classify, buildWiki, focusGraph, remove, organize, t,
}: DetailProps): ReactNode {
  const document = detail.document
  const citations = useMemo(() => topicReferences(detail), [detail])
  const heading = useRef<HTMLHeadingElement>(null)
  const evidenceHeading = useRef<HTMLHeadingElement>(null)
  const fullText = useRef<HTMLElement>(null)
  const anchor = useRef<HTMLElement>(null)
  const [reading, setReading] = useState<{ detail: KnowledgeRead; location: KnowledgeDetailLocation; start: number; end: number }>()
  const active = reading?.detail === detail && reading.location === location ? reading : undefined
  useEffect(() => { (anchor.current ?? evidenceHeading.current ?? heading.current)?.focus() }, [document.id, location, active])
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
  return <aside data-knowledge-detail className={`${css.detail} ${reader.drawer}`} aria-label={t('documentDetail')}
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
    <div className={reader.header}>
      <div className={reader.title}>
        <Tag>{t(document.kind)}</Tag>
        <h2 ref={heading} tabIndex={-1} title={document.title}>{document.title}</h2>
      </div>
      <a className={reader.download} href={`/api/knowledge/source?id=${encodeURIComponent(document.id)}`}
        aria-label={t('downloadOriginal')} title={t('downloadOriginal')} download>
        <IconDownloadOutline16 /><span>{t('downloadOriginal')}</span>
      </a>
      <Button size="sm" className={reader.icon} aria-label={t('closeDetail')} title={t('closeDetail')}
        icon={<IconCloseOutline16 />} onClick={close} />
      {(active || previous || returnToHealth) && <div className={reader.back}>
        {active && <Button icon={<IconChevronLeftOutline14 />} size="sm" onClick={() => { setReading(undefined) }}>{t('backToPassage')}</Button>}
        {!active && previous && <Button size="sm" icon={<IconChevronLeftOutline14 />}
          aria-label={t('returnToDocument', { title: previous.title })} title={previous.title}
          onClick={() => { select(previous.id, previous.location ?? undefined) }}>{t('previousDocument')}</Button>}
        {returnToHealth !== undefined && <Button size="sm" onClick={returnToHealth}>{t('healthResume')}</Button>}
      </div>}
    </div>
    <div className={reader.scroll} key={document.id}>
      {document.wikiNeedsReview && <p className={css.notice}>{t('wikiReviewHint')}</p>}
      <div hidden={active !== undefined}>
        {location !== null && <SourceEvidence key={JSON.stringify([document.id, location.line, location.column, location.excerpt])}
          detail={detail} location={location} heading={evidenceHeading}
          openText={(range) => {
            if (range) setReading({ detail, location, ...range })
            else fullText.current?.focus()
          }} t={t} />}
        <div className={reader.meta}>
          <Tag>{t(document.status)}</Tag>
          {document.readOnly && <Tag>{t('readOnly')}</Tag>}
          {document.category !== '' && <Tag>{document.category}</Tag>}
          {document.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}
        </div>
        <dl className={`${css.metadata} ${reader.path}`}><dt>{t('originalPath')}</dt><dd>{document.relativePath}</dd></dl>
        <div className={reader.info}>
          <UploadTime document={document} t={t} />
          <details><summary>{t('advancedOperations')}</summary><div className={css.actions}>
            {document.kind === 'source' && <Button size="sm" disabled={busy} onClick={() => { parse(document.id) }}>{t(document.status === 'ready' ? 'reparse' : 'parse')}</Button>}
            <Button size="sm" disabled={busy} onClick={(event) => { classify(event.currentTarget) }}>{t('classify')}</Button>
          </div></details>
        </div>
        {detail.policy !== undefined && <section>
          <h3>{t('policyRecordedMetadata')}</h3>
          <dl className={`${css.metadata} ${css.policyMetadata}`}>{policyFields.map((field) => {
            const value = detail.policy?.[field]
            return value === undefined ? null : <div key={field}><dt>{t(fieldKeys[field])}</dt><dd>{value}</dd></div>
          })}{detail.policy.validity === undefined && <div><dt>{t('fieldValidity')}</dt><dd>{t('fieldNotInSource')}</dd></div>}</dl>
          <p className={css.muted}>{t('policyValidityHint')}</p>
        </section>}
        <OcrEvidence key={document.id} detail={detail} t={t} />
        {visualWiki ? <p className={css.notice}>{t('visualWikiHint')}</p>
          : document.status !== 'ready' && <p className={css.notice}>{t(document.status === 'unparsed' ? 'parseHint' : document.status === 'failed' ? 'failedHint' : 'unsupportedHint')}</p>}
        {document.error !== undefined && <section><h3>{t('documentWarning')}</h3><p className={css.error}>{document.error}</p></section>}
      </div>
      <section className={css.documentContent} ref={fullText} tabIndex={location === null ? undefined : -1}
        aria-label={location === null ? undefined : t('readFullText')}>
        {active ? <pre className={css.sourceText}>{detail.content.slice(0, active.start)}<mark className={css.highlight}
          ref={anchor} tabIndex={-1}>{detail.content.slice(active.start, active.end)}</mark>{detail.content.slice(active.end)}</pre> : <>
          {frontmatter !== undefined && <details className={css.documentProperties}>
            <summary>{t('documentProperties')}</summary><pre className={css.sourceText}>{frontmatter}</pre>
          </details>}
          {body === '' ? <p className={css.muted}>{t('emptyText')}</p>
            : markdown ? <MarkdownText text={body} labels={labels} /> : <pre className={css.sourceText}>{body}</pre>}
        </>}
      </section>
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
      <div className={reader.links}>
        <section><h3>{t('links')}</h3>{refs(detail.links)}</section>
        <section><h3>{t('backlinks')}</h3>{refs(detail.backlinks)}</section>
      </div>
      {detail.unresolvedLinks !== undefined && detail.unresolvedLinks.length > 0 && <section>
        <h3>{t('unresolvedLinks')}</h3><p className={css.muted}>{t('unresolvedHint')}</p>
        <ul className={css.references}>{detail.referenceIssues !== undefined && detail.referenceIssues.length > 0
          ? detail.referenceIssues.map((issue, index) => <li key={index}>{issue.target} · {t(issue.reason === 'outside' ? 'referenceOutside' : issue.reason === 'ambiguous' ? 'referenceAmbiguous' : issue.reason === 'invalid' ? 'referenceInvalid' : 'referenceMissing')}{issue.line === undefined ? '' : ` · ${t('sourceLine', { line: String(issue.line) })}`}</li>)
          : detail.unresolvedLinks.map(link => <li key={link}>{link}</li>)}</ul>
      </section>}
    </div>
    {!active && <div className={reader.tools}>
      <Button size="sm" variant="outline" disabled={busy} onClick={organize}>{t('curationTitle')}</Button>
      <Button size="sm" aria-label={t('graphFocus')} title={t('graphFocus')} onClick={focusGraph}>{t('graph')}</Button>
      <Button size="sm" disabled={busy} onClick={buildWiki}>{t('buildWiki')}</Button>
      <Button size="sm" disabled={busy} className={`${reader.icon} ${reader.remove}`} aria-label={t('deleteDocument')}
        title={t('deleteDocument')} icon={<IconTrashOutline16 />} onClick={remove} />
    </div>}
  </aside>
}
