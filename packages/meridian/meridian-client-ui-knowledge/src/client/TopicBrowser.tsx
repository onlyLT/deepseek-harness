/** Topic summaries and documents loaded against one published directory revision. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Checkbox, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CollectionId, KnowledgeCursor, KnowledgeId, KnowledgeSearchResult } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { KnowledgeFace } from './controller.ts'
import css from './KnowledgePage.module.css'

type Topics = Awaited<ReturnType<KnowledgeFace['collectionTopics']>>
type Localized = PropsLocale<'meridianKnowledge'>
interface Position {
  readonly offsets: readonly number[]
  readonly revision?: string
  readonly topic?: { readonly id: string; readonly title: string }
}

function TopicSourceSearch({ id, search, selected, toggle, disabled, t }: Localized & {
  readonly id: CollectionId
  readonly search: KnowledgeFace['searchSources']
  readonly selected: readonly KnowledgeId[]
  readonly toggle: (id: KnowledgeId, checked: boolean) => void
  readonly disabled: boolean
}): ReactNode {
  const [input, setInput] = useState('')
  const [request, setRequest] = useState<{ query: string; cursor?: KnowledgeCursor } | null>(null)
  const [page, setPage] = useState<KnowledgeSearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (request === null) return
    let disposed = false
    const pending = request.cursor === undefined ? search(request.query, id) : search(request.query, id, request.cursor)
    void pending.then((result) => {
      if (!disposed) setPage(result)
    }, (error: unknown) => {
      if (!disposed) setError(error instanceof Error ? error.message : String(error))
    })
    return () => { disposed = true }
  }, [id, request, search])
  const items = page?.items.filter(item => item.kind === 'source' && item.status === 'ready')
  const cursor = page?.nextCursor
  return <details className={css.librarianDisclosure}>
    <summary>{t('findEvidenceSource')}</summary>
    <div className={css.librarianEvidence}>
      <form className={css.search} onSubmit={(event) => {
        event.preventDefault()
        if (input.trim() === '' || disabled) return
        setPage(null)
        setError(null)
        setRequest({ query: input.trim() })
      }}>
        <Input type="search" aria-label={t('findEvidenceSource')} value={input} disabled={disabled} maxLength={500}
          onChange={(event) => { setInput(event.target.value) }} />
        <Button type="submit" disabled={input.trim() === '' || disabled}>{t('searchAction')}</Button>
      </form>
      {error !== null && <p role="alert" className={css.error}>{t('error', { message: error })}</p>}
      {error === null && request !== null && page === null && <p role="status" className={css.muted}>{t('loading')}</p>}
      {items?.length === 0 && cursor == null && <p className={css.muted}>{t('librarianSourceSearchEmpty')}</p>}
      {items !== undefined && items.length > 0 && <ul className={css.librarianRows}>{items.map(item =>
        <li key={item.id} className={css.librarianRow}>
          <Checkbox checked={selected.includes(item.id)} onChange={(checked) => { toggle(item.id, checked) }}
            label={item.title} disabled={disabled} />
          <code className={css.muted}>{item.relativePath}</code>
        </li>)}</ul>}
      {cursor != null && request !== null && <Button disabled={disabled} size="sm" onClick={() => {
        setPage(null)
        setError(null)
        setRequest({ query: request.query, cursor })
      }}>{t('moreEvidenceSources')}</Button>}
    </div>
  </details>
}

/**
 * Read a small topic page, then reveal documents when a topic is selected.
 * @param props - scoped directory reader, original search, topic publication, open-document callback and locale.
 * @returns a paged directory whose navigation preserves the published revision.
 */
