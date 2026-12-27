/** Collection-scoped maintenance status, topic navigation and read-only source review. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { Button, IconChevronDownOutline14, IconChevronRightOutline14, IconFolderOpenOutline16, IconRefreshOutline14, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeCollection, KnowledgeLegacySourcePreview, KnowledgeLibrarianStatus } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import { TopicBrowser } from './TopicBrowser.tsx'
import css from './KnowledgePage.module.css'
import center from './Centers.module.css'

type Localized = PropsLocale<'meridianKnowledge'>
type LegacyRow = KnowledgeLegacySourcePreview['items'][number]
type Collection = Pick<KnowledgeCollection, 'id' | 'name' | 'wikiPages' | 'sources'>

const scopePageSize = 24
const rowLabels = { linked: 'librarianLinked', needs_review: 'librarianNeedsReview',
  missing_metadata: 'librarianMissingMetadata', invalid_metadata: 'librarianInvalidMetadata' } as const
const referenceLabels = { matched: 'librarianReferenceMatched', candidate: 'librarianReferenceCandidate',
  ambiguous: 'librarianReferenceAmbiguous', missing: 'librarianReferenceMissing', invalid: 'librarianReferenceInvalid',
  outside: 'librarianReferenceOutside' } as const
const phaseLabels = { idle: 'librarianIdle', running: 'librarianRunning', ready: 'librarianReady', failed: 'librarianFailed' } as const

function LegacyFinding({ item, select, t }: Localized & {
  readonly item: LegacyRow
  readonly select: KnowledgeFace['select']
}): ReactNode {
  const [expanded, setExpanded] = useState(false)
  return <li className={css.librarianRow}>
    <div className={css.librarianRowHeader}>
      <Button size="sm" className={css.textButton} aria-label={t('librarianOpenNamed', { title: item.title })}
        onClick={() => { select(item.id) }}>{item.title}</Button>
      <Tag tone={item.state === 'linked' ? 'success' : 'warning'}>{t(rowLabels[item.state])}</Tag>
    </div>
    <details onToggle={(event) => { setExpanded(event.currentTarget.open) }}>
      <summary>{t('librarianLegacyDetails')}</summary>
      {expanded && <div className={css.librarianEvidence}>
        <code>{item.relativePath}</code>
        {item.references.length === 0 && <p className={css.muted}>{t('librarianReferenceNone')}</p>}
        {item.references.length > 0 && <ul className={css.librarianReferences}>{item.references.map((reference, index) => <li key={index}>
          <p><strong>{t(reference.field === '原文' ? 'librarianFieldOriginal' : 'librarianFieldSource')}</strong> · <span>{reference.label}</span></p>
          <Tag tone={reference.status === 'matched' ? 'success' : 'neutral'}>{t(referenceLabels[reference.status])}</Tag>
          {reference.candidates.length > 0 && <ul className={css.librarianReferences}>{reference.candidates.map(candidate =>
            <li key={candidate.id}>
              <Button size="sm" className={css.textButton} aria-label={t('librarianOpenNamed', { title: candidate.title })}
                onClick={() => { select(candidate.id) }}>{candidate.title}</Button>
              <code>{candidate.relativePath}</code>
            </li>)}</ul>}
        </li>)}</ul>}
        {item.omittedReferences > 0 && <p className={css.muted}>{t('librarianReferenceOmitted', { count: String(item.omittedReferences) })}</p>}
      </div>}
    </details>
  </li>
}

function LegacyPreview({ collectionId, load, select, t }: Localized & {
  readonly collectionId: Collection['id']
  readonly load: KnowledgeFace['legacySourcePreview']
  readonly select: KnowledgeFace['select']
}): ReactNode {
  const [offsets, setOffsets] = useState<readonly number[]>([0])
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState<KnowledgeLegacySourcePreview | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const offset = offsets.at(-1) ?? 0
  useEffect(() => {
    let disposed = false
    void load({ collectionId, offset, limit: scopePageSize }).then((value) => {
      if (!disposed) setPage(value)
    }, (error: unknown) => {
      if (!disposed) setFailure(error instanceof Error ? error.message : String(error))
    })
    return () => { disposed = true }
  }, [attempt, collectionId, load, offset])

  function go(next: readonly number[]): void {
    setPage(null)
    setOffsets(next)
  }

  if (failure !== null) return <div className={css.actions}>
    <p className={css.error} role="alert">{t('error', { message: failure })}</p>
    <Button size="sm" onClick={() => { setFailure(null); setAttempt(attempt + 1) }}>{t('retry')}</Button>
  </div>
  if (page === null) return <p role="status">{t('librarianPreviewLoading')}</p>
  if (page.total === 0) return <p className={css.muted}>{t('librarianPreviewEmpty')}</p>
  const nextOffset = page.nextOffset ?? null
  return <div className={css.librarianStack}>
    <dl className={center.totals}>{(Object.keys(rowLabels) as (keyof typeof rowLabels)[]).map(state => <div key={state}>
      <dt>{t(rowLabels[state])}</dt><dd>{page.summary[state]}</dd>
    </div>)}</dl>
    <ul className={css.librarianRows}>{page.items.map(item => <LegacyFinding key={item.id} item={item} select={select} t={t} />)}</ul>
    {(offsets.length > 1 || nextOffset !== null) && <div className={css.pagination}>
      <Button size="sm" disabled={offsets.length === 1} onClick={() => { go(offsets.slice(0, -1)) }}>{t('previous')}</Button>
      <span>{t('page', { page: String(offsets.length) })}</span>
      <Button size="sm" disabled={nextOffset === null} onClick={() => { if (nextOffset !== null) go([...offsets, nextOffset]) }}>{t('next')}</Button>
    </div>}
  </div>
}

/**
 * Present the selected collection's maintenance state and load topic or source details on demand.
 * @param props - collection scope, maintenance and read actions, and localized copy.
 * @returns the librarian workspace.
 */
