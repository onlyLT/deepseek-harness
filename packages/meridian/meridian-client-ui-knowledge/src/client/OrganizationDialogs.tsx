/** Collection rule approval and source-grounded fiscal draft/review dialogs. */
import { useEffect, useRef, useState, type ReactNode, type ComponentProps } from 'react'
import { Button, Input, MarkdownText, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  CollectionId, KnowledgeCalculation, KnowledgeCollectionGuide, KnowledgeCuration, KnowledgeDocument, KnowledgeEvidence,
  KnowledgeId,
  KnowledgeIngestionLog,
} from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import css from './KnowledgePage.module.css'
import { LibrarySettings } from './LibrarySettings.tsx'

type Localized = PropsLocale<'meridianKnowledge'>
/** Actions shared by collection settings and document review. */
export type OrganizationActions = Pick<KnowledgeFace, 'openCollection' | 'saveCollectionSettings' | 'loadCuration' | 'saveCuration'
  | 'submitCuration' | 'completeCuration' | 'reviewCuration' | 'curationHistory' | 'searchSources' | 'readSource' | 'organize' | 'openTask' | 'readTaskLog'
  | 'saveCollectionRuleDraft' | 'prepareCollectionRules' | 'approveCollectionRules' | 'generateCollectionRules' | 'readCollectionIndex' | 'select'>
const fieldLabels = {
  documentNumber: 'fieldDocumentNumber', issuer: 'fieldIssuer', issueDate: 'fieldIssueDate', validity: 'fieldValidity',
  documentType: 'fieldDocumentType', budgetClauses: 'fieldBudgetClauses', sourceLocation: 'fieldSourceLocation',
  projectCode: 'fieldProjectCode', authorityAmount: 'fieldAuthorityAmount', overview: 'fieldOverview',
  performanceTargets: 'fieldPerformanceTargets', performanceIndicators: 'fieldPerformanceIndicators', policyBasis: 'fieldPolicyBasis',
  standardCode: 'fieldStandardCode', value: 'fieldValue', unit: 'fieldUnit', conditions: 'fieldConditions', exclusions: 'fieldExclusions',
  reviewUse: 'fieldReviewUse', unitName: 'fieldUnitName', responsibilities: 'fieldResponsibilities', sourceLevel: 'fieldSourceLevel',
  summary: 'fieldSummary', scope: 'fieldScope',
  evidence: 'fieldEvidence', calculations: 'fieldCalculations', profile: 'fieldTemplate', document: 'fieldDocument', tags: 'controlledTags',
} as const

function fieldLabel(key: string, t: Localized['t']): string {
  return key in fieldLabels ? t(fieldLabels[key as keyof typeof fieldLabels]) : key
}

/**
 * Review root instruction candidates and explicitly save purpose, template, tags and exact-byte approvals.
 * @param props - visible collection, ordinary page callbacks and localized copy.
 * @returns the manager's collection guidance dialog.
 */
export function CollectionSettingsDialog({ id, actions, close, t }: Localized & {
  readonly id: CollectionId
  readonly actions: OrganizationActions
  readonly close: () => void
}): ReactNode {
  return <LibrarySettings id={id} actions={actions} close={close} t={t} />
}

/**
 * Edit structured annotations, validate exact source quotes and record an explicit review decision.
 * @param props - selected live document, ordinary page actions and localized copy.
 * @returns draft, validation and review controls; source Markdown remains immutable.
 */
