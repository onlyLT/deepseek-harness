/**
 * The Cards page: the card list, one card's form with its uploads and the
 * run control, and the run history under either. Every fact arrives through
 * the store share and the injected callbacks; the page holds only which
 * submit attempt last flagged missing fields.
 */

import { useEffect, useState, type ChangeEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import type { CardDef, CardField, CardSummary, RunRecord, RunStatus } from '@deepseek-ai/dsh-meridian-cards/client'
import {
  Button, IconChevronLeftOutlineRegular, IconRefreshOutlineRegular, Input, Tag, relativeTime, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { CardsFace, CardsState, CardsStoreHandle, FormFiles, FormValues } from './cards-store.ts'
import { isFileField, missingRequired, readFileDrafts } from './form.ts'
import type { MeridianCardsKey, NS } from './locales.ts'
import css from './CardsPage.module.css'

/** Full component props assembled by the main slot renderer. */
export type CardsPageProps =
  PropsRuntime<'main'>
  & PropsLocale<typeof NS>
  & PropsStore<CardsStoreHandle>
  & InjectFace<CardsFace>

type Translate = CardsPageProps['t']
type Actions = CardsPageProps['actions']

const STATUS_KEYS = {
  'running': 'status.running',
  'succeeded': 'status.succeeded',
  'failed': 'status.failed',
  'cancelled': 'status.cancelled',
  'interrupted': 'status.interrupted',
  'incomplete-output': 'status.incomplete-output',
} satisfies Record<RunStatus, MeridianCardsKey>

const STATUS_TONES = {
  'running': 'info',
  'succeeded': 'success',
  'failed': 'danger',
  'cancelled': 'neutral',
  'interrupted': 'warning',
  'incomplete-output': 'warning',
} satisfies Record<RunStatus, TagTone>

/** Render the list, the form, and the run history. */
export function CardsPage({
  useStore, actions, ensure, refresh, select, submit, refreshRuns, openRun, t,
}: CardsPageProps): ReactNode {
  const state = useStore(s => s)
  useEffect(() => { ensure() }, [ensure])
  return (
    <div className={css.page} data-meridian-cards>
      {state.selectedCardId === null
        ? <CardList state={state} refresh={refresh} select={select} t={t} />
        : <CardForm state={state} actions={actions} submit={submit} t={t} />}
      <RunHistory runs={state.runs} runsAt={state.runsAt} runsError={state.runsError} refreshRuns={refreshRuns} openRun={openRun} t={t} />
    </div>
  )
}

function CardList({ state, refresh, select, t }: {
  readonly state: CardsState
  readonly refresh: CardsFace['refresh']
  readonly select: CardsFace['select']
  readonly t: Translate
}): ReactNode {
  return (
    <section className={css.section}>
      <div className={css.head}>
        <div>
          <h1 className={css.title}>{t('title')}</h1>
          <p className={css.intro}>{t('intro')}</p>
        </div>
        <Button size="sm" icon={<IconRefreshOutlineRegular size={16} />} aria-label={t('refresh')} onClick={refresh}>{t('refresh')}</Button>
      </div>
      {state.status === 'loading' && <p className={css.status}>{t('loading')}</p>}
      {state.loadError !== null && (
        <div className={css.failure} role="alert">
          <span>{t('loadFailed', { reason: state.loadError })}</span>
          <Button size="sm" variant="outline" onClick={refresh}>{t('retry')}</Button>
        </div>
      )}
      {state.status === 'ready' && state.cards.length === 0 && <p className={css.status}>{t('empty')}</p>}
      {state.cards.length > 0 && (
        <div className={css.grid}>
          {state.cards.map(card => <CardTile key={card.id} card={card} select={select} t={t} />)}
        </div>
      )}
    </section>
  )
}

function CardTile({ card, select, t }: {
  readonly card: CardSummary
  readonly select: CardsFace['select']
  readonly t: Translate
}): ReactNode {
  return (
    <button type="button" className={css.card} aria-label={t('openCard', { title: card.title })} onClick={() => { select(card.id) }}>
      <span className={css.cardIcon} aria-hidden="true">{card.icon}</span>
      <span className={css.cardBody}>
        <span className={css.cardTitle}>{card.title}</span>
        <span className={css.cardDescription}>{card.description}</span>
        <span className={css.cardMeta}>
          {card.recommendedTier !== undefined && <Tag tone="quiet">{t('tier', { tier: card.recommendedTier })}</Tag>}
          {card.hasContract && <Tag tone="info">{t('contractTag')}</Tag>}
        </span>
      </span>
    </button>
  )
}

function CardForm({ state, actions, submit, t }: {
  readonly state: CardsState
  readonly actions: Actions
  readonly submit: CardsFace['submit']
  readonly t: Translate
}): ReactNode {
  const card = state.selectedCard
  const [attempted, setAttempted] = useState(false)
  const missing = card === undefined ? [] : missingRequired(card, state.values, state.files)
  const start = (open: CardDef): void => {
    if (missing.length > 0) {
      setAttempted(true)
      return
    }
    submit(open.id, state.values, state.files)
  }
  return (
    <section className={css.section}>
      <div className={css.head}>
        <Button size="sm" icon={<IconChevronLeftOutlineRegular size={14} />} onClick={() => { actions.back() }}>{t('back')}</Button>
      </div>
      {card === undefined && state.cardError === null && <p className={css.status}>{t('cardLoading')}</p>}
      {state.cardError !== null && <div className={css.failure} role="alert">{t('cardLoadFailed', { reason: state.cardError })}</div>}
      {card !== undefined && (
        <form className={css.form} onSubmit={(event) => { event.preventDefault(); start(card) }}>
          <div className={css.formHead}>
            <span className={css.cardIcon} aria-hidden="true">{card.icon}</span>
            <div>
              <h1 className={css.title}>{card.title}</h1>
              <p className={css.intro}>{card.description}</p>
            </div>
          </div>
          {card.fields.map(field => (
            <Field key={field.key} field={field} values={state.values} files={state.files} actions={actions} t={t} />
          ))}
          {attempted && missing.length > 0 && (
            <p className={css.hint} role="alert">{t('missingRequired', { labels: missing.map(field => field.label).join(', ') })}</p>
          )}
          {state.submitError !== null && <div className={css.failure} role="alert">{t('submitFailed', { reason: state.submitError })}</div>}
          <div className={css.formActions}>
            <Button type="submit" variant="primary" disabled={state.submitting}>
              {state.submitting ? t('submitting') : t('submit')}
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}

function Field({ field, values, files, actions, t }: {
  readonly field: CardField
  readonly values: FormValues
  readonly files: FormFiles
  readonly actions: Actions
  readonly t: Translate
}): ReactNode {
  const id = `meridian-card-field-${field.key}`
  const value = values[field.key]
  const text = typeof value === 'string' ? value : (value ?? []).join(', ')
  const onText = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>): void => {
    actions.setValue(field.key, event.target.value)
  }
  return (
    <div className={css.field}>
      <label className={css.label} htmlFor={id}>
        {field.label}
        {field.required && <span className={css.required}>{t('required')}</span>}
      </label>
      {isFileField(field)
        ? <FileControl id={id} field={field} chosen={files[field.key] ?? []} actions={actions} t={t} />
        : field.type === 'textarea'
          ? <textarea id={id} className={css.textarea} value={text} placeholder={field.placeholder} onChange={onText} />
          : field.type === 'select'
            ? (
              <select id={id} className={css.select} value={text} onChange={onText}>
                {text === '' && <option value="">{t('selectPlaceholder')}</option>}
                {(field.options ?? []).map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            )
            : (
              <Input
                id={id}
                className={clsx(css.input)}
                value={text}
                placeholder={field.placeholder ?? (field.type === 'dir' ? t('dirPlaceholder') : undefined)}
                onChange={onText}
              />
            )}
    </div>
  )
}

function FileControl({ id, field, chosen, actions, t }: {
  readonly id: string
  readonly field: CardField
  readonly chosen: FormFiles[string]
  readonly actions: Actions
  readonly t: Translate
}): ReactNode {
  const multiple = field.type === 'files'
  return (
    <div className={css.fileRow}>
      <label className={clsx(css.fileButton)}>
        <input
          id={id}
          type="file"
          className={css.fileInput}
          multiple={multiple}
          onChange={(event) => {
            void readFileDrafts(event.target.files ?? []).then((drafts) => { actions.setFiles(field.key, drafts) })
          }}
        />
        {multiple ? t('filesChoose') : t('fileChoose')}
      </label>
      <span className={css.fileNames}>
        {chosen.length === 0 ? t('noFile') : chosen.map(file => file.name).join(', ')}
      </span>
    </div>
  )
}

function RunHistory({ runs, runsAt, runsError, refreshRuns, openRun, t }: {
  readonly runs: readonly RunRecord[]
  readonly runsAt: number
  readonly runsError: string | null
  readonly refreshRuns: CardsFace['refreshRuns']
  readonly openRun: CardsFace['openRun']
  readonly t: Translate
}): ReactNode {
  return (
    <section className={css.section}>
      <div className={css.head}>
        <h2 className={css.subtitle}>{t('runsTitle')}</h2>
        <Button size="sm" icon={<IconRefreshOutlineRegular size={16} />} onClick={refreshRuns}>{t('refresh')}</Button>
      </div>
      {runsError !== null && <div className={css.failure} role="alert">{t('runsFailed', { reason: runsError })}</div>}
      {runs.length === 0 && runsError === null && <p className={css.status}>{t('runsEmpty')}</p>}
      {runs.length > 0 && (
        <ul className={css.runs}>
          {runs.map((run) => {
            const time = relativeTime(Date.parse(run.createdAt), runsAt)
            return (
              <li key={run.runId} className={css.run}>
                <Tag tone={STATUS_TONES[run.status]} className={css.runStatus}>{t(STATUS_KEYS[run.status])}</Tag>
                <span className={css.runBody}>
                  <span className={css.runTitle}>{run.cardTitle}</span>
                  <span className={css.runMeta}>
                    <span>{t(`time.${time.unit}`, { n: time.n })}</span>
                    {run.attempts > 0 && <span>{t('attempts', { count: run.attempts })}</span>}
                    {run.error !== undefined && <span className={css.runError}>{t('runError', { error: run.error })}</span>}
                  </span>
                </span>
                <Button size="sm" variant="outline" onClick={() => { openRun(run.sessionId) }}>{t('openRun')}</Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
