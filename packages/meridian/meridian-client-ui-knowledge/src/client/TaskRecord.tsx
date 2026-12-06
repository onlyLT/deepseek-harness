/** Focused task logs and revision history keep the document editor out of read-only inspection. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { KnowledgeId, KnowledgeIngestionLog } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import css from './KnowledgePage.module.css'

type History = Awaited<ReturnType<KnowledgeFace['curationHistory']>>

/**
 * Read a task log or revision page without loading editable annotation fields.
 * @param props - selected document, read-only mode and bounded Remote readers.
 * @returns a paginated, refreshable record panel.
 */
export function TaskRecord({ id, mode, actions, t }: PropsLocale<'meridianKnowledge'> & {
  readonly id: KnowledgeId
  readonly mode: 'log' | 'history'
  readonly actions: Pick<KnowledgeFace, 'readTaskLog' | 'curationHistory'>
}): ReactNode {
  const alive = useRef(true)
  const [log, setLog] = useState<KnowledgeIngestionLog | null>(null)
  const [history, setHistory] = useState<History | null>(null)
  const [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    alive.current = true
    let disposed = false
    setBusy(true); setFailure(null)
    const read = async (): Promise<void> => {
      if (mode === 'log') {
        const result = await actions.readTaskLog(id)
        if (!disposed) setLog(result)
      } else {
        const result = await actions.curationHistory(id)
        if (!disposed) setHistory(result)
      }
    }
    void read().catch((error: unknown) => { if (!disposed) setFailure(error instanceof Error ? error.message : String(error)) })
      .finally(() => { if (!disposed) setBusy(false) })
    return () => { disposed = true; alive.current = false }
  }, [id, mode, actions.readTaskLog, actions.curationHistory, generation])

  async function more(): Promise<void> {
    setBusy(true); setFailure(null)
    try {
      if (mode === 'log' && log !== null && log.nextOffset !== null) {
        let result = await actions.readTaskLog(id, log.nextOffset)
        if (result.ingestion?.sessionId !== log.ingestion?.sessionId) result = await actions.readTaskLog(id)
        else result = { ...result, entries: [...log.entries, ...result.entries] }
        if (alive.current) setLog(result)
      } else if (mode === 'history' && history !== null && history.nextRevision !== null) {
        const result = await actions.curationHistory(id, history.nextRevision)
        if (alive.current) setHistory({ ...result, records: [...history.records, ...result.records] })
      }
    } catch (error) { if (alive.current) setFailure(error instanceof Error ? error.message : String(error)) }
    finally { if (alive.current) setBusy(false) }
  }

  return <section className={css.recordPanel} data-knowledge-task-log={mode === 'log' ? '' : undefined}>
    <div className={css.recordHeader}><h3>{t(mode === 'log' ? 'taskLogTitle' : 'historyTitle')}</h3>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setGeneration(value => value + 1) }}>{t('refresh')}</Button></div>
    {mode === 'log' && log !== null && <>
      {log.entries.length === 0 && <p className={css.empty}>{t('taskLogEmpty')}</p>}
      <div className={css.logEntries}>{log.entries.map(entry => <details key={entry.sequence} className={css.logEntry}
        data-kind={entry.kind}>
        <summary><span className={css.logSequence}>{entry.sequence}</span><span>{t(entry.kind === 'tool' ? 'taskLogTool'
          : entry.kind === 'result' ? 'taskLogResult' : entry.kind === 'completed' ? 'taskLogCompleted'
            : entry.kind === 'error' ? 'taskLogError' : 'taskLogMessage')}{entry.name === undefined ? '' : ` · ${entry.name}`}</span></summary>
        <pre className={css.rulePreview}>{entry.text}</pre>{entry.truncated && <p className={css.muted}>{t('taskLogTruncated')}</p>}
      </details>)}</div>
      {log.nextOffset !== null && <Button disabled={busy} onClick={() => { void more() }}>{t('moreTaskLog')}</Button>}
    </>}
    {mode === 'history' && history !== null && <>
      {history.records.length === 0 && <p className={css.empty}>{t('historyEmpty')}</p>}
      {history.records.map(item => <article className={css.historyEntry} key={item.revision}>
        <div className={css.actions}><Tag>{t(item.state === 'organized' || item.state === 'reviewed' ? 'curationOrganized'
          : item.state === 'draft' ? 'curationDraft' : 'curationPendingReview')}</Tag><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString()}</time></div>
        {item.note !== '' && <p>{item.note}</p>}
      </article>)}
      {history.nextRevision !== null && <Button disabled={busy} onClick={() => { void more() }}>{t('olderOrganizationHistory')}</Button>}
    </>}
    {busy && <p className={css.muted} role="status">{t('loading')}</p>}
    {failure !== null && <p className={css.error} role="alert">{t('error', { message: failure })}</p>}
  </section>
}