export function CurationDialog({ document, actions, close, t, pollMs, embedded, initialView }: Localized & {
  readonly document: KnowledgeDocument
  readonly embedded?: boolean
  readonly initialView?: 'result' | 'log' | 'history'
  readonly pollMs: number
  readonly actions: OrganizationActions
  readonly close: () => void
}): ReactNode {
  const alive = useRef(true)
  const [guide, setGuide] = useState<KnowledgeCollectionGuide | null>(null)
  const [data, setData] = useState<KnowledgeCuration | null>(null)
  const [fields, setFields] = useState<Readonly<Record<string, string>>>({})
  const [evidence, setEvidence] = useState<readonly KnowledgeEvidence[]>([])
  const [calculations, setCalculations] = useState<readonly KnowledgeCalculation[]>([])
  const [note, setNote] = useState('')
  const [dirty, setDirty] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sources, setSources] = useState<readonly KnowledgeDocument[]>([document])
  const [sourceId, setSourceId] = useState(document.id)
  const [line, setLine] = useState(1)
  const [endLine, setEndLine] = useState(1)
  const [quote, setQuote] = useState('')
  const [preview, setPreview] = useState('')
  const [calculation, setCalculation] = useState({ label: '', operation: 'sum' as 'sum' | 'multiply', operands: '', expected: '', unit: '' })
  const [history, setHistory] = useState<readonly { revision: string; state: string; note: string; updatedAt: string }[]>([])
  const [historyNext, setHistoryNext] = useState<string | null>(null)
  const [taskLog, setTaskLog] = useState<KnowledgeIngestionLog | null>(null)
  function apply(value: KnowledgeCuration): void {
    setData(value); setFields(Object.fromEntries((value.record?.fields ?? value.prefill ?? []).map(field => [field.key, field.value])))
    setEvidence(value.record?.evidence ?? []); setCalculations(value.record?.calculations ?? []); setNote(value.record?.note ?? '')
    setSources(current => [...new Map([...current, ...(value.evidenceSources ?? [])].map(source => [source.id, source])).values()])
    setDirty(false)
  }
  useEffect(() => {
    alive.current = true
    void Promise.all([actions.openCollection(document.collectionId), actions.loadCuration(document.id)]).then(([entry, value]) => {
      if (alive.current) { setGuide(entry); apply(value) }
    }).catch((error: unknown) => { if (alive.current) setFailure(error instanceof Error ? error.message : String(error)) })
      .finally(() => { if (alive.current) setBusy(false) })
    return () => { alive.current = false }
  }, [actions.openCollection, actions.loadCuration, document.id, document.collectionId])
  useEffect(() => {
    let disposed = false
    if (initialView === 'log') void actions.readTaskLog(document.id).then((value) => { if (!disposed) setTaskLog(value) })
      .catch((error: unknown) => { if (!disposed) setFailure(error instanceof Error ? error.message : String(error)) })
    if (initialView === 'history') void actions.curationHistory(document.id).then((value) => {
      if (!disposed) { setHistory(value.records); setHistoryNext(value.nextRevision) }
    }).catch((error: unknown) => { if (!disposed) setFailure(error instanceof Error ? error.message : String(error)) })
    return () => { disposed = true }
  }, [actions.readTaskLog, actions.curationHistory, document.id, initialView])
  const active = data?.ingestion?.phase === 'queued' || data?.ingestion?.phase === 'running'
  useEffect(() => {
    if (!active || editing) return
    const timer = setTimeout(() => {
      void actions.loadCuration(document.id).then((value) => { if (alive.current) apply(value) })
        .catch((error: unknown) => { if (alive.current) setFailure(error instanceof Error ? error.message : String(error)) })
    }, pollMs)
    return () => { clearTimeout(timer) }
  }, [active, editing, data, actions.loadCuration, document.id, pollMs])
  async function perform(action: () => Promise<void>): Promise<void> {
    setBusy(true); setFailure(null)
    try { await action() }
    catch (error) { if (alive.current) setFailure(error instanceof Error ? error.message : String(error)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function save(): Promise<void> {
    let value = await actions.saveCuration({ id: document.id,
      ...(data?.record === null || data?.record === undefined ? {} : { revision: data.record.revision }),
      fields: (guide?.fields ?? []).map(field => ({ key: field.key, value: fields[field.key] ?? '' })), evidence, calculations, note })
    if (value.issues.length === 0 && value.record !== null) value = await actions.completeCuration(document.id, value.record.revision)
    if (alive.current) apply(value)
  }
  const record = data?.record
  const stateLabels = { awaiting_parse: 'curationAwaitingParse', unavailable: 'curationUnavailable', imported: 'curationImported', unorganized: 'curationUnorganized', draft: 'curationDraft', pending_review: 'curationPendingReview', reviewed: 'curationReviewed', organized: 'curationOrganized' } as const
  return <CurationFrame embedded={embedded ?? false} open className={css.largeModal as string} contentClassName={css.dialogContent as string} title={t('curationTitle')} closeLabel={t('cancel')} onClose={() => { if (!busy) close() }}
    footer={<><Button disabled={busy} onClick={close}>{t('cancel')}</Button><Button disabled={busy || !editing || !dirty || guide === null} onClick={() => { void perform(save) }}>{t('saveDraft')}</Button>
    </>}>
    <div className={css.form}>
      <strong>{document.title}</strong>
      {data !== null && <Tag tone={data.state === 'reviewed' || data.state === 'organized' ? 'success' : 'warning'}>{t(stateLabels[data.state])}</Tag>}
      <p className={css.notice}>{t('curationHint')}</p>
      <div className={css.actions}>
        <Button variant="primary" disabled={busy || active || dirty} onClick={() => { void perform(async () => {
          await actions.organize(document.id)
          const value = await actions.loadCuration(document.id)
          if (alive.current) { setEditing(false); apply(value) }
        }) }}>{t(record ? 'reorganizeWithAgent' : 'organizeWithAgent')}</Button>
        {data?.ingestion !== undefined && <Button disabled={busy} onClick={() => { void perform(async () => {
          const log = await actions.readTaskLog(document.id)
          if (alive.current) setTaskLog(log)
        }) }}>{t('openOrganizationTask')}</Button>}
        <Button disabled={busy || active} onClick={() => { setEditing(value => !value) }}>{t(editing ? 'viewOrganizationResult' : 'editOrganizationResult')}</Button>
      </div>
      {active && <p role="status">{t(data.ingestion.phase === 'queued' ? 'ingestionQueued' : 'ingestionRunning')}</p>}
      {data?.ingestion?.error !== undefined && <p role="alert" className={css.error}>{data.ingestion.error}</p>}
      {taskLog !== null && <section data-knowledge-task-log>
        <h3>{t('taskLogTitle')}</h3><p className={css.muted}>{t('backgroundTaskHint')}</p>
        {taskLog.entries.length === 0 && <p>{t('taskLogEmpty')}</p>}
        {taskLog.entries.map(entry => <details key={entry.sequence}>
          <summary>{t(entry.kind === 'tool' ? 'taskLogTool' : entry.kind === 'result' ? 'taskLogResult'
            : entry.kind === 'completed' ? 'taskLogCompleted' : entry.kind === 'error' ? 'taskLogError' : 'taskLogMessage')}{entry.name === undefined ? '' : ` · ${entry.name}`}</summary>
          <pre className={css.rulePreview}>{entry.text}</pre>{entry.truncated && <p className={css.muted}>{t('taskLogTruncated')}</p>}
        </details>)}
        <div className={css.actions}>
          <Button disabled={busy} onClick={() => { void perform(async () => {
            const log = await actions.readTaskLog(document.id)
            if (alive.current) setTaskLog(log)
          }) }}>{t('refreshTaskLog')}</Button>
          {taskLog.nextOffset !== null && <Button disabled={busy} onClick={() => { void perform(async () => {
            const log = await actions.readTaskLog(document.id, taskLog.nextOffset ?? 0)
            if (alive.current) setTaskLog({ ...log, entries: [...taskLog.entries, ...log.entries] })
          }) }}>{t('moreTaskLog')}</Button>}
        </div>
      </section>}
      {data?.importedStatus !== undefined && <p className={css.muted}>{t('importedStatus', { status: data.importedStatus })}</p>}
      {!editing && <dl className={css.resultFields}>{guide?.fields.map((field) => {
        const value = fields[field.key] ?? ''
        const wide = value.includes('\n') || ['summary', 'overview', 'budgetClauses', 'responsibilities'].includes(field.key)
        return <div key={field.key} className={wide ? css.resultFieldWide : undefined}>
          <dt>{fieldLabel(field.key, t)}</dt><dd className={wide ? css.resultRichValue : css.resultValue}>
            {wide && value !== '' ? <MarkdownText text={value} labels={{
              code: { copyLabel: t('copyCode'), copiedLabel: t('copied') }, footnotes: t('links'),
            }} /> : value || t('fieldNotInSource')}
          </dd>
        </div>
      })}</dl>}
      {!editing && record == null && <p className={css.notice}>{t('noOrganizationResult')}</p>}
      {editing && <>

        {guide?.fields.map(field => <label key={field.key}>{fieldLabel(field.key, t)}
          {field.options === undefined ? <textarea className={css.textarea} aria-label={fieldLabel(field.key, t)} rows={2} disabled={busy} value={fields[field.key] ?? ''} onChange={(event) => { setFields(current => ({ ...current, [field.key]: event.target.value })); setDirty(true) }} />
            : <select className={css.select} aria-label={fieldLabel(field.key, t)} disabled={busy} value={fields[field.key] ?? ''} onChange={(event) => { setFields(current => ({ ...current, [field.key]: event.target.value })); setDirty(true) }}><option value="">{t('selectClassification')}</option>{field.options.map(option => <option value={option} key={option}>{option}</option>)}</select>}
        </label>)}
      </>}
      <h3>{t('locatedEvidence')}</h3>
      {evidence.map((item, index) => <section className={css.notice} key={index}>
        <strong>{sources.find(source => source.id === item.id)?.title ?? t('unavailableSource')}</strong> · {t('sourceLines', { start: String(item.line), end: String(item.endLine) })}
        <pre className={css.sourceText}>{item.quote}</pre>{editing && <Button size="sm" disabled={busy} onClick={() => { setEvidence(current => current.filter((_, row) => row !== index)); setDirty(true) }}>{t('removeEvidence')}</Button>}
      </section>)}
      {editing && <>
        <div className={css.actions}><Input aria-label={t('findEvidenceSource')} value={query} disabled={busy} onChange={(event) => { setQuery(event.target.value) }} /><Button disabled={busy} onClick={() => { void perform(async () => { const result = await actions.searchSources(query); if (alive.current) setSources(current => [...new Map([...current, ...result.items].map(source => [source.id, source])).values()]) }) }}>{t('searchAction')}</Button></div>
        <label>{t('evidenceSource')}<select className={css.select} aria-label={t('evidenceSource')} value={sourceId} disabled={busy} onChange={(event) => { setSourceId(event.target.value as KnowledgeId) }}>{sources.map(source => <option value={source.id} key={source.id}>{source.title}</option>)}</select></label>
        <div className={css.filters}><label>{t('startLine')}<Input type="number" min={1} value={line} disabled={busy} onChange={(event) => { setLine(Number(event.target.value)) }} aria-label={t('startLine')} /></label><label>{t('endLine')}<Input type="number" min={line} value={endLine} disabled={busy} onChange={(event) => { setEndLine(Number(event.target.value)) }} aria-label={t('endLine')} /></label></div>
        <Button disabled={busy} onClick={() => { void perform(async () => { const source = await actions.readSource(sourceId); if (alive.current) setPreview(source.content.split('\n').slice(Math.max(0, line - 3), endLine + 2).join('\n').slice(0, 12000)) }) }}>{t('previewSourceLines')}</Button>
        {preview !== '' && <pre className={css.rulePreview}>{preview}</pre>}
        <label>{t('verbatimQuote')}<textarea className={css.textarea} aria-label={t('verbatimQuote')} value={quote} disabled={busy} rows={3} onChange={(event) => { setQuote(event.target.value) }} /></label>
        <Button disabled={busy || quote.trim() === '' || line < 1 || endLine < line} onClick={() => { setEvidence(current => [...current, { id: sourceId, line, endLine, quote }]); setQuote(''); setDirty(true) }}>{t('addEvidence')}</Button>
      </>}
      <h3>{t('decimalChecks')}</h3><p className={css.muted}>{t('decimalChecksHint')}</p>
      {calculations.map((item, index) => <div className={css.notice} key={index}><span>{item.label}: {item.operands.join(item.operation === 'sum' ? ' + ' : ' × ')} = {item.expected} {item.unit}</span>{editing && <Button disabled={busy} size="sm" onClick={() => { setCalculations(current => current.filter((_, row) => row !== index)); setDirty(true) }}>{t('removeCalculation')}</Button>}</div>)}
      {editing && <>
        <label>{t('calculationLabel')}<Input aria-label={t('calculationLabel')} value={calculation.label} disabled={busy} onChange={(event) => { setCalculation(current => ({ ...current, label: event.target.value })) }} /></label>
        <label>{t('calculationOperation')}<select aria-label={t('calculationOperation')} className={css.select} value={calculation.operation} disabled={busy} onChange={(event) => { setCalculation(current => ({ ...current, operation: event.target.value as 'sum' | 'multiply' })) }}><option value="sum">{t('calculationSum')}</option><option value="multiply">{t('calculationMultiply')}</option></select></label>
        <label>{t('calculationOperands')}<Input aria-label={t('calculationOperands')} value={calculation.operands} disabled={busy} onChange={(event) => { setCalculation(current => ({ ...current, operands: event.target.value })) }} /></label>
        <div className={css.filters}><label>{t('calculationExpected')}<Input aria-label={t('calculationExpected')} value={calculation.expected} disabled={busy} onChange={(event) => { setCalculation(current => ({ ...current, expected: event.target.value })) }} /></label><label>{t('fieldUnit')}<Input aria-label={t('fieldUnit')} value={calculation.unit} disabled={busy} onChange={(event) => { setCalculation(current => ({ ...current, unit: event.target.value })) }} /></label></div>
        <Button disabled={busy || calculation.operands.trim() === '' || calculation.unit.trim() === ''} onClick={() => { setCalculations(current => [...current, { ...calculation, operands: calculation.operands.split(/[,，\s]+/u).filter(Boolean) }]); setCalculation({ label: '', operation: 'sum', operands: '', expected: '', unit: '' }); setDirty(true) }}>{t('addCalculation')}</Button>
      </>}
      {data !== null && data.issues.length > 0 && <section><h3>{t('curationIssues')}</h3><ul>{data.issues.map((issue, index) => <li key={index}>{fieldLabel(issue.field, t)}：{t(issue.code === 'required_field' ? 'issueRequiredField' : issue.code === 'field_option' ? 'issueFieldOption' : issue.code === 'unknown_field' ? 'issueUnknownField' : issue.code === 'uncontrolled_tag' ? 'issueTag' : issue.code === 'missing_evidence' ? 'issueMissingEvidence' : issue.code === 'missing_source' ? 'issueMissingSource' : issue.code === 'source_coverage' ? 'issueSourceCoverage' : issue.code === 'evidence_location' ? 'issueEvidenceLocation' : issue.code === 'source_changed' || issue.code === 'template_changed' || issue.code === 'document_changed' ? 'issueSourceChanged' : 'issueCalculation')}</li>)}</ul></section>}
      {data?.calculations.map((item, index) => <p key={index}>{item.label}: {item.actual} {item.unit} · {t(item.passed ? 'calculationPassed' : 'calculationFailed')}</p>)}
      {data !== null && data.duplicateCandidates.length > 0 && <section><h3>{t('duplicateCandidates')}</h3><p className={css.muted}>{t('duplicatesHint')}</p><ul>{data.duplicateCandidates.map(item => <li key={item.id}>{item.title}</li>)}</ul></section>}
      {editing && <label>{t('curationNote')}<textarea aria-label={t('curationNote')} className={css.textarea} rows={3} value={note} disabled={busy} onChange={(event) => { setNote(event.target.value); setDirty(true) }} /></label>}
      <Button disabled={busy} onClick={() => { void perform(async () => { const value = await actions.curationHistory(document.id); if (alive.current) { setHistory(value.records); setHistoryNext(value.nextRevision) } }) }}>{t('curationHistory')}</Button>
      {history.map(item => <div className={css.notice} key={item.revision}>
        <strong>{t(item.state === 'organized' ? 'curationOrganized' : item.state === 'draft' ? 'curationDraft' : item.state === 'pending_review' ? 'curationPendingReview' : 'curationReviewed')}</strong>
        <span> · {new Date(item.updatedAt).toLocaleString()}</span><p>{item.note}</p>
      </div>)}
      {historyNext !== null && <Button disabled={busy} onClick={() => { void perform(async () => {
        const value = await actions.curationHistory(document.id, historyNext)
        if (alive.current) { setHistory(current => [...current, ...value.records]); setHistoryNext(value.nextRevision) }
      }) }}>{t('olderOrganizationHistory')}</Button>}
      {busy && <p role="status">{t('busy')}</p>}
      {failure !== null && <p role="alert" className={css.error}>{t('error', { message: failure })}</p>}
    </div>
  </CurationFrame>
}

function CurationFrame({ embedded, children, footer, title, ...props }: ComponentProps<typeof Modal> & { embedded?: boolean }): ReactNode {
  return embedded ? <section className={css.embeddedResult} aria-label={title}>
    <h3>{title}</h3>{children}<div className={css.actions}>{footer}</div></section>
    : <Modal {...props} title={title} footer={footer}>{children}</Modal>
}
