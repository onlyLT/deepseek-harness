/** Explicit confirmation of the server's current local-file deletion preview. */
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { KnowledgePurgePreview, KnowledgePurgeRequest, KnowledgePurgeTarget } from '@deepseek-ai/dsh-meridian-knowledge/types'
import css from './KnowledgePage.module.css'

/**
 * Show actual local paths before requiring an exact name and irreversible-deletion acknowledgement.
 * @param props - selected recycle-bin identity, preview reader and confirmed deletion callback.
 * @returns permanent-deletion dialog; loading or failed previews cannot be submitted.
 */
export function PurgeDialog({ target, label, preview, purge, busy, failure, close, t }: PropsLocale<'meridianKnowledge'> & {
  readonly target: KnowledgePurgeTarget
  readonly label?: string | undefined
  readonly preview: (target: KnowledgePurgeTarget) => Promise<KnowledgePurgePreview>
  readonly purge: (request: KnowledgePurgeRequest) => Promise<boolean>
  readonly busy: boolean
  readonly failure: string | null
  readonly close: () => void
}): ReactNode {
  const [plan, setPlan] = useState<KnowledgePurgePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)
  const [confirmation, setConfirmation] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  useEffect(() => {
    let disposed = false
    setPlan(null); setError(null); setConfirmation(''); setAcknowledged(false)
    void preview(target).then((value) => { if (!disposed) setPlan(value) })
      .catch((reason: unknown) => { if (!disposed) setError(reason instanceof Error ? reason.message : String(reason)) })
    return () => { disposed = true }
  }, [target, preview, generation])
  const confirmed = plan !== null && confirmation === plan.name && acknowledged
  async function submit(): Promise<void> {
    if (busy || !confirmed) return
    if (await purge({ token: plan.token, confirmation, acknowledged })) close()
  }
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string}
    title={t('purgeTitle')} closeLabel={t('cancel')} onClose={() => { if (!busy) close() }}
    footer={<><Button disabled={busy} onClick={close}>{t('cancel')}</Button>
      <Button disabled={busy} onClick={() => { setGeneration(value => value + 1) }}>{t('refreshPurge')}</Button>
      <Button variant="outline" className={css.destructive} disabled={busy || !confirmed}
        onClick={() => { void submit() }}>{t(busy ? 'busy' : 'confirmPurge')}</Button></>}>
    <div className={css.form}>
      <p className={css.purgeWarning}>{t('purgeWarning')}</p>
      <p className={css.muted}>{t('purgeScope')}</p>
      {plan === null && error === null && <p role="status">{t('loading')}</p>}
      {plan !== null && <>
        <strong>{label ?? plan.name}</strong>{label !== undefined && label !== plan.name && <code>{plan.name}</code>}
        <p>{t('purgeCounts', { documents: String(plan.documents), files: String(plan.files.length) })}</p>
        <ul className={css.purgeFiles}>{plan.files.map(file => <li key={file.path}><code>{file.path}</code>
          <small>{t('purgeFileBytes', { bytes: file.bytes.toLocaleString() })}</small></li>)}</ul>
        <label>{t('confirmPurgeName')}<Input autoComplete="off" aria-label={t('confirmPurgeName')} disabled={busy}
          value={confirmation} onChange={(event) => { setConfirmation(event.target.value) }} /></label>
        <label className={css.confirmation}><input type="checkbox" disabled={busy} checked={acknowledged}
          onChange={(event) => { setAcknowledged(event.target.checked) }} />{t('acknowledgePurge')}</label>
      </>}
      {(error ?? failure) !== null && <p role="alert" className={css.error}>{t('error', { message: error ?? failure ?? '' })}</p>}
    </div>
  </Modal>
}
