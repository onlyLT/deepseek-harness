/** Browse health findings and review the exact changes selected for cleanup. */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CollectionId, KnowledgeCollection, KnowledgeHealthFinding, KnowledgeHealthFindingId, KnowledgeHealthRepairResult,
  KnowledgeHealthReport, KnowledgeHealthScope } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import css from './HealthDialog.module.css'
import pageCss from './KnowledgePage.module.css'

const findingLabels = {
  broken_link: 'healthBrokenLink',
  missing_citation: 'healthMissingCitation',
  missing_file: 'healthMissingFile',
  unreadable_document: 'healthUnreadableDocument',
  orphan_file: 'healthOrphanFile',
} as const

const referenceLabels = {
  missing: 'referenceMissing',
  outside: 'referenceOutside',
  ambiguous: 'referenceAmbiguous',
  invalid: 'referenceInvalid',
} as const

const filterLabels = {
  all: 'healthAllFindings',
  repairable: 'healthRepairable',
  review: 'healthReview',
} as const

const operationLabels = { scan: 'healthScanning', page: 'healthLoadingFindings', repair: 'healthCleaning' } as const

type Mode = NonNullable<KnowledgeHealthScope['mode']>
type Operation = keyof typeof operationLabels
type Text = PropsLocale<'meridianKnowledge'>['t']
type Selection = ReadonlyMap<KnowledgeHealthFindingId, KnowledgeHealthFinding>

interface View {
  readonly report: KnowledgeHealthReport
  readonly mode: Mode
  readonly offsets: readonly number[]
  readonly complete: boolean
}

function viewOf(report: KnowledgeHealthReport, mode: Mode, offsets: readonly number[]): View {
  return { report, mode, offsets, complete: mode === 'all' && offsets.length === 1
    && report.nextOffset === null && report.findings.length === report.totalFindings }
}

function scanRequest(collectionId: CollectionId | undefined, mode: Mode, offset: number,
  revision?: KnowledgeHealthReport['revision']): KnowledgeHealthScope {
  return { ...(collectionId === undefined ? {} : { collectionId }), ...(mode === 'all' ? {} : { mode }),
    ...(offset === 0 ? {} : { offset }), ...(revision === undefined ? {} : { revision }) }
}

function findingTitle(item: KnowledgeHealthFinding): string {
  return item.title ?? item.path.split('/').at(-1) ?? item.path
}

function useDialogFocus(open: boolean, workspace: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    if (!open) return
    const owner = document.activeElement
    const content = workspace.current
    const dialog = content?.closest<HTMLElement>('[role="dialog"]')
    if (dialog === null || dialog === undefined) return
    function cycleTab(event: KeyboardEvent): void {
      if (event.key !== 'Tab') return
      const controls = dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')
      const first = controls?.[0]
      const last = controls?.[controls.length - 1]
      const active = document.activeElement
      const atStart = active === first || active === content
      const next = event.shiftKey && atStart ? last : !event.shiftKey && active === last ? first : undefined
      if (next === undefined) return
      event.preventDefault()
      next.focus()
    }
    dialog.addEventListener('keydown', cycleTab)
    return () => {
      dialog.removeEventListener('keydown', cycleTab)
      const focusStayedHere = dialog.contains(document.activeElement) || document.activeElement === document.body
      if (owner instanceof HTMLElement && owner.isConnected && focusStayedHere) {
        owner.focus({ preventScroll: true })
      }
    }
  }, [open, workspace])
}

