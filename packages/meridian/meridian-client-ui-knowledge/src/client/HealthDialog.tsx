/** Scoped knowledge health reports and confirmation of selected repairs. */
import { useState, type ReactNode } from 'react'
import { Button, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CollectionId, KnowledgeCollection, KnowledgeHealthFindingId, KnowledgeHealthReport } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import css from './KnowledgePage.module.css'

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

/**
 * Read the selected scope and submit only findings chosen from its current report.
 * @param props - collections, initial scope and health operations.
 * @returns health dialog with report and cleanup controls.
 */
export function HealthDialog({ collections, initialCollection, scan, repair, busy, close, t }: PropsLocale<'meridianKnowledge'> & {
  readonly collections: readonly KnowledgeCollection[]
  readonly initialCollection: CollectionId | undefined
  readonly scan: KnowledgeFace['scanHealth']
  readonly repair: KnowledgeFace['repairHealth']
  readonly busy: boolean
  readonly close: () => void
}): ReactNode {
  const [collectionId, setCollectionId] = useState(initialCollection)
  const [report, setReport] = useState<KnowledgeHealthReport | null>(null)
  const [selected, setSelected] = useState<readonly KnowledgeHealthFindingId[]>([])
  const [pageOffsets, setPageOffsets] = useState<readonly number[]>([0])
  const [pending, setPending] = useState<'scan' | 'repair' | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [repaired, setRepaired] = useState(false)
  const repairable = report?.findings.filter(finding => finding.repairable).map(finding => finding.id) ?? []
  const locked = busy || pending !== null

  function resetReport(): void {
    setReport(null)
    setSelected([])
    setFailure(null)
    setRepaired(false)
  }

  async function check(offsets: readonly number[] = [0]): Promise<void> {
    if (locked) return
    resetReport()
    setPending('scan')
    try {
      const offset = offsets.at(-1) ?? 0
      setReport(await scan({ ...(collectionId === undefined ? {} : { collectionId }), ...(offset === 0 ? {} : { offset }) }))
      setPageOffsets(offsets)
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setPending(null)
    }
  }

  async function cleanup(): Promise<void> {
    if (locked || report === null || selected.length === 0) return
    resetReport()
    setPending('repair')
    try {
      const { collectionId: scope, revision } = report
      setReport(await repair({ ...(scope === undefined ? {} : { collectionId: scope }), revision, findingIds: selected }))
      setPageOffsets([0])
      setRepaired(true)
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setPending(null)
    }
  }

  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string}
    title={t('healthTitle')} closeLabel={t('cancel')} onClose={() => { if (!locked) close() }}
    footer={<>
      <Button disabled={locked} onClick={close}>{t('cancel')}</Button>
      <Button variant={report === null ? 'primary' : 'outline'} disabled={locked}
        onClick={() => { void check() }}>{t(report === null ? 'healthStart' : 'healthRescan')}</Button>
      {repairable.length > 0 && <Button variant="primary" disabled={locked || selected.length === 0}
        onClick={() => { void cleanup() }}>{t('healthConfirmCleanup')}</Button>}
    </>}>
    <div className={css.form}>
      <label>{t('healthScope')}<select aria-label={t('healthScope')} className={css.select} disabled={locked} value={collectionId ?? ''} onChange={(event) => {
        setCollectionId(collections.find(collection => collection.id === event.target.value)?.id)
        resetReport()
      }}>
        <option value="">{t('allCollections')}</option>
        {collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
      </select></label>
      <p className={css.muted}>{t('healthHint')}</p>
      {pending !== null && <p role="status">{t(pending === 'scan' ? 'healthScanning' : 'healthCleaning')}</p>}
      {failure !== null && <p role="alert" className={css.error}>{t('error', { message: failure })}</p>}
      {report !== null && <>
        <p role="status">{repaired && <><strong>{t('healthRepaired')}</strong>{' '}</>}{t('healthSummary', {
          collections: String(report.collections), documents: String(report.documents), findings: String(report.totalFindings),
        })}</p>
        {repairable.length > 0 && <>
          <p className={css.notice}>{t('healthCleanupHint')}</p>
          <label className={css.confirmation}>
            <input type="checkbox" checked={selected.length === repairable.length} disabled={locked}
              onChange={(event) => { setSelected(event.target.checked ? repairable : []) }} />
            {t('healthSelectAll')}
          </label>
        </>}
        {report.findings.length > 0 && <ul className={css.healthFindings}>
          {report.findings.map((finding) => {
            const title = t(findingLabels[finding.kind])
            const name = collections.find(collection => collection.id === finding.collectionId)?.name
            return <li key={finding.id}>
              <div className={css.actions}>
                {finding.repairable
                  ? <label className={css.confirmation}><input type="checkbox" checked={selected.includes(finding.id)} disabled={locked}
                    aria-label={t('healthSelectFinding', { title, path: finding.path, target: finding.target ?? '' })}
                    onChange={(event) => {
                      const checked = event.target.checked
                      setSelected(current => checked ? [...current, finding.id] : current.filter(id => id !== finding.id))
                    }} />{title}</label>
                  : <><strong>{title}</strong><Tag>{t('healthReview')}</Tag></>}
              </div>
              <p className={css.muted}>{name === undefined ? null : <>{name} · </>}<code>{finding.path}</code>
                {finding.line === undefined ? null : <> · {t('sourceLine', { line: String(finding.line) })}</>}</p>
              {finding.target !== undefined && <p className={css.muted}>{t('healthTarget')} <code>{finding.target}</code>
                {finding.reason === undefined ? null : <> · {t(referenceLabels[finding.reason])}</>}</p>}
              {finding.status !== undefined && <p className={css.muted}>{t(finding.status)}</p>}
            </li>
          })}
        </ul>}
        {(pageOffsets.length > 1 || report.nextOffset !== null) && <div className={css.pagination}>
          <Button size="sm" disabled={locked || pageOffsets.length === 1}
            onClick={() => { void check(pageOffsets.slice(0, -1)) }}>{t('previous')}</Button>
          <span>{t('page', { page: String(pageOffsets.length) })}</span>
          <Button size="sm" disabled={locked || report.nextOffset === null}
            onClick={() => { if (report.nextOffset !== null) void check([...pageOffsets, report.nextOffset]) }}>{t('next')}</Button>
        </div>}
      </>}
    </div>
  </Modal>
}
