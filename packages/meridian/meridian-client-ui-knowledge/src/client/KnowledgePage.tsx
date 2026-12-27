/** Shared fiscal collections, paginated full-text results, source details and an optional reference graph. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  Button, Checkbox, FileTypeIcon, IconDatabaseOutline16, IconEllipsisOutline16, IconFolderClose16, IconFolderOpenOutline16,
  IconPlusOutline16, IconRefreshOutline16, IconSettingsOutline16, IconShieldOutline16, IconTrashOutline16, Menu, Pill, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { CollectionId, KnowledgeCollection, KnowledgeDocument, KnowledgeHealthReport, KnowledgeId, KnowledgeKind, KnowledgeQueryMode, KnowledgeSearch, KnowledgeSearchHit } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { PAGE_SIZE, type KnowledgeFace, type KnowledgeView } from './controller.ts'
import { DocumentDetail } from './DocumentDetail.tsx'
import { HealthDialog } from './HealthDialog.tsx'
import { KnowledgeGraph } from './KnowledgeGraph.tsx'
import { LibrarianCenter } from './LibrarianCenter.tsx'
import { OrganizationCenter, OrganizationOverview } from './OrganizationCenter.tsx'
import { CollectionSettingsDialog, CurationDialog } from './OrganizationDialogs.tsx'
import { ClassificationDialog, CollectionDialog, DeleteDialog, TrashDialog, UploadDialog, WikiDialog } from './dialogs.tsx'
import { UploadTime } from './UploadTime.tsx'
import { KnowledgePanelIcon } from './KnowledgePanelIcon.tsx'
import { LibrarySearch, type SearchFilter } from './LibrarySearch.tsx'
import { SearchPreview, SelectedSources } from './SearchPreview.tsx'
import css from './KnowledgePage.module.css'

/** Slots-derived runtime, localized copy, observable and Remote callbacks. */
export type KnowledgePageProps = PropsRuntime<'main'> & PropsLocale<'meridianKnowledge'> & InjectFace<KnowledgeFace>

/**
 * Render shared collections and the selected document without binding to a chat.
 * @param props - framework-bound state and page callbacks.
 * @returns the global knowledge page.
 */