function FindingRow({ item, name, selected, disabled, select, openDocument, t }: {
  readonly item: KnowledgeHealthFinding
  readonly name: string | undefined
  readonly selected: boolean
  readonly disabled: boolean
  readonly select: (checked: boolean) => void
  readonly openDocument: KnowledgeFace['select'] | undefined
  readonly t: Text
}) {
  const title = findingTitle(item)
  const kind = t(findingLabels[item.kind])
  const documentId = item.documentId
  const canOpen = documentId !== undefined && item.kind !== 'missing_file' && item.kind !== 'orphan_file' && openDocument !== undefined
  return <li className={css.finding} data-selected={selected}>
    <div className={css.findingHeading}>
      {item.repairable && <input type="checkbox" checked={selected} disabled={disabled}
        className={css.checkbox} aria-label={t('healthSelectFinding', { title: kind, path: item.path, target: item.target ?? '' })}
        onChange={(event) => { select(event.target.checked) }} />}
      <strong>{title}</strong>
      {canOpen && <Button size="sm" variant="outline" className={css.openFinding} disabled={disabled}
        aria-label={t('healthOpenFinding', { title })} onClick={() => {
          openDocument(documentId, item.line === undefined ? undefined : { line: item.line })
        }}>{t('healthViewDocument')}</Button>}
    </div>
    <div className={css.findingMeta}>
      <Tag tone={item.repairable ? 'info' : 'warning'}>{kind}</Tag>
      {!item.repairable && <span>{t('healthReview')}</span>}
      {name !== undefined && <span>{name}</span>}
      {item.line !== undefined && <span>{t('sourceLine', { line: String(item.line) })}</span>}
      {item.status !== undefined && <span>{t(item.status)}</span>}
    </div>
    {item.path !== title && <code className={css.path}>{item.path}</code>}
    {item.target !== undefined && <p className={css.findingTarget}>
      {t('healthTarget')} <code>{item.target}</code>{item.reason === undefined ? null : <> · {t(referenceLabels[item.reason])}</>}
    </p>}
  </li>
}

function CleanupReview({ selected, heading, t }: {
  readonly selected: Selection
  readonly heading: RefObject<HTMLHeadingElement | null>
  readonly t: Text
}) {
  const items = [...selected.values()]
  const links = items.filter(item => item.kind === 'broken_link').length
  const files = items.filter(item => item.kind === 'orphan_file').length
  return <section className={css.reviewPanel}>
    <div>
      <h3 ref={heading} tabIndex={-1}>{t('healthCleanupPlan')}</h3>
      <p>{t('healthReviewSummary', { count: String(items.length) })}</p>
    </div>
    <ul className={css.reviewEffects}>
      {links > 0 && <li>{t('healthRewriteCount', { count: String(links) })}</li>}
      {files > 0 && <li>{t('healthQuarantineCount', { count: String(files) })}</li>}
    </ul>
    <p className={css.muted}>{t('healthCleanupHint')}</p>
    <ul className={css.reviewItems}>
      {items.map((item) => {
        const title = findingTitle(item)
        return <li key={item.id}>
          <strong>{title}</strong>
          <br /><span>{item.target ?? t(findingLabels[item.kind])}</span>
          {item.path !== title && <><br /><code className={css.path}>{item.path}</code></>}
        </li>
      })}
    </ul>
  </section>
}

/**
 * Browse the initial in-flight report, with selections tied to the report revision.
 * @param props - initial request, collection options, report operations, and optional document navigation.
 * @returns health report and separate review before any cleanup.
 */
