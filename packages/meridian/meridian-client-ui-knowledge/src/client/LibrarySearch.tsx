/** Keyword entry and reversible filters shared by the list and graph. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button, IconCloseOutline16, IconSearchOutline16, IconSparkle16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { KnowledgeState } from './controller.ts'
import { qualityLabels } from './SearchPreview.tsx'
import css from './KnowledgePage.module.css'

/** Filters that apply independently from the current phrase and collection. */
export type SearchFilter = 'kind' | 'category' | 'extension' | 'mode' | 'field' | 'quality'

interface SearchProps extends PropsLocale<'meridianKnowledge'> {
  readonly state: KnowledgeState
  readonly list: boolean
  readonly children: ReactNode
  readonly query: string
  readonly setQuery: (text: string) => void
  readonly submit: (text: string) => void
  readonly filter: (field: SearchFilter, value: string) => void
  readonly clearFilters: () => void
  readonly askForm: string
  readonly askOpen: boolean
  readonly askDisabled: boolean
  readonly toggleQuestion: () => void
}

/**
 * Focus the current search with slash outside editors and dialogs. Search only on submission or explicit clearing.
 * @param props - submitted request, draft input, filters and scoped question controls.
 * @returns the search form and active criteria.
 */
export function LibrarySearch({
  state, list, children, query, setQuery, submit, filter, clearFilters, askForm, askOpen, askDisabled, toggleQuestion, t,
}: SearchProps): ReactNode {
  const { request, catalog } = state
  const { field, quality, kind, category, extension, mode } = request
  const numberOnly = field === 'number'
  const searchLabel = numberOnly ? t('searchNumber') : field === 'title' ? t('searchTitle') : t('search')
  const counts = list ? state.result.qualityCounts : undefined
  const [expanded, setExpanded] = useState(false)
  const filterId = useId()
  const input = useRef<HTMLInputElement>(null)
  const filterButton = useRef<HTMLButtonElement>(null)
  const criteria: { key: SearchFilter; label: string }[] = []
  if (kind) criteria.push({ key: 'kind', label: t(kind) })
  if (category) criteria.push({ key: 'category', label: category })
  if (extension) criteria.push({ key: 'extension', label: extension.toUpperCase() })
  if (mode && mode !== 'all') criteria.push({ key: 'mode', label: t(mode === 'any' ? 'queryAny' : 'queryPhrase') })
  const count = criteria.length + Number(quality !== undefined)

  useEffect(() => {
    function focusSearch(event: KeyboardEvent): void {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]')) return
      if (document.querySelector('dialog[open],[role="dialog"]:not([aria-hidden="true"]),[data-knowledge-detail]')) return
      event.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    document.addEventListener('keydown', focusSearch)
    return () => { document.removeEventListener('keydown', focusSearch) }
  }, [])

  function clearQuery(): void {
    setQuery('')
    submit('')
    input.current?.focus()
  }

  return <>
    <div className={css.searchLine}>
      <form className={css.searchBox} role="search" onSubmit={(event) => { event.preventDefault(); submit(query) }}>
        <select aria-label={t('searchField')} className={css.searchField} value={field ?? 'all'}
          onChange={(event) => { filter('field', event.target.value) }}>
          <option value="all">{t('searchFieldAll')}</option>
          <option value="title">{t('searchFieldTitle')}</option>
          <option value="number">{t('searchFieldNumber')}</option>
        </select>
        <span className={css.searchGlyph}><IconSearchOutline16 size={18} /></span>
        <input type="search" ref={input} aria-label={searchLabel} aria-keyshortcuts="/" title={t('focusSearch')}
          placeholder={numberOnly || field === 'title' ? searchLabel : t('searchPlaceholder')} value={query}
          onChange={(event) => { setQuery(event.target.value) }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.preventDefault()
            if (query || request.query) clearQuery()
            else event.currentTarget.blur()
          }} />
        {query || request.query
          ? <button type="button" aria-label={t('clearSearch')} title={t('clearSearch')} className={css.iconButton} onClick={clearQuery}><IconCloseOutline16 /></button>
          : <kbd aria-hidden="true">{t('searchShortcut')}</kbd>}
        <button type="submit" className={css.submitSearch} aria-label={t('searchAction')}><IconSearchOutline16 /><span>{t('searchAction')}</span></button>
      </form>
      {list && <Button className={css.askButton} variant="outline" icon={<IconSparkle16 />} aria-expanded={askOpen}
        aria-label={t('askKnowledge')} title={t('askKnowledge')} aria-controls={askForm} disabled={askDisabled}
        onClick={toggleQuestion}><span className={css.askLabel}>{t('askKnowledge')}</span></Button>}
    </div>
    {numberOnly && <p className={css.numberHint}>{t('numberHelp')}</p>}
    <div className={css.toolRow}>
      <div className={css.filterBar}>
        <div role="group" className={css.qualityGroup} aria-label={t('qualityGroup')} title={t('qualityHelp')}>
          {(['all', 'readable', 'review', 'unavailable'] as const).map((group) => {
            const label = t(group === 'all' ? 'qualityAll' : qualityLabels[group])
            const value = counts === undefined ? undefined
              : group === 'all' ? counts.readable + counts.review + counts.unavailable : counts[group]
            return <button type="button" key={group} data-quality={group} aria-pressed={(quality ?? 'all') === group}
              aria-label={value === undefined ? label : t('qualityCount', { label, count: String(value) })}
              onClick={() => { filter('quality', group === 'all' ? '' : group) }}>
              {label}{value !== undefined && <span>{value}</span>}
            </button>
          })}
        </div>
        <button type="button" ref={filterButton} className={css.filterToggle} aria-controls={filterId} aria-expanded={expanded}
          aria-label={count ? t('searchFiltersActive', { count: String(count) }) : t('searchFilters')}
          onClick={() => { setExpanded(!expanded) }}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round">
            <path d="M2 5h3m3 0h6M2 11h6m3 0h3"/><circle cx="6.5" cy="5" r="1.5"/><circle cx="9.5" cy="11" r="1.5"/>
          </svg>
          <span>{expanded ? t('closeFilters') : t('searchFilters')}</span>
          {count > 0 && <b>{count}</b>}
        </button>
      </div>
      {children}
    </div>
    <div id={filterId} hidden={!expanded} className={css.filterPanel} onKeyDown={(event) => {
      if (event.key === 'Escape') { setExpanded(false); filterButton.current?.focus() }
    }}>
      <div className={css.filters}>
        <label>{t('kind')}<select aria-label={t('kind')} className={css.select} value={kind ?? ''} onChange={(event) => { filter('kind', event.target.value) }}>
          <option value="">{t('allKinds')}</option><option value="source">{t('source')}</option><option value="wiki">{t('wiki')}</option>
        </select></label>
        <label>{t('category')}<select aria-label={t('category')} className={css.select} value={category ?? ''} onChange={(event) => { filter('category', event.target.value) }}>
          <option value="">{t('allCategories')}</option>{catalog?.categories.map(name => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>{t('extension')}<select aria-label={t('extension')} className={css.select} value={extension ?? ''} onChange={(event) => { filter('extension', event.target.value) }}>
          <option value="">{t('allExtensions')}</option>{catalog?.extensions.map(ext => <option key={ext} value={ext}>{ext.toUpperCase()}</option>)}
        </select></label>
        {!numberOnly && <label>{t('queryMode')}<select aria-label={t('queryMode')} className={css.select} value={mode ?? 'all'} onChange={(event) => { filter('mode', event.target.value) }}>
          <option value="all">{t('queryAll')}</option><option value="any">{t('queryAny')}</option><option value="phrase">{t('queryPhrase')}</option>
        </select></label>}
      </div>
    </div>
    {(criteria.length > 0 || (expanded && count > 0)) && <div className={css.criteria}>
      {criteria.map(item => <button type="button" key={item.key} aria-label={t('removeFilter', { name: item.label })}
        onClick={() => { filter(item.key, item.key === 'mode' ? 'all' : '') }}>{item.label}<IconCloseOutline16 size={13} /></button>)}
      <button type="button" className={css.resetFilters} onClick={clearFilters}>{t('searchClearFilters')}</button>
    </div>}
  </>
}
