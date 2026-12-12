/** Batch progress stays in the knowledge page while document subagents work on the server. */
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeBatchProgress, CollectionId, KnowledgeBatchId } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import css from './KnowledgePage.module.css'

/**
 * Show paginated durable upload groups and retry unfinished document work.
 * @param props - plain batch actions, configured polling interval and localized copy.
 * @returns an inline batch section inside the organization center.
 */
export function BatchTasks({ actions, pollMs, collectionId, choose, t }: PropsLocale<'meridianKnowledge'> & {
  readonly actions: Pick<KnowledgeFace, 'listBatches' | 'retryBatch'>
  readonly pollMs: number
  readonly collectionId?: CollectionId
  readonly choose: (id: KnowledgeBatchId) => void
}): ReactNode {
  const [items, setItems] = useState<readonly KnowledgeBatchProgress[]>([])
  const [offset, setOffset] = useState(0)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [generation, setGeneration] = useState(0)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<{ id: KnowledgeBatchId; count: number } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async (): Promise<void> => {
      try {
        const result = await actions.listBatches({ offset, ...(collectionId === undefined ? {} : { collectionId }) })
        if (disposed) return
        setItems(result.items); setNextOffset(result.nextOffset); setFailure(null)
        timer = setTimeout(() => { void load() }, pollMs)
      } catch (error) { if (!disposed) setFailure(error instanceof Error ? error.message : String(error)) }
    }
    void load()
    return () => { disposed = true; clearTimeout(timer) }
  }, [actions.listBatches, offset, generation, pollMs, collectionId])
  return <details className={css.batchSection} data-knowledge-batches>
    <summary>{t('uploadBatches')}</summary><div className={css.form}>
      <p className={css.muted}>{t('parallelOrganizationHint')}</p>
      <Button disabled={busy} onClick={() => { setGeneration(value => value + 1) }}>{t('refresh')}</Button>
      {items.length === 0 && failure === null && <p>{t('noBatches')}</p>}
      {items.map(batch => <section className={css.notice} key={batch.id} data-knowledge-batch={batch.id}>
        <h3>{t('uploadBatchTitle', { count: String(batch.totalFiles) })}</h3>
        <progress aria-label={t('batchHandledProgress')} max={batch.totalFiles} value={batch.completed + batch.failed + batch.skippedFiles} />
        <p>{t('batchSkipped', { count: String(batch.skippedFiles) })}</p>
        <Button onClick={() => { choose(batch.id) }}>{t('batchDocuments')}</Button>
        <p>{t(batch.parallel ? 'batchDelegated' : 'batchSequential')}</p>
        <p>{t('batchProgress', { uploaded: String(batch.uploadedFiles), total: String(batch.totalFiles), completed: String(batch.completed),
          running: String(batch.running), queued: String(batch.queued), failed: String(batch.failed), pending: String(batch.pending) })}</p>
        {batch.unfinishedUploads > 0 && <p>{t('batchIncompleteUploads', { count: String(batch.unfinishedUploads) })}</p>}
        {batch.failures.map(item => <p key={item.id}>{item.title} · {item.error}</p>)}
        {batch.failuresTruncated && <p>{t('batchFailurePreview')}</p>}
        <Button disabled={busy || batch.running > 0 || batch.queued > 0 || batch.failed + batch.pending === 0} onClick={() => {
          setBusy(true)
          setRetry(null)
          void actions.retryBatch(batch.id).then((count) => {
            setRetry({ id: batch.id, count })
            setGeneration(value => value + 1)
          })
            .catch((error: unknown) => { setFailure(error instanceof Error ? error.message : String(error)) })
            .finally(() => { setBusy(false) })
        }}>{t('retryBatch')}</Button>
        {retry?.id === batch.id && <p role="status">{retry.count === 0
          ? t('batchNotRetried') : t('batchRetried', { count: String(retry.count) })}</p>}
      </section>)}
      <div className={css.actions}>
        {offset > 0 && <Button disabled={busy} onClick={() => { setOffset(0) }}>{t('latestBatches')}</Button>}
        {nextOffset !== null && <Button disabled={busy} onClick={() => { setOffset(nextOffset) }}>{t('olderBatches')}</Button>}
      </div>
      {failure !== null && <p role="alert" className={css.error}>{t('error', { message: failure })}</p>}
    </div>
  </details>
}
