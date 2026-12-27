/** One home-page work list for organization results, versions, execution logs and upload batches. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { Button, FileTypeIcon, IconChevronRightOutline14, IconRefreshOutline14, IconSearchOutline16, Input, Pill, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CollectionId, KnowledgeBatchId, KnowledgeOrganizationPage, KnowledgeOrganizationPhase } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import { BatchTasks } from './BatchTasks.tsx'
import { TaskRecord } from './TaskRecord.tsx'
import { UploadTime } from './UploadTime.tsx'
import { CurationDialog } from './OrganizationDialogs.tsx'
import css from './KnowledgePage.module.css'
import center from './Centers.module.css'

const phases = { pending: 'curationUnorganized', queued: 'ingestionQueued', running: 'ingestionRunning',
  organized: 'curationOrganized', failed: 'ingestionFailed', unavailable: 'curationUnavailable', draft: 'curationDraft', imported: 'curationImported' } as const

/**
 * Keep actual organization totals visible on the library home page.
 * @param props - summary reader, configured polling, navigation callback and copy.
 * @returns a compact live progress summary linking to the organization center.
 */
export function OrganizationOverview({ actions, pollMs, collectionId, show, t }: PropsLocale<'meridianKnowledge'> & {
  readonly actions: Pick<KnowledgeFace, 'organizationTasks'>
  readonly pollMs: number
  readonly collectionId: CollectionId | undefined
  readonly show: () => void
}): ReactNode {
  const [summary, setSummary] = useState<KnowledgeOrganizationPage['summary'] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async (): Promise<void> => {
      try {
        const result = await actions.organizationTasks({ limit: 1, ...(collectionId === undefined ? {} : { collectionId }) })
        if (!disposed) { setSummary(result.summary); setFailure(null) }
      } catch (error) { if (!disposed) setFailure(error instanceof Error ? error.message : String(error)) }
      if (!disposed) timer = setTimeout(() => { void load() }, pollMs)
    }
    void load()
    return () => { disposed = true; clearTimeout(timer) }
  }, [actions.organizationTasks, pollMs, collectionId])
  if (!summary?.total && failure === null) return null
  return <section className={center.overview} aria-label={t('organizationProgress')}>
    <Button size="sm" onClick={show}>{t('organizationProgress')}<IconChevronRightOutline14 /></Button>
    {summary !== null && <><span>{t('organizationTotals', { completed: String(summary.organized), total: String(summary.total) })}</span>
      <progress aria-label={t('organizationProgress')} max={Math.max(1, summary.total)} value={summary.organized} />
      {summary.running > 0 && <span>{t('taskRunningShort')} {summary.running}</span>}
      {summary.queued > 0 && <span>{t('taskQueuedShort')} {summary.queued}</span>}
      {summary.failed > 0 && <span className={center.failed}>{t('taskFailedShort')} {summary.failed}</span>}</>}
    {failure !== null && <span role="alert">{t('error', { message: failure })}</span>}
  </section>
}

/**
 * Show global progress and paginated per-file results without navigating away from the library.
 * @param props - live library filter, configured polling, collection labels and Remote actions.
 * @returns an inline organization center with expandable file results and task logs.
 */