export function TopicBrowser({ id, load, publish, searchSources, select, maxSources, t }: Localized & {
  readonly id: CollectionId
  readonly load: KnowledgeFace['collectionTopics']
  readonly publish: KnowledgeFace['runTopicWiki']
  readonly searchSources: KnowledgeFace['searchSources']
  readonly select: KnowledgeFace['select']
  readonly maxSources: number | undefined
}): ReactNode {
  const [position, setPosition] = useState<Position>({ offsets: [0] })
  const [page, setPage] = useState<Topics | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [selected, setSelected] = useState<readonly KnowledgeId[]>([])
  const [publishing, setPublishing] = useState(false)
  const [publishFailure, setPublishFailure] = useState<string | null>(null)
  const activePublish = useRef<AbortController | null>(null)
  const { offsets, topic } = position
  const overLimit = maxSources !== undefined && selected.length > maxSources
  useEffect(() => {
    let disposed = false
    const { revision } = position
    const topicId = position.topic?.id
    const offset = position.offsets.at(-1) ?? 0
    void load({ id, offset, limit: 12, ...(topicId === undefined ? {} : { topicId }), ...(revision === undefined ? {} : { revision }) })
      .then((result) => { if (!disposed) setPage(result) }, (error: unknown) => {
        if (!disposed) setFailure(error instanceof Error ? error.message : String(error))
      })
    return () => { disposed = true }
  }, [id, load, position])

  useEffect(() => () => { activePublish.current?.abort(); activePublish.current = null }, [])

  function go(next: Position): void {
    if (next.topic?.id !== topic?.id) {
      setSelected([])
      setPublishFailure(null)
    }
    setPage(null)
    setFailure(null)
    setPosition(next)
  }

  function cancelPublish(): void {
    activePublish.current?.abort()
    activePublish.current = null
    setPublishing(false)
  }

  function toggle(id: KnowledgeId, checked: boolean): void {
    setSelected(current => checked ? [...new Set([...current, id])] : current.filter(itemId => itemId !== id))
  }

  async function updateTopic(category: string): Promise<void> {
    if (selected.length === 0 || overLimit || topic === undefined || activePublish.current !== null) return
    const current = new AbortController()
    activePublish.current = current
    setPublishing(true)
    setPublishFailure(null)
    try {
      const result = await publish({ collectionId: id, category, documentIds: selected }, current.signal)
      if (current.signal.aborted) return
      setSelected([])
      go({ offsets: [0], topic })
      select(result.document.id)
    } catch (error) {
      if (!current.signal.aborted) setPublishFailure(error instanceof Error ? error.message : String(error))
    } finally {
      if (activePublish.current === current) {
        activePublish.current = null
        setPublishing(false)
      }
    }
  }

  return <section className={css.librarianStack} aria-label={t('librarianTopics')}>
    {topic !== undefined && <div className={css.librarianRowHeader}><h3>{topic.title}</h3>
      <Button size="sm" disabled={publishing} onClick={() => { go({ offsets: [0] }) }}>{t('librarianBackToTopics')}</Button>
    </div>}
    {failure !== null ? <div className={css.actions}>
      <p className={css.error} role="alert">{t('error', { message: failure })}</p>
      <Button size="sm" onClick={() => { go({ offsets: [0] }) }}>{t('librarianRestartTopics')}</Button>
    </div> : page === null ? <p role="status" className={css.muted}>{t('loading')}</p>
      : <>
        {page.items.length === 0 ? <p className={css.muted}>{t(page.view === 'topics' ? 'librarianTopicsEmpty' : 'librarianTopicEmpty')}</p>
          : page.view === 'topics' ? <ul className={css.librarianRows}>{page.items.map(item => <li key={item.id} className={css.librarianRow}>
            <Button size="sm" className={css.textButton} onClick={() => {
              go({ offsets: [0], revision: page.revision, topic: { id: item.id, title: item.title } })
            }}>{item.title}</Button>
            <p className={css.muted}>{t('librarianTopicCounts', { documents: String(item.documents), wikiPages: String(item.wikiPages) })}</p>
            {item.preview !== undefined && item.preview.excerpt !== '' && <p className={css.excerpt}>{item.preview.excerpt}</p>}
          </li>)}</ul> : <ul className={css.librarianRows}>{page.items.map(item => <li key={item.id} className={css.librarianRow}>
            <div className={css.librarianRowHeader}>
              <div className={css.actions}>
                {page.category !== null && item.kind === 'source' && item.status === 'ready' &&
                  <Checkbox label={t('chooseForWiki', { title: item.title })} className={css.rowCheckbox} checked={selected.includes(item.id)} disabled={publishing}
                    onChange={(checked) => { toggle(item.id, checked) }} />}
                <Button size="sm" className={css.textButton} aria-label={t('librarianOpenNamed', { title: item.title })}
                  onClick={() => { select(item.id) }}>{item.title}</Button>
              </div>
              <div className={css.actions}><Tag>{t(item.kind)}</Tag><Tag>{t(item.status)}</Tag></div>
            </div>
            {item.excerpt !== '' && <p className={css.excerpt}>{item.excerpt}</p>}
          </li>)}</ul>}
        {page.view === 'topic' && page.category !== null && <div className={css.librarianStack}>
          <p className={css.muted}>{t('librarianTopicSelection')}</p>
          <TopicSourceSearch id={id} search={searchSources} selected={selected} toggle={toggle} disabled={publishing} t={t} />
          {publishFailure !== null && <p role="alert" className={css.error}>{t('error', { message: publishFailure })}</p>}
          <div className={css.actions}>
            {selected.length > 0 && <span>{t('selectedCount', { count: String(selected.length) })}</span>}
            {overLimit && <span role="alert" className={css.error}>{t('selectionLimit', { limit: String(maxSources) })}</span>}
            <Button variant="primary" disabled={publishing || selected.length === 0 || overLimit}
              onClick={() => { if (page.category !== null) void updateTopic(page.category) }}>{t('librarianUpdateTopic')}</Button>
            {publishing && <><span role="status">{t('librarianUpdatingTopic')}</span>
              <Button onClick={cancelPublish}>{t('cancel')}</Button></>}
          </div>
        </div>}
        {(offsets.length > 1 || page.nextOffset !== null) && <div className={css.pagination}>
          <Button size="sm" disabled={publishing || offsets.length === 1} onClick={() => {
            go({ ...position, revision: page.revision, offsets: offsets.slice(0, -1) })
          }}>{t('previous')}</Button>
          <span>{t('page', { page: String(offsets.length) })}</span>
          <Button size="sm" disabled={publishing || page.nextOffset === null} onClick={() => {
            if (page.nextOffset !== null) go({ ...position, revision: page.revision, offsets: [...offsets, page.nextOffset] })
          }}>{t('next')}</Button>
        </div>}
      </>}
  </section>
}