export function KnowledgePage(props: KnowledgePageProps): ReactNode {
  const { t, ensure, search, select, setView: setActiveView } = props
  const state = props.useKnowledge(value => value)
  const [collectionMenu, setCollectionMenu] = useState<CollectionId | null>(null)
  const pageRoot = useRef<HTMLDivElement>(null)
  const [directoryOpen, setDirectoryOpen] = useState(false)
  const [compact, setCompact] = useState(false)
  const directoryId = useId()
  const switcher = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState(state.request.query)
  const [view, setView] = useState<KnowledgeView>('list')
  const { collectionId } = state.request
  const [chosen, setChosen] = useState<{ collectionId: CollectionId | undefined; documents: readonly KnowledgeSearchHit[] }>({
    collectionId, documents: [],
  })
  const selection = chosen.collectionId === collectionId ? chosen.documents : []
  const [askTarget, setAskTarget] = useState<{
    readonly mode: 'selection' | 'results' | 'collection'
    readonly documents: readonly KnowledgeSearchHit[]
    readonly total: number
  } | null>(null)
  const askOpen = askTarget !== null
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [askFailure, setAskFailure] = useState<string | null>(null)
  const askForm = useId()
  const askInput = useRef<HTMLTextAreaElement>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const healthSequence = useRef(0)
  const [health, setHealth] = useState<{
    readonly sequence: number
    readonly open: boolean
    readonly initial: { readonly collectionId: CollectionId | undefined; readonly report: Promise<KnowledgeHealthReport> }
  } | null>(null)
  const [collectionOpen, setCollectionOpen] = useState(false)
  const [trashOpen, setTrashOpen] = useState(false)
  const [guideId, setGuideId] = useState<CollectionId | null>(null)
  const [curationDocument, setCurationDocument] = useState<KnowledgeDocument | null>(null)
  const [deletion, setDeletion] = useState<{ kind: 'documents'; documents: readonly KnowledgeDocument[] } | { kind: 'collection'; collection: KnowledgeCollection } | null>(null)
  const [classification, setClassification] = useState<KnowledgeDocument | null>(null)
  const classificationTrigger = useRef<HTMLButtonElement | null>(null)
  const [wikiIds, setWikiIds] = useState<readonly KnowledgeId[] | null>(null)
  useEffect(() => {
    setActiveView('list')
    ensure()
    return () => { setActiveView(null) }
  }, [ensure, setActiveView])
  useEffect(() => { if (askOpen) askInput.current?.focus() }, [askOpen])
  useEffect(() => {
    if (classification !== null || state.busy) return
    classificationTrigger.current?.focus()
    classificationTrigger.current = null
  }, [classification, state.busy])
  if (chosen.collectionId !== collectionId) {
    setChosen({ collectionId, documents: [] })
    setAskTarget(null)
  }
  useEffect(() => {
    if (pageRoot.current) pageRoot.current.scrollTop = 0
  }, [collectionId, view, state.request.cursor, state.request.offset])

  const catalog = state.catalog
  const detail = state.detail
  const returningFromDetail = health !== null && !health.open && detail !== null && !state.reading && view !== 'organization'
  const collections = catalog?.collections ?? []
  const totalDocuments = collections.reduce((sum, item) => sum + item.documents, 0)
  const readyDocuments = collections.reduce((sum, item) => sum + item.ready, 0)
  const activeCollection = collections.find(item => item.id === collectionId)
  const scopeName = activeCollection?.name ?? t('allCollections')
  const scopeDocuments = activeCollection?.documents ?? totalDocuments
  const activeFilters = Number(state.request.kind !== undefined) + Number(state.request.category !== undefined)
    + Number(state.request.extension !== undefined) + Number(state.request.mode !== undefined && state.request.mode !== 'all')
    + Number(state.request.quality !== undefined)
  const numberOnly = state.request.field === 'number'
  const selectedIds = new Set(selection.map(item => item.id))
  const pageIds = new Set(state.result.items.map(item => item.id))
  const selectedOnPage = state.result.items.filter(item => selectedIds.has(item.id)).length
  const coverage = state.result.coverage
  const offset = state.request.offset ?? 0
  const nextOffset = state.result.nextOffset ?? offset + PAGE_SIZE
  const hasNext = state.result.nextCursor === undefined ? nextOffset < state.result.total : state.result.nextCursor !== null
  const previousPage = state.previousPages.at(-1)
  const maxSources = catalog?.maxWikiSources
  const overLimit = maxSources !== undefined && selection.length > maxSources
  const resultDocuments = state.result.items.slice(0, maxSources)
  const canAskResults = (state.request.query.trim() !== '' || activeFilters > 0 || numberOnly)
    && !state.searching && resultDocuments.length > 0 && selection.length === 0
  const askDocuments = askTarget?.documents ?? []
  const askLimitExceeded = maxSources !== undefined && askDocuments.length > maxSources
  const curationLabels = { awaiting_parse: 'curationAwaitingParse', unavailable: 'curationUnavailable', imported: 'curationImported',
    unorganized: 'curationUnorganized', draft: 'curationDraft', pending_review: 'curationPendingReview', reviewed: 'curationReviewed', organized: 'curationOrganized' } as const
  const ingestionLabels = { queued: 'ingestionQueued', running: 'ingestionRunning', completed: 'ingestionCompleted',
    failed: 'ingestionFailed', interrupted: 'ingestionInterrupted', blocked: 'ingestionBlocked' } as const

  function organizationBadge(document: KnowledgeSearchHit): ReactNode {
    const { ingestion, curationState } = document
    const curated = curationState === 'reviewed' || curationState === 'organized'
    const showCuration = curationState !== undefined && !['awaiting_parse', 'unavailable', 'unorganized'].includes(curationState)
    if (ingestion !== undefined && !curated && (ingestion.phase !== 'completed' || !showCuration)) {
      const visual = ingestion.phase === 'completed' && (ingestion.visual || document.status === 'unsupported')
      return <Tag tone="warning">{t(visual ? 'visualReview' : ingestionLabels[ingestion.phase])}</Tag>
    }
    return showCuration ? <Tag tone={curated ? 'success' : 'neutral'}>{t(curationLabels[curationState])}</Tag> : null
  }

  function showView(next: KnowledgeView, focus?: KnowledgeId): void {
    if (next === view && focus === undefined) return
    if (focus === undefined) setActiveView(next)
    else setActiveView(next, focus)
    setView(next)
  }

  function filter(field: 'collectionId' | SearchFilter, value: string): void {
    const { cursor: _cursor, ...previous } = state.request
    const next = { ...previous, offset: 0 }
    if (field === 'collectionId') {
      if (directoryOpen) { setDirectoryOpen(false); switcher.current?.focus() }
      if (value === '') delete next.collectionId
      else next.collectionId = value as CollectionId
      if (next.collectionId === collectionId) return
    } else if (field === 'kind') {
      if (value === '') delete next.kind
      else next.kind = value as KnowledgeKind
    } else if (field === 'quality') {
      if (value === '') delete next.quality
      else next.quality = value as NonNullable<KnowledgeSearch['quality']>
    } else if (field === 'mode') {
      next.mode = value as KnowledgeQueryMode
    } else if (field === 'field') {
      next.field = value as NonNullable<KnowledgeSearch['field']>
      if (next.field === 'number') delete next.mode
    } else if (field === 'extension') {
      if (value === '') delete next.extension
      else next.extension = value
    } else if (value === '') delete next.category
    else next.category = value
    search(next)
  }

  function openQuestion(mode: 'selection' | 'results' | 'collection'): void {
    const documents = mode === 'results' ? resultDocuments : mode === 'selection' ? selection : []
    setAskTarget({ mode, documents, total: state.result.total })
    setAskFailure(null)
    askInput.current?.focus()
  }

  function nextPage(): void {
    const { offset: _offset, cursor: _cursor, ...query } = state.request
    const cursor = state.result.nextCursor
    search({ ...query, ...(cursor == null ? { offset: nextOffset } : { cursor }) })
  }

  function toggle(id: KnowledgeId, checked: boolean): void {
    setAskTarget(null)
    const document = state.result.items.find(item => item.id === id)
    const rest = selection.filter(item => item.id !== id)
    setChosen({ collectionId, documents: checked && document !== undefined ? [...rest, document] : rest })
  }

  function selectPage(checked: boolean): void {
    setAskTarget(null)
    const kept = selection.filter(item => !pageIds.has(item.id))
    setChosen({ collectionId, documents: checked ? [...kept, ...state.result.items] : kept })
  }

  function searchFor(value: string): void {
    const { cursor: _cursor, passageLimit: _passageLimit, ...next } = state.request
    search({ ...next, query: value, offset: 0, ...(value.trim() === '' ? {} : { passageLimit: 3 }) })
  }

  function inspectQuality(group: 'review' | 'unavailable'): void {
    const { cursor: _cursor, passageLimit: _passageLimit, ...next } = state.request
    setQuery('')
    search({ ...next, query: '', quality: group, offset: 0 })
  }

  function openHit(hit: KnowledgeSearchHit): void {
    if (!hit.match) select(hit.id)
    else select(hit.id, { ...hit.match, sourceUpdatedAt: hit.updatedAt,
      ...(hit.additionalMatches === undefined ? {} : { additionalMatches: hit.additionalMatches }) })
  }

  function reviewWiki(): void {
    if (collectionId === undefined) return
    props.closeDetail()
    setAskTarget(null)
    setQuery('')
    search({ collectionId, query: '', kind: 'wiki', quality: 'review', offset: 0 })
    showView('list')
  }

  function clearFilters(): void {
    const { cursor: _cursor, kind: _kind, category: _category, extension: _extension,
      mode: _mode, quality: _quality, ...next } = state.request
    search({ ...next, offset: 0 })
  }

  async function submitQuestion(): Promise<void> {
    if (asking || question.trim() === '' || askTarget === null || askLimitExceeded) return
    setAsking(true)
    setAskFailure(null)
    try {
      await props.askKnowledge({
        question: question.trim(),
        ...(collectionId === undefined ? {} : { collectionId }),
        ...(askTarget.mode === 'collection' ? {} : { documentIds: askDocuments.map(item => item.id) }),
      })
      setAskTarget(null)
      setQuestion('')
    } catch (error) {
      setAskFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setAsking(false)
    }
  }

  function startHealth(): void {
    const report = props.scanHealth(collectionId === undefined ? {} : { collectionId })
    void report.catch((_error: unknown) => undefined) // The dialog reads the original result after mounting.
    setHealth({ open: true, sequence: ++healthSequence.current, initial: { collectionId, report } })
  }

  function showHealth(): void {
    if (health === null) startHealth()
    else setHealth({ ...health, open: true })
  }

  return <div ref={pageRoot} className={css.page} data-knowledge>
    <header className={css.header}>
      <div className={css.brand}>
        <span className={css.brandIcon}><KnowledgePanelIcon size={24} /></span>
        <h1 title={t('subtitle')}>{t('title')}</h1>
      </div>
      <div className={css.headerActions}>
        {view !== 'organization' && <Button className={css.refreshButton} aria-label={t('refresh')} title={t('refresh')} icon={<IconRefreshOutline16 size={17} />}
          onClick={props.refresh} disabled={state.busy} />}
        {!returningFromDetail && <Button icon={<IconShieldOutline16 size={17} />} disabled={catalog === null || state.busy}
          onClick={showHealth}>{t(health !== null && !health.open ? 'healthResume' : 'healthCheck')}</Button>}
        <Button variant="primary" className={css.uploadButton} icon={<IconPlusOutline16 size={17} />} disabled={catalog === null || collections.length === 0} onClick={() => { setUploadOpen(true) }}>{t('upload')}</Button>
      </div>
    </header>

    <nav className={css.pageNav} aria-label={t('knowledgeViews')}>
      <Pill active={view === 'list'} aria-pressed={view === 'list'} onClick={() => { props.closeDetail(); showView('list') }}>{t('list')}</Pill>
      <Pill active={view === 'graph'} aria-pressed={view === 'graph'} onClick={() => { props.closeDetail(); showView('graph') }}>{t('graph')}</Pill>
      <Pill active={view === 'organization'} aria-pressed={view === 'organization'} disabled={catalog === null} onClick={() => { props.closeDetail(); showView('organization') }}>{t('organizationCenter')}</Pill>
      <Pill active={view === 'librarian'} aria-pressed={view === 'librarian'} disabled={catalog === null} onClick={() => { props.closeDetail(); showView('librarian') }}>{t('librarian')}</Pill>
    </nav>
    {catalog !== null && view === 'list' && <OrganizationOverview key={collectionId ?? 'all'} actions={props} collectionId={collectionId}
      pollMs={catalog.ingestionPollMs} t={t}
      show={() => { props.closeDetail(); showView('organization') }} />}
    {state.failure !== null && <div role="alert" className={css.error}>{t('error', { message: state.failure })}</div>}
    {state.status === 'loading' && <p role="status">{t('loading')}</p>}
    {state.status === 'error' && catalog === null && <Button onClick={props.refresh}>{t('retry')}</Button>}
    <div className={css.body}>
      <nav className={css.collections} aria-label={t('collections')} data-expanded={directoryOpen} onKeyDown={(event) => {
        if (event.key === 'Escape' && directoryOpen) { setDirectoryOpen(false); switcher.current?.focus() }
      }}>
        <button type="button" className={css.switcher} ref={switcher} aria-expanded={directoryOpen} aria-controls={directoryId}
          aria-label={t('switchCollection', { name: scopeName })} onClick={() => { setDirectoryOpen(!directoryOpen) }}>
          <IconFolderOpenOutline16 /><strong>{scopeName}</strong><span>{scopeDocuments}</span>
        </button>
        <div id={directoryId} className={css.directory}>
          <div className={css.sidebarHeading}>{t('collections')}</div>
          <div className={css.collectionEntries}>
            <button type="button" className={css.collection} aria-pressed={collectionId === undefined} onClick={() => { filter('collectionId', '') }}>
              <IconDatabaseOutline16 size={17} /><strong>{t('allCollections')}</strong><span>{totalDocuments}</span>
            </button>
            {collections.map(item => <div key={item.id} className={css.collectionRow}>
              <button type="button" className={css.collection} aria-pressed={collectionId === item.id}
                title={item.name + ' · ' + t('collectionStats', { sources: String(item.sources), wiki: String(item.wikiPages) })}
                onClick={() => { filter('collectionId', item.id) }}>
                {collectionId === item.id ? <IconFolderOpenOutline16 size={17} /> : <IconFolderClose16 size={17} />}
                <strong>{item.name}</strong><span>{item.documents}</span>
              </button>
              <Menu open={collectionMenu === item.id} portal compact autoFocus align="end"
                anchor={<button type="button" className={css.iconButton} disabled={state.busy} aria-haspopup="menu"
                  aria-expanded={collectionMenu === item.id} aria-label={t('collectionActions', { name: item.name })}
                  title={t('collectionActions', { name: item.name })} onClick={() => { setCollectionMenu(collectionMenu === item.id ? null : item.id) }}>
                  <IconEllipsisOutline16 />
                </button>}
                items={[
                  { id: 'settings', icon: <IconSettingsOutline16 />, label: t('collectionSettingsNamed', { name: item.name }) },
                  { id: 'delete', icon: <IconTrashOutline16 />, label: t('deleteCollectionNamed', { name: item.name }), danger: true },
                ]}
                onSelect={(action) => {
                  setCollectionMenu(null)
                  if (action === 'settings') setGuideId(item.id)
                  if (action === 'delete') setDeletion({ kind: 'collection', collection: item })
                }} onClose={() => { setCollectionMenu(null) }} />
            </div>)}
          </div>
          <div className={css.directoryActions}>
            <Button icon={<IconPlusOutline16 />} disabled={catalog === null || state.busy} onClick={() => { setCollectionOpen(true) }}>{t('createCollection')}</Button>
            <Button icon={<IconTrashOutline16 />} disabled={state.busy} onClick={() => { setTrashOpen(true); props.loadTrash() }}>{t('trash')}</Button>
          </div>
          {catalog !== null && <p className={css.summary}>{t('summary', { documents: String(totalDocuments), ready: String(readyDocuments), pending: String(totalDocuments - readyDocuments) })}</p>}
        </div>
      </nav>
      <main className={css.content}>
        {view === 'librarian' && catalog !== null && <LibrarianCenter key={collectionId ?? 'all'}
          actions={props} collection={activeCollection} collections={collections} pollMs={catalog.ingestionPollMs} maxSources={maxSources}
          pickCollection={(id) => { filter('collectionId', id) }} checkHealth={startHealth} reviewWiki={reviewWiki} t={t} />}
        {view === 'organization' && catalog !== null && <OrganizationCenter key={state.request.collectionId ?? 'all'}
          actions={props} collections={collections}
          {...(state.request.collectionId === undefined ? {} : { collectionId: state.request.collectionId })}
          pollMs={catalog.ingestionPollMs} t={t} />}
        {(view === 'list' || view === 'graph') && <>
          <section className={css.workbench} aria-label={t('searchWorkspace')}>
            <h2 className={css.srOnly}>{scopeName}</h2>
            <LibrarySearch state={state} list={view === 'list'} query={query} setQuery={setQuery} submit={searchFor}
              filter={filter} clearFilters={clearFilters} t={t} askOpen={askOpen} askForm={askForm}
              askDisabled={catalog === null || scopeDocuments === 0 || asking || overLimit}
              toggleQuestion={() => { if (askOpen) setAskTarget(null); else openQuestion(selection.length > 0 ? 'selection' : 'collection') }}>
              {view === 'list' && <div className={css.toolbar} data-counts={Boolean(state.result.qualityCounts)}>
                {pageIds.size > 0 && <input type="checkbox" className={css.selectPage} title={t('selectPage')} aria-label={t('selectPage')}
                  ref={(element) => { if (element) element.indeterminate = selectedOnPage > 0 && selectedOnPage < pageIds.size }}
                  checked={selectedOnPage === pageIds.size} disabled={state.searching || state.searchFailure !== null}
                  onChange={(event) => { selectPage(event.currentTarget.checked) }} />}
                <span className={css.muted} role="status">{state.searching ? t('loading') : state.searchFailure === null
                  ? t('resultCount', { count: String(state.result.total) }) : null}</span>
                {coverage && <details className={css.coverageDetails}>
                  <summary aria-label={t('coverageDetails')} title={t('coverageDetails')}>
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
                      <circle cx="8" cy="8" r="6.2"/><path d="M8 7v4.4M8 4.5v1.3"/>
                    </svg>
                  </summary>
                  <p>{t('searchCoverage', { total: String(coverage.documents), ready: String(coverage.ready),
                    unparsed: String(coverage.unparsed), unavailable: String(coverage.failed + coverage.unsupported),
                    warned: String(coverage.warned) })} {t('qualityHelp')}</p>
                </details>}
                {canAskResults && <Button size="sm" variant="outline" disabled={asking} aria-controls={askForm}
                  onClick={() => { openQuestion('results') }}>
                  {resultDocuments.length === state.result.total ? t('askResults') : t('askPageResults', { count: String(resultDocuments.length) })}
                </Button>}
                <label className={css.sort} title={t('sort')}>
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 13V3L2 6m9-3v10l3-3"/>
                  </svg>
                  <select aria-label={t('sort')} className={css.select} value={state.request.sort ?? 'relevance'} onChange={(event) => {
                    const { cursor: _cursor, ...next } = state.request
                    search({ ...next, sort: event.target.value as NonNullable<KnowledgeSearch['sort']>, offset: 0 })
                  }}>
                    <option value="relevance">{t('sortRelevance')}</option>
                    <option value="title_asc">{t('sortTitleAsc')}</option><option value="title_desc">{t('sortTitleDesc')}</option>
                    <option value="updated_desc">{t('sortUpdatedDesc')}</option><option value="updated_asc">{t('sortUpdatedAsc')}</option>
                    <option value="size_desc">{t('sortSizeDesc')}</option><option value="size_asc">{t('sortSizeAsc')}</option>
                    <option value="status">{t('sortStatus')}</option>
                  </select>
                </label>
                <button type="button" className={css.iconButton} title={t(compact ? 'showPreviews' : 'compactRows')}
                  aria-label={t(compact ? 'showPreviews' : 'compactRows')} onClick={() => { setCompact(!compact) }}>
                  <svg aria-hidden="true" width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
                    <path d={compact ? 'M2 3h12M2 6h7M2 10h12M2 13h7' : 'M2 3h1m3 0h8M2 8h1m3 0h8M2 13h1m3 0h8'} />
                  </svg>
                </button>
              </div>}
            </LibrarySearch>
            {view === 'list' && <div id={askForm} hidden={!askOpen}>
              <form className={css.askForm} onSubmit={(event) => { event.preventDefault(); void submitQuestion() }}>
                {askTarget?.mode === 'results'
                  ? <details className={css.selectionDetails}><summary>{t('askResultsScope', {
                    count: String(askDocuments.length), total: String(askTarget.total), name: scopeName,
                  })}</summary>
                  <ul>{askDocuments.map(item => <li key={item.id}>{item.title} · {item.relativePath}</li>)}</ul>
                  </details>
                  : <p className={css.askScope}>{askTarget?.mode === 'selection'
                    ? t('askSelectionScope', { count: String(askDocuments.length) }) : t('askCollectionScope', { name: scopeName })}</p>}
                {askTarget?.mode === 'selection' && <details className={css.selectionDetails}>
                  <summary>{t('askSources')}</summary>
                  <ul>{askDocuments.map(item => <li key={item.id}>{item.title} · {item.relativePath}</li>)}</ul>
                </details>}
                {askDocuments.some(item => item.quality !== 'readable')
                  && <p className={css.notice}>{t('askEvidenceWarning')}</p>}
                {askLimitExceeded && <p role="alert" className={css.error}>{t('selectionLimit', { limit: String(maxSources) })}</p>}
                <label htmlFor={`${askForm}-question`}>{t('askQuestion')}</label>
                <textarea className={css.textarea} id={`${askForm}-question`} ref={askInput} rows={3} maxLength={10000} required disabled={asking}
                  placeholder={t('askQuestionPlaceholder')} value={question} onChange={(event) => { setQuestion(event.target.value) }} />
                {askFailure !== null && <p className={css.error} role="alert">{t('askFailure', { message: askFailure })}</p>}
                <div className={css.actions}>
                  <Button type="submit" variant="primary" disabled={asking || question.trim() === '' || scopeDocuments === 0 || askLimitExceeded}>
                    {t(asking ? 'askStarting' : 'askSubmit')}
                  </Button>
                  <Button disabled={asking} onClick={() => { setAskTarget(null) }}>{t('cancel')}</Button>
                </div>
              </form>
            </div>}
          </section>
          {view === 'list' ? <>
            {state.searchFailure !== null && <div className={css.searchFailure} role="alert">
              <p className={css.error}>{t('searchFailure', { message: state.searchFailure })}</p>
              {state.request.cursor === undefined
                ? <Button size="sm" onClick={() => { search(state.request) }}>{t('retry')}</Button>
                : <Button size="sm" onClick={() => { searchFor(state.request.query) }}>{t('restartSearch')}</Button>}
            </div>}
            {state.result.outcome === 'incomplete' && <p className={css.notice}>{t('incompleteSearch')}</p>}
            {selection.length > 0 && <div className={css.selection}>
              <details className={css.selectionDetails}><summary>{t('selectedCount', { count: String(selection.length) })}</summary>
                <SelectedSources documents={selection} collections={collections} open={openHit}
                  remove={(id) => { toggle(id, false) }} t={t} />
              </details>
              {overLimit && <span role="alert" className={css.error}>{t('selectionLimit', { limit: String(maxSources) })}</span>}
              <Button size="sm" variant="primary" disabled={asking || overLimit} onClick={() => { openQuestion('selection') }}>{t('askSelection')}</Button>
              <Button size="sm" variant="outline" disabled={state.busy || overLimit} onClick={() => { setWikiIds(selection.map(item => item.id)) }}>{t('buildWikiSelected', { count: String(selection.length) })}</Button>
              <Button size="sm" disabled={state.busy} title={t('deleteSelected', { count: String(selection.length) })}
                aria-label={t('deleteSelected', { count: String(selection.length) })} icon={<IconTrashOutline16 />}
                onClick={() => { setDeletion({ kind: 'documents', documents: selection }) }} />
              <Button size="sm" onClick={() => { setChosen({ collectionId, documents: [] }); setAskTarget(null) }}>{t('clearSelection')}</Button>
            </div>}
            <div aria-busy={state.searching}>
              {state.result.items.length === 0 && !state.searching && state.searchFailure === null && <div className={css.empty}>
                <p>{t(scopeDocuments === 0 ? 'noDocuments' : 'noMatches')}</p>
                {scopeDocuments > 0 && <div className={css.actions}>
                  {(numberOnly || state.request.field === 'title') && <Button size="sm" onClick={() => { filter('field', 'all') }}>{t('searchAllFields')}</Button>}
                  {state.request.mode === 'phrase' && <Button size="sm" onClick={() => { filter('mode', 'all') }}>{t('searchAllWords')}</Button>}
                  {!numberOnly && (state.request.mode ?? 'all') === 'all' && /\s/u.test(state.request.query.trim()) &&
                    <Button size="sm" onClick={() => { filter('mode', 'any') }}>{t('searchAnyWords')}</Button>}
                  {(state.request.query || activeFilters > 0 || numberOnly || state.request.field === 'title') &&
                    <Button size="sm" onClick={() => {
                      setQuery('')
                      search({ query: '', ...(collectionId ? { collectionId } : {}), offset: 0 })
                    }}>{t('resetResults')}</Button>}
                  {coverage !== undefined && coverage.warned > 0 && <Button size="sm" onClick={() => { inspectQuality('review') }}>{t('reviewUnsearched')}</Button>}
                  {coverage !== undefined && coverage.documents > coverage.ready && <Button size="sm" onClick={() => { inspectQuality('unavailable') }}>{t('showUnavailable')}</Button>}
                </div>}
              </div>}
              <ul className={css.documentList} data-compact={compact}>{state.result.items.map(document => <li
                data-knowledge-document key={document.id} className={css.document}
                data-selected={state.selectedId === document.id || selectedIds.has(document.id) || undefined}>
                <Checkbox checked={selectedIds.has(document.id)} onChange={(checked) => { toggle(document.id, checked) }} label={t('chooseForWiki', { title: document.title })} className={css.rowCheckbox} />
                <button type="button" className={css.documentButton} aria-label={t('openDocument', { title: document.title })} onClick={() => { openHit(document) }}>
                  <span className={css.fileIcon} data-kind={document.kind}>
                    {document.kind === 'wiki' ? <KnowledgePanelIcon size={20} />
                      : document.extension === 'txt' ? <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none"
                        stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7zM12 2v5h5M6.5 10h7m-7 3h5" />
                      </svg> : <FileTypeIcon path={document.name} size={26} />}
                  </span>
                  <strong>{document.title}</strong>
                  <span className={css.documentMeta}>
                    <span>{document.curationState === 'imported' && document.kind === 'wiki' ? t('curationImported') : t(document.kind)}</span>
                    {collectionId === undefined && <span>{collections.find(item => item.id === document.collectionId)?.name}</span>}
                    {document.category && !['originals', 'wiki', 'raw'].includes(document.category) && <span>{document.category}</span>}
                    <span>{document.extension.toUpperCase()}</span>
                    {document.uploadedAt !== undefined && <UploadTime document={document} t={t} />}
                  </span>
                  {document.policy !== undefined && <span className={css.policyMeta}>
                    {document.policy.documentNumber !== undefined && <span>{document.policy.documentNumber}</span>}
                    {document.policy.issuer !== undefined && <span>{document.policy.issuer}</span>}
                    {document.policy.issueDate !== undefined && <span>{document.policy.issueDate}</span>}
                  </span>}
                  {(!compact || document.match || document.matchedBy) && <SearchPreview hit={document} t={t} />}
                </button>
                <div className={css.badges}>
                  {document.status !== 'ready' ? <Tag tone={document.status === 'failed' ? 'danger' : 'warning'}>{t(document.status)}</Tag>
                    : document.quality === 'readable' && <span className={css.ready}>{t(document.status)}</span>}
                  {document.wikiNeedsReview && <Tag tone="warning">{t('wikiNeedsReview')}</Tag>}
                  {document.ocr && <Tag>{t('ocrLabel')}</Tag>}
                  {!document.wikiNeedsReview && document.quality === 'review' && <Tag tone="warning">{t('parseWarning')}</Tag>}
                  {!(document.curationState === 'imported' && document.kind === 'wiki' && !document.ingestion) && organizationBadge(document)}
                </div>
              </li>)}</ul>
              {(previousPage !== undefined || hasNext) && <div className={css.pagination}>
                <Button size="sm" disabled={state.searching || previousPage === undefined} onClick={() => { if (previousPage !== undefined) search(previousPage) }}>{t('previous')}</Button>
                <span>{t('page', { page: String(state.previousPages.length + 1) })}</span>
                <Button size="sm" disabled={state.searching || !hasNext} onClick={nextPage}>{t('next')}</Button>
              </div>}
            </div>
          </> : <KnowledgeGraph graph={state.graph} loading={state.graphLoading} failure={state.graphFailure}
            focus={state.graphFocus} options={state.graphOptions} setOptions={props.setGraphOptions} focusGraph={props.setGraphFocus}
            retry={props.retryGraph} openDocument={select} t={t} />}
        </>}
      </main>
      {view !== 'organization' && (state.reading ? <aside className={css.detail}><p role="status">{t('loading')}</p></aside>
        : detail !== null && <DocumentDetail
          previous={state.previousDocuments.at(-1)}
          detail={detail} location={state.location} busy={state.busy} select={select} close={props.closeDetail} parse={props.parse}
          {...(returningFromDetail ? { returnToHealth: showHealth } : {})}
          classify={(trigger) => { classificationTrigger.current = trigger; setClassification(detail.document) }}
          buildWiki={() => { setWikiIds([detail.document.id]) }}
          focusGraph={() => { props.closeDetail(); showView('graph', detail.document.id) }}
          remove={() => { setDeletion({ kind: 'documents', documents: [detail.document] }) }}
          organize={() => { setCurationDocument(detail.document) }} t={t} />)}
    </div>
    {uploadOpen && catalog !== null && <UploadDialog
      catalog={catalog} initialCollection={state.request.collectionId} upload={props.uploadDocument}
      createBatch={props.createUploadBatch} finishBatch={props.finishUploadBatch} openOrganization={(id) => {
        props.closeDetail()
        filter('collectionId', id)
        showView('organization')
      }}
      close={() => { setUploadOpen(false) }} failure={state.failure} t={t} />}
    {health !== null && <HealthDialog key={health.sequence} collections={collections} initial={health.initial} open={health.open}
      scan={props.scanHealth} repair={props.repairHealth} busy={state.busy} close={() => { setHealth(null) }}
      openDocument={(id, location) => { setHealth({ ...health, open: false }); showView('list'); select(id, location) }} t={t} />}
    {collectionOpen && catalog !== null && <CollectionDialog
      catalog={catalog} busy={state.busy} create={props.createCollection} failure={state.failure} t={t}
      close={() => { setCollectionOpen(false) }} created={(id) => { setCollectionOpen(false); setQuery(''); showView('list'); setGuideId(id) }} />}
    {deletion !== null && <DeleteDialog
      names={deletion.kind === 'collection' ? [deletion.collection.name] : deletion.documents.map(item => item.name)}
      collection={deletion.kind === 'collection'} count={deletion.kind === 'collection' ? deletion.collection.documents : deletion.documents.length}
      busy={state.busy} failure={state.failure} t={t} close={() => { setDeletion(null) }}
      remove={async () => {
        const ok = deletion.kind === 'collection' ? await props.deleteCollection(deletion.collection.id)
          : await props.deleteDocuments(deletion.documents.map(item => item.id))
        if (ok) { setDeletion(null); setAskTarget(null); setChosen({ collectionId, documents: [] }); if (deletion.kind === 'collection') { setQuery(''); showView('list') } }
      }} />}
    {trashOpen && <TrashDialog trash={state.trash} loading={state.trashLoading} busy={state.busy} failure={state.failure} t={t}
      restoreDocuments={props.restoreDocuments} restoreCollection={props.restoreCollection}
      previewPurge={props.previewPurge} purgeTrash={props.purgeTrash} close={() => { setTrashOpen(false) }} />}
    {guideId !== null && <CollectionSettingsDialog id={guideId} actions={props} t={t} close={() => { setGuideId(null) }} />}
    {curationDocument !== null && catalog !== null && <CurationDialog
      document={curationDocument} actions={props}
      pollMs={catalog.ingestionPollMs}
      t={t} close={() => { setCurationDocument(null) }} />}
    {classification !== null && <ClassificationDialog
      document={classification} busy={state.busy} save={props.classify}
      close={() => { setClassification(null) }}
      failure={state.failure} t={t} />}
    {wikiIds !== null && <WikiDialog
      ids={wikiIds} busy={state.busy} run={props.buildWiki} close={() => { setWikiIds(null) }} failure={state.failure} t={t} />}
  </div>
}