export function LibrarianCenter({
  collection, collections, actions, pickCollection, checkHealth, reviewWiki, pollMs, maxSources, t,
}: Localized & {
  readonly collection: Collection | undefined
  readonly collections: readonly Collection[]
  readonly actions: Pick<KnowledgeFace, 'librarianStatus' | 'runLibrarian' | 'legacySourcePreview' | 'collectionTopics'
  | 'runTopicWiki' | 'searchSources' | 'select'>
  readonly pickCollection: (id: string) => void
  readonly checkHealth: () => void
  readonly reviewWiki: () => void
  readonly maxSources: number | undefined
  readonly pollMs: number
}): ReactNode {
  const { librarianStatus, runLibrarian, legacySourcePreview, collectionTopics, runTopicWiki, searchSources, select } = actions
  const collectionId = collection?.id
  const [status, setStatus] = useState<KnowledgeLibrarianStatus | null>(null)
  const [operation, setOperation] = useState<'status' | 'run' | null>('status')
  const [failure, setFailure] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<'topics' | 'preview' | null>(null)
  const [previewVersion, setPreviewVersion] = useState(0)
  const panel = useId()

  useEffect(() => {
    if (collectionId === undefined || operation === null) return
    let disposed = false
    const call = operation === 'run' ? runLibrarian : librarianStatus
    void call({ collectionId }).then((value) => {
      if (disposed) return
      setStatus(value)
      setFailure(null)
      setOperation(null)
      if (operation === 'run') setPreviewVersion(version => version + 1)
    }, (error: unknown) => {
      if (disposed) return
      setFailure(error instanceof Error ? error.message : String(error))
      setOperation(null)
    })
    return () => { disposed = true }
  }, [collectionId, librarianStatus, operation, runLibrarian])

  useEffect(() => {
    if (status?.phase !== 'running' || operation !== null || failure !== null) return
    const timer = setTimeout(() => { setOperation('status') }, pollMs)
    return () => { clearTimeout(timer) }
  }, [failure, operation, pollMs, status])

  const running = operation === 'run' || status?.phase === 'running'
  const statusText = t(running ? 'librarianRunning' : failure !== null ? 'librarianFailed'
    : status === null ? 'loading' : phaseLabels[status.phase])
  const checkedAt = status?.checkedAt
  return <section className={center.library} aria-label={t('librarian')} data-knowledge-librarian>
    {collection === undefined ? <>
      <div className={css.sectionHeader}><h2>{t('librarian')}</h2></div>
      <p className={css.muted}>{t(collections.length ? 'librarianSelectCollection' : 'noDocuments')}</p>
      <div className={center.picker}>
        {collections.map(item => <button key={item.id} type="button" onClick={() => { pickCollection(item.id) }}>
          <IconFolderOpenOutline16 />
          <strong>{item.name}</strong>
          <span>{t('collectionStats', { sources: String(item.sources), wiki: String(item.wikiPages) })}</span>
          <IconChevronRightOutline14 />
        </button>)}
      </div>
    </> : <>
      <section className={css.librarianStack} aria-label={t('librarianStatus')}>
        <div className={css.librarianRowHeader}>
          <h2 className={center.collection}>{collection.name}</h2>
          <div className={css.actions}>
            <Button onClick={checkHealth}>{t('librarianCheckHealth')}</Button>
            <Button variant="primary" icon={<IconRefreshOutline14 />} disabled={running || operation !== null} onClick={() => {
              setFailure(null); setOperation('run')
            }}>{t('librarianRun')}</Button>
          </div>
        </div>
        <div className={center.state} role="status" data-phase={failure !== null ? 'failed' : running ? 'running' : status?.phase}>
          <span>{statusText}</span>
          {checkedAt !== undefined && checkedAt !== null && <span>{t('librarianCheckedAt')} <time dateTime={checkedAt}>
            {new Date(checkedAt).toLocaleString()}
          </time></span>}
        </div>
        {failure !== null && <div className={css.actions}>
          <p className={css.error} role="alert">{t('error', { message: failure })}</p>
          <Button size="sm" onClick={() => { setFailure(null); setOperation('status') }}>{t('retry')}</Button>
        </div>}
        {status !== null && <>
          <dl className={center.totals}>
            <div><dt>{t('librarianSources')}</dt><dd>{status.sources}</dd></div>
            <div><dt>{t('librarianWikiPages')}</dt><dd>{status.wikiPages}</dd></div>
            <div><dt>{t('librarianChanged')}</dt><dd>{status.changed}</dd></div>
            <div><dt>{t('librarianRemoved')}</dt><dd className={status.removed > 0 ? center.failed : undefined}>{status.removed}</dd></div>
            <div><dt>{t('librarianStaleWiki')}</dt><dd className={status.staleWiki > 0 ? center.review : undefined}>{status.staleWiki}</dd></div>
          </dl>
          {status.rulesChanged && <p className={css.notice}>{t('librarianRulesChanged')}</p>}
        </>}
      </section>
      <div className={center.tools}>
        <Button aria-expanded={expanded === 'topics'} aria-controls={panel + '-topics'}
          onClick={() => { setExpanded(expanded === 'topics' ? null : 'topics') }}>{t('librarianTopics')}<IconChevronDownOutline14 /></Button>
        <Button aria-expanded={expanded === 'preview'} aria-controls={panel + '-preview'}
          onClick={() => { setExpanded(expanded === 'preview' ? null : 'preview') }}>{t('librarianPreview')}<IconChevronDownOutline14 /></Button>
        {collection.wikiPages > 0 && <Button onClick={reviewWiki}>{t('reviewWiki')}<IconChevronRightOutline14 /></Button>}
      </div>
      <div id={panel + '-topics'} hidden={expanded !== 'topics'}>
        {expanded === 'topics' && <TopicBrowser id={collection.id} load={collectionTopics} publish={runTopicWiki}
          searchSources={searchSources} select={select} maxSources={maxSources} t={t} />}
      </div>
      <div id={panel + '-preview'} hidden={expanded !== 'preview'}>
        {expanded === 'preview' && <LegacyPreview key={previewVersion} collectionId={collection.id} load={legacySourcePreview} select={select} t={t} />}
      </div>
    </>}
  </section>
}