export function HealthDialog({ collections, initial, scan, repair, busy, close, open = true, openDocument, t }: PropsLocale<'meridianKnowledge'> & {
  readonly collections: readonly KnowledgeCollection[]
  readonly initial: { readonly collectionId: CollectionId | undefined; readonly report: Promise<KnowledgeHealthReport> }
  readonly scan: KnowledgeFace['scanHealth']
  readonly repair: KnowledgeFace['repairHealth']
  readonly busy: boolean
  readonly close: () => void
  readonly open?: boolean
  readonly openDocument?: KnowledgeFace['select']
}): ReactNode {
  const [collectionId, setCollectionId] = useState(initial.collectionId)
  const [view, setView] = useState<View | null>(null)
  const [selected, setSelected] = useState<Selection>(() => new Map())
  const [pending, setPending] = useState<Operation | null>('scan')
  const [failure, setFailure] = useState<string | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [receipt, setReceipt] = useState<KnowledgeHealthRepairResult | null>(null)
  const [reportChanged, setReportChanged] = useState(false)
  const workspace = useRef<HTMLDivElement>(null)
  const reviewHeading = useRef<HTMLHeadingElement>(null)
  const locked = busy || pending !== null
  const report = view?.report
  const mode = view?.mode ?? 'all'
  const offset = view?.offsets.at(-1) ?? 0
  const scopeFindings = report?.findings ?? []
  const displayed = view?.complete === true && mode !== 'all'
    ? scopeFindings.filter(item => item.repairable === (mode === 'repairable'))
    : scopeFindings
  const visibleCount = view?.complete === true ? displayed.length : report?.filteredFindings ?? 0
  const selectable = displayed.filter(item => item.repairable)
  const allSelected = selectable.length > 0 && selectable.every(item => selected.has(item.id))
  const someSelected = selectable.some(item => selected.has(item.id))

  useEffect(() => {
    let active = true
    void initial.report.then((value) => {
      if (!active) return
      setView(viewOf(value, 'all', [0]))
      setPending(null)
    }, (reason: unknown) => {
      if (!active) return
      setFailure(reason instanceof Error ? reason.message : String(reason))
      setPending(null)
    })
    return () => { active = false }
  }, [initial.report])

  useDialogFocus(open, workspace)
  useEffect(() => {
    if (!open) return
    if (reviewing) reviewHeading.current?.focus()
    else workspace.current?.focus({ preventScroll: true })
  }, [open, reviewing])

  async function check(scope: CollectionId | undefined, nextMode: Mode, offsets: readonly number[], restart = false): Promise<void> {
    if (locked) return
    workspace.current?.focus()
    setFailure(null)
    setPending(restart ? 'scan' : 'page')
    if (restart) {
      setView(null)
      setSelected(new Map())
      if (scope !== collectionId) setReceipt(null)
      setReportChanged(false)
    }
    try {
      const nextOffset = offsets.at(-1) ?? 0
      let next = await scan(scanRequest(scope, nextMode, nextOffset, restart ? undefined : report?.revision))
      if (!restart && report !== undefined && next.revision !== report.revision) {
        setSelected(new Map())
        setReportChanged(true)
        if (nextOffset > 0) next = await scan(scanRequest(scope, nextMode, 0, next.revision))
        offsets = [0]
      }
      setView(viewOf(next, nextMode, offsets))
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setPending(null)
    }
  }

  function changeFilter(nextMode: Mode): void {
    if (locked || view === null || nextMode === mode) return
    if (view.complete) {
      setFailure(null)
      setView({ ...view, mode: nextMode })
    } else { void check(collectionId, nextMode, [0]) }
  }

  function select(items: readonly KnowledgeHealthFinding[], checked: boolean): void {
    setSelected((current) => {
      const next = new Map(current)
      for (const item of items) {
        if (checked) next.set(item.id, item)
        else next.delete(item.id)
      }
      return next
    })
  }

  async function cleanup(): Promise<void> {
    if (locked || !reviewing || report === undefined || selected.size === 0) return
    reviewHeading.current?.focus()
    setFailure(null)
    setPending('repair')
    try {
      const { collectionId: scope, revision } = report
      const result = await repair({ ...(scope === undefined ? {} : { collectionId: scope }), revision, findingIds: [...selected.keys()] })
      setReceipt(result)
      setView(result.report === null ? null : viewOf(result.report, 'all', [0]))
    } catch (reason) {
      setView(null)
      setFailure(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setReportChanged(false)
      setSelected(new Map())
      setReviewing(false)
      setPending(null)
    }
  }

  const allowClose = !busy && pending !== 'repair'
  return <Modal open={open} className={css.dialog as string} contentClassName={css.content as string}
    title={t('healthTitle')} closeLabel={t('healthClose')} onClose={() => { if (allowClose) close() }}
    footer={<div className={css.footer}>
      {selected.size > 0 && !reviewing && <span className={css.selectionCount}>{t('healthSelectedCount', { count: String(selected.size) })}</span>}
      {selected.size > 0 && !reviewing && <Button size="sm" disabled={locked}
        onClick={() => { setSelected(new Map()) }}>{t('clearSelection')}</Button>}
      {reviewing
        ? <Button variant="outline" disabled={locked} onClick={() => { setReviewing(false) }}>{t('healthBackToFindings')}</Button>
        : <Button variant="outline" disabled={!allowClose} onClick={close}>{t('healthClose')}</Button>}
      {selected.size > 0 && (reviewing
        ? <Button key="confirm" variant="primary" disabled={locked} onClick={() => { void cleanup() }}>{t('healthConfirmCleanup')}</Button>
        : <Button key="review" variant="primary" disabled={locked} onClick={() => { setReviewing(true) }}>{t('healthReviewCleanup')}</Button>)}
    </div>}>
    <div ref={workspace} tabIndex={-1} className={css.workspace}>
      {!reviewing && <div className={css.toolbar}>
        <label>
          <span>{t('healthScope')}</span>
          <select aria-label={t('healthScope')} className={pageCss.select} disabled={locked} value={collectionId ?? ''} onChange={(event) => {
            const scope = collections.find(collection => collection.id === event.target.value)?.id
            setCollectionId(scope)
            void check(scope, 'all', [0], true)
          }}>
            <option value="">{t('allCollections')}</option>
            {collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
          </select>
        </label>
        <Button variant="outline" disabled={locked} onClick={() => { void check(collectionId, 'all', [0], true) }}>{t('healthRescan')}</Button>
      </div>}
      {pending !== null && <p className={css.progress} role="status">
        <progress aria-hidden="true" />{t(operationLabels[pending])}
      </p>}
      {failure !== null && <p role="alert" className={css.error}>{t('error', { message: failure })}</p>}
      {!reviewing && receipt !== null && <CleanupReceipt receipt={receipt} reportAvailable={report !== undefined} t={t} />}
      {reviewing
        ? <CleanupReview selected={selected} heading={reviewHeading} t={t} />
        : report !== undefined && <>
          <div className={css.summary} role="status">
            {reportChanged && <strong>{t('healthReportChanged')}</strong>}
            <span>{t('healthCoverage', { collections: String(report.collections), documents: String(report.documents) })}</span>
          </div>
          <p className={css.muted}>{t('healthCoverageScope')}</p>
          {report.totalFindings === 0
            ? <p className={css.empty} data-state="clean">{t('healthClean')}</p>
            : <>
              <div className={css.filters} role="group" aria-label={t('healthFilter')}>
                {([
                  ['all', report.totalFindings],
                  ['repairable', report.repairableFindings],
                  ['review', report.totalFindings - report.repairableFindings],
                ] as const).map(([value, count]) => {
                  const label = t(filterLabels[value])
                  return <button key={value} type="button" className={css.filter} disabled={locked}
                    aria-pressed={mode === value} aria-label={t('healthFilterCount', { label, count: String(count) })}
                    onClick={() => { changeFilter(value) }}>
                    <span>{label}</span><strong aria-hidden="true">{count}</strong>
                  </button>
                })}
              </div>
              {selectable.length > 0 && <label className={css.selectPage}>
                <input type="checkbox" className={css.checkbox} checked={allSelected} disabled={locked}
                  ref={(element) => { if (element !== null) element.indeterminate = someSelected && !allSelected }}
                  onChange={(event) => { select(selectable, event.target.checked) }} />
                {t('healthSelectAll')}
              </label>}
              {displayed.length === 0
                ? <p className={css.empty}>{t('healthEmptyFilter')}</p>
                : <ul className={css.findings}>
                  {displayed.map(item => <FindingRow key={item.id} item={item}
                    name={collections.find(collection => collection.id === item.collectionId)?.name}
                    selected={selected.has(item.id)} disabled={locked} select={(checked) => { select([item], checked) }}
                    openDocument={openDocument} t={t} />)}
                </ul>}
              {view !== null && (view.offsets.length > 1 || report.nextOffset !== null) && <div className={css.pagination}>
                <Button size="sm" variant="outline" disabled={locked || view.offsets.length === 1}
                  onClick={() => { void check(collectionId, mode, view.offsets.slice(0, -1)) }}>{t('previous')}</Button>
                <span>{t('healthFindingRange', { first: String(offset + 1), last: String(offset + displayed.length), total: String(visibleCount) })}</span>
                <Button size="sm" variant="outline" disabled={locked || report.nextOffset === null}
                  onClick={() => { if (report.nextOffset !== null) void check(collectionId, mode, [...view.offsets, report.nextOffset]) }}>{t('next')}</Button>
              </div>}
            </>}
        </>}
    </div>
  </Modal>
}

function CleanupReceipt({ receipt, reportAvailable, t }: {
  readonly receipt: KnowledgeHealthRepairResult
  readonly reportAvailable: boolean
  readonly t: Text
}) {
  const completed = receipt.cleanedLinks + receipt.quarantinedFiles
  return <>
    {completed > 0 && <p className={css.summary} role="status">
      <strong>{t('healthRepaired', { count: String(completed) })}</strong>
    </p>}
    {receipt.notCleaned > 0 && <p className={css.error} role="alert">
      {t('healthIncompleteCleanup', { count: String(receipt.notCleaned) })}
    </p>}
    {receipt.quarantinePath !== undefined && <p className={css.muted}>
      {t('healthQuarantineLocation')} <code className={css.path}>{receipt.quarantinePath}</code>
    </p>}
    {!receipt.indexUpdated && <p className={css.error} role="alert">{t('healthDirectoryStale')}</p>}
    {!reportAvailable && receipt.report === null && <p className={css.error} role="alert">{t('healthReportUnavailable')}</p>}
  </>
}
