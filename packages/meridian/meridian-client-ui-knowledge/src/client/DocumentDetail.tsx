/** Safe document text, extraction status, source metadata and resolved links. */
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Button, MarkdownText, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeDocument, KnowledgeId, KnowledgeRead } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { UploadTime } from './UploadTime.tsx'
import css from './KnowledgePage.module.css'

/** Detail data and page-owned actions. */
interface DetailProps extends PropsLocale<'meridianKnowledge'> {
  readonly detail: KnowledgeRead
  readonly busy: boolean
  readonly select: (id: KnowledgeId) => void
  readonly close: () => void
  readonly returnToHealth?: () => void
  readonly parse: (id: KnowledgeId) => void
  readonly classify: () => void
  readonly buildWiki: () => void
  readonly focusGraph: () => void
  readonly remove: () => void
  readonly organize: () => void
}

/**
 * Render original text or untrusted Wiki Markdown beside explicit references.
 * @param props - the selected document and its actions.
 * @returns the detail pane.
 */
export function DocumentDetail({
  detail, busy, select, close, returnToHealth, parse, classify, buildWiki, focusGraph, remove, organize, t,
}: DetailProps): ReactNode {
  const document = detail.document
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [document.id])
  const labels = useMemo(() => ({ code: { copyLabel: t('copyCode'), copiedLabel: t('copied') }, footnotes: t('links') }), [t])
  const markdown = document.kind === 'wiki' || document.extension === 'md'
  const frontmatter = markdown ? /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u.exec(detail.content)?.[0] : undefined
  const body = frontmatter === undefined ? detail.content : detail.content.slice(frontmatter.length)
  const visualWiki = document.status === 'unsupported' && detail.ingestion?.phase === 'completed' && detail.backlinks.some(item => item.kind === 'wiki')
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
    <div className={css.actions}><Tag>{t(document.status)}</Tag>{document.readOnly && <Tag>{t('readOnly')}</Tag>}
      {document.category !== '' && <Tag>{document.category}</Tag>}{document.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}
    </div>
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
      <Button size="sm" disabled={busy} onClick={classify}>{t('classify')}</Button>
    </div></details>
    {document.status !== 'ready' && <p className={css.notice}>{t(document.status === 'unparsed' ? 'parseHint' : document.status === 'failed' ? 'failedHint' : visualWiki ? 'visualWikiHint' : 'unsupportedHint')}</p>}
    {document.error !== undefined && <section><h3>{t('documentWarning')}</h3><p className={css.error}>{document.error}</p></section>}
    <div className={css.documentContent}>
      {frontmatter !== undefined && <details className={css.documentProperties}>
        <summary>{t('documentProperties')}</summary><pre className={css.sourceText}>{frontmatter}</pre>
      </details>}
      {body === '' ? <p className={css.muted}>{t('emptyText')}</p>
        : markdown ? <MarkdownText text={body} labels={labels} /> : <pre className={css.sourceText}>{body}</pre>}
    </div>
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