export function OrganizationCenter({ actions, collectionId, collections, pollMs, t }: PropsLocale<'meridianKnowledge'> & {
  readonly actions: Omit<KnowledgeFace, 'hooks'>
  readonly collectionId?: CollectionId
  readonly collections: readonly { id: CollectionId; name: string }[]
  readonly pollMs: number
}): ReactNode {
  const [page, setPage] = useState<KnowledgeOrganizationPage | null>(null)
  const [query, setQuery] = useState('')
  const tabId = useId()
  const [tab, setTab] = useState<'needed' | 'completed'>('needed')
  const [phase, setPhase] = useState<KnowledgeOrganizationPhase | ''>('')
  const [batchId, setBatchId] = useState<KnowledgeBatchId | undefined>()
  const [offset, setOffset] = useState(0)
  const [previous, setPrevious] = useState<readonly number[]>([])
  const [generation, setGeneration] = useState(0)
  const [failure, setFailure] = useState<string | null>(null)
  const [selected, setSelected] = useState<{ id: string; view: 'result' | 'log' | 'history' } | null>(null)
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async (): Promise<void> => {
      try {
        const result = await actions.organizationTasks({ query, offset, tab,
          ...(collectionId === undefined ? {} : { collectionId }), ...(batchId === undefined ? {} : { batchId }),
          ...(phase === '' ? {} : { phase }) })
        if (!disposed) { setPage(result); setFailure(null) }
      } catch (error) { if (!disposed) setFailure(error instanceof Error ? error.message : String(error)) }
      if (!disposed) timer = setTimeout(() => { void load() }, pollMs)
    }
    void load()
    return () => { disposed = true; clearTimeout(timer) }
  }, [actions.organizationTasks, collectionId, query, phase, offset, batchId, generation, pollMs, tab])
  function reset(): void { setOffset(0); setPrevious([]); setSelected(null) }
  function switchTab(next: typeof tab): void {
    if (next === tab) return
    reset()
    setPage(null)
    setPhase('')
    setBatchId(undefined)
    setTab(next)
  }
  const summary = page?.summary
  return <section className={center.tasks} data-knowledge-organization>
    <div className={css.sectionHeader}><h2>{t('organizationCenter')}</h2>
      <Button size="sm" icon={<IconRefreshOutline14 />} onClick={() => { setGeneration(value => value + 1) }}>{t('refresh')}</Button></div>
    <div className={center.tabs} role="tablist" aria-label={t('organizationTabs')}>
      {(['needed', 'completed'] as const).map(value => <Pill key={value} role="tab" id={tabId + value}
        aria-controls={tabId + 'panel'} aria-selected={tab === value} active={tab === value}
        tabIndex={value === tab ? 0 : -1} onClick={() => { switchTab(value) }}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const next = event.key === 'Home' ? 'needed' : event.key === 'End' ? 'completed'
            : value === 'needed' ? 'completed' : 'needed'
          event.currentTarget.ownerDocument.getElementById(tabId + next)?.focus()
          switchTab(next)
        }}>
        {t(value === 'needed' ? 'organizationNeeded' : 'organizationCompleted')}{summary === undefined ? ''
          : ' · ' + String(value === 'completed' ? summary.organized : summary.total - summary.organized)}
      </Pill>)}
    </div>
    <div className={center.taskPanel} role="tabpanel" id={tabId + 'panel'} aria-labelledby={tabId + tab}>
      <div className={center.filters}>
        <Input type="search" icon={<IconSearchOutline16 />} aria-label={t('organizationSearch')} placeholder={t('organizationSearch')}
          value={query} onChange={(event) => { reset(); setQuery(event.target.value) }} />
        {tab === 'needed' && <select className={css.select} aria-label={t('organizationState')} value={phase}
          onChange={(event) => { reset(); setPhase(event.target.value as KnowledgeOrganizationPhase | '') }}>
          <option value="">{t('organizationNeededStates')}</option>{Object.entries(phases).filter(([key]) => key !== 'organized' && key !== 'imported').map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select>}
      </div>
      {summary !== undefined && tab === 'needed' && <div className={center.metrics}>
        {([{ key: 'running', labelKey: 'taskRunningShort' }, { key: 'queued', labelKey: 'taskQueuedShort' },
          { key: 'failed', labelKey: 'taskFailedShort' }] as const).map(item => <button type="button" key={item.key}
          aria-pressed={phase === item.key} data-active={summary[item.key] > 0 ? item.key : undefined}
          onClick={() => { reset(); setPhase(current => current === item.key ? '' : item.key) }}>
          <span>{t(item.labelKey)}</span><strong>{summary[item.key]}</strong>
        </button>)}
      </div>}
      {tab === 'needed' && <BatchTasks actions={actions} pollMs={pollMs} t={t} {...(collectionId === undefined ? {} : { collectionId })}
        choose={(id) => { reset(); setBatchId(id) }} />}
      {batchId !== undefined && <Button size="sm" onClick={() => { reset(); setBatchId(undefined) }}>{t('clearBatchFilter')}</Button>}
      {failure !== null && <p className={css.error} role="alert">{t('error', { message: failure })}</p>}
      {page === null && failure === null && <p role="status">{t('loading')}</p>}
      {page?.items.length === 0 && <p className={css.empty}>{t(query === '' && phase === '' && batchId === undefined
        ? tab === 'needed' ? 'organizationNeededEmpty' : 'organizationCompletedEmpty' : 'noMatches')}</p>}
      {page?.items.map(item => <article className={center.row} key={item.document.id}
        data-organization-document={item.document.id}>
        <div className={center.info}>
          <FileTypeIcon path={item.document.name} size={26} />
          <div className={center.file}><strong title={item.document.name}>{item.document.title}</strong>
            <div className={center.meta}><span>{collections.find(collection => collection.id === item.document.collectionId)?.name}</span>
              <span>{item.document.extension.toUpperCase()}</span><UploadTime document={item.document} t={t} /></div>
          </div>
          {item.ingestion?.phase === 'completed' && (item.ingestion.visual || item.document.status === 'unsupported')
            && item.state !== 'organized' && item.state !== 'reviewed'
            ? <Tag tone="warning">{t('visualReview')}</Tag>
            : <Tag tone={item.phase === 'organized' ? 'success' : item.phase === 'failed' ? 'danger' : 'neutral'}>
              {t(item.ingestion?.phase === 'blocked' ? 'ingestionBlocked' : phases[item.phase])}</Tag>}
        </div>
        {(item.ingestion?.error ?? item.document.error) !== undefined && <details className={css.taskIssue}>
          <summary>{t(item.ingestion?.phase === 'completed' ? 'parseWarning' : 'taskIssueHint')}<span>{t('viewIssue')}</span></summary>
          <pre>{item.ingestion?.error ?? item.document.error}</pre>
        </details>}
        <div className={center.rowActions}>{(['result', 'history', 'log'] as const).map(view => <Button key={view} size="sm" variant={view === 'result' ? 'outline' : 'ghost'}
          aria-pressed={selected?.id === item.document.id && selected.view === view}
          aria-expanded={selected?.id === item.document.id && selected.view === view}
          onClick={() => { setSelected(current => current?.id === item.document.id && current.view === view ? null : { id: item.document.id, view }) }}>{t(view === 'result' ? 'curationTitle' : view === 'log' ? 'openOrganizationTask' : 'curationHistory')}</Button>)}
        {selected?.id === item.document.id && <Button aria-label={t('collapseOrganizationNamed', { title: item.document.title })}
          onClick={() => { setSelected(null) }}>{t('collapseOrganization')}</Button>}
        </div>
        {selected?.id === item.document.id && (selected.view === 'result'
          ? <CurationDialog key={selected.id + ':result'} document={item.document}
            actions={actions} pollMs={pollMs} t={t} embedded close={() => { setSelected(null) }} />
          : <TaskRecord key={selected.id + ':' + selected.view} id={item.document.id} mode={selected.view} actions={actions} t={t} />)}
      </article>)}
      {page !== null && (previous.length > 0 || page.nextOffset !== null) && <div className={css.pagination}>
        <Button disabled={previous.length === 0} onClick={() => { setOffset(previous.at(-1) ?? 0); setPrevious(value => value.slice(0, -1)); setSelected(null) }}>{t('previous')}</Button>
        <span>{t('resultCount', { count: String(page.total) })}</span>
        <Button disabled={page.nextOffset === null} onClick={() => { setPrevious(value => [...value, offset]); setOffset(page.nextOffset ?? 0); setSelected(null) }}>{t('next')}</Button>
      </div>}
    </div>
    <details className={center.scope}>
      <summary>{t('organizationScope')}</summary>
      <p className={css.muted}>{t('organizationCenterHint')}</p>
    </details>
  </section>
}
