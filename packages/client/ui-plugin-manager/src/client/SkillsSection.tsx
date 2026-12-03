/** User skill imports, discovery controls, instruction previews, and confirmed removal. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Input, Modal, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ManagedSkill, SkillUpload, SkillUploadFile } from '@deepseek-ai/dsh-plugin-manager/types'
import type { SkillsFace } from './skills-controller.ts'
import type { PluginManagerLocaleKey } from './locales.ts'
import css from './SkillsSection.module.css'

type SkillsProps = PropsRuntime<'plugins.skills'> & PropsLocale<'pluginManager'> & InjectFace<SkillsFace>
type Selection = { kind: SkillUpload['kind']; files: File[]; label: string }

const PROBLEMS: Record<string, PluginManagerLocaleKey> = {
  invalid: 'skillInvalid', limit: 'skillLimit', conflict: 'skillConflict', 'not-found': 'skillNotFound', 'read-only': 'skillReadOnly',
}

const SOURCES: Record<string, PluginManagerLocaleKey> = {
  'user-dsh': 'skillSourceUser', 'user-agents': 'skillSourceShared', 'project-dsh': 'skillSourceProject',
  'project-agents': 'skillSourceProject', bundled: 'skillSourceBundled', runtime: 'skillSourceRuntime', custom: 'skillSourceCustom',
}

async function encodeFile(file: File, path: string): Promise<SkillUploadFile> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const chunks: string[] = []
  for (let at = 0; at < bytes.length; at += 8192) chunks.push(String.fromCharCode(...bytes.subarray(at, at + 8192)))
  return { path, data: btoa(chunks.join('')) }
}

/** Render the user-home manager in the Plugins page's dedicated section. */
export function SkillsSection(props: SkillsProps): ReactNode {
  const { t, ensureSkills } = props
  const state = props.useSkills(value => value)
  const [query, setQuery] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [reading, setReading] = useState(false)
  const [fileError, setFileError] = useState<PluginManagerLocaleKey | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  useEffect(() => { ensureSkills() }, [ensureSkills])
  useEffect(() => {
    if (state.uploaded !== null) { setUploadOpen(false); setSelection(null); setFileError(null) }
  }, [state.uploaded])
  const busy = reading || state.busy
  const catalog = state.catalog
  const filter = query.trim().toLowerCase()
  const shown = catalog?.skills.filter(skill => `${skill.name} ${skill.description}`.toLowerCase().includes(filter)) ?? []
  const choose = (files: File[], directory: boolean): void => {
    setFileError(null)
    const first = files[0]
    if (first === undefined) { setSelection(null); return }
    const kind = directory ? 'directory' : first.name.toLowerCase().endsWith('.zip') ? 'zip' : 'markdown'
    if (catalog !== null && (files.length > catalog.uploadFiles || files.reduce((sum, file) => sum + file.size, 0) > catalog.uploadBytes)) {
      setFileError('skillLimit'); setSelection(null); return
    }
    setSelection({ kind, files, label: directory ? first.webkitRelativePath.split('/')[0] as string : first.name })
  }
  const upload = async (selected: Selection): Promise<void> => {
    setReading(true)
    try {
      const files: SkillUploadFile[] = []
      for (const file of selected.files) files.push(await encodeFile(file, selected.kind === 'directory' ? file.webkitRelativePath : file.name))
      props.uploadSkill({ kind: selected.kind, files })
    } catch (_error) {
      // File handles can become unreadable after the native picker closes.
      setFileError('skillFileReadError')
    } finally { setReading(false) }
  }
  const closeUpload = (): void => { if (!busy) { setUploadOpen(false); setSelection(null); setFileError(null) } }
  const openUpload = (): void => { setSelection(null); setFileError(null); setUploadOpen(true) }
  const source = (skill: ManagedSkill): string => t(SOURCES[skill.source] ?? 'skillSourceOther')
  const failure = state.failure === null ? null : t(PROBLEMS[state.failure.reason] ?? 'skillOperationError')

  return (
    <section className={css.section} data-skill-manager aria-busy={busy}>
      <div className={css.header}>
        <div><h2 className={css.heading}>{t('skillsTitle')}</h2><p className={css.description}>{t('skillsDescription')}</p></div>
        <div className={css.actions}>
          <Button variant="outline" size="sm" disabled={busy} onClick={props.refreshSkills}>{t('skillRefresh')}</Button>
          <Button variant="primary" size="sm" disabled={busy || catalog === null} onClick={openUpload}>{t('skillUpload')}</Button>
        </div>
      </div>
      <Input type="search" aria-label={t('skillSearch')} placeholder={t('skillSearch')} value={query} onChange={(event) => { setQuery(event.target.value) }} />
      {state.status === 'loading' ? <p role="status">{t('skillLoading')}</p> : null}
      {failure === null ? null : <p role="alert" className={css.error}>{failure}</p>}
      {state.uploaded === null ? null : <p role="status">{t('skillImported', { name: state.uploaded })}</p>}
      {catalog !== null && shown.length === 0 ? <p className={css.description}>{t(filter === '' ? 'skillEmpty' : 'skillNoMatches')}</p> : null}
      <ul className={css.list}>
        {shown.map(skill => (
          <li key={`${skill.source}:${skill.path ?? skill.name}:${String(skill.enabled)}`} className={css.card} data-managed-skill={skill.name}>
            <div className={css.main}>
              <button type="button" className={css.name} onClick={() => { props.previewSkill(skill) }} aria-label={t('skillView', { name: skill.name })}>{skill.name}</button>
              <p className={css.description}>{skill.description || t('noDescription')}</p>
              <div className={css.tags}>
                <Tag>{source(skill)}</Tag>
                {!skill.managed ? <Tag>{t('skillReadOnlyTag')}</Tag> : null}
                {!skill.enabled ? <Tag>{t('skillDisabled')}</Tag> : null}
                {skill.error === undefined ? null : <Tag tone="danger">{t('statusProblem')}</Tag>}
              </div>
            </div>
            {skill.managed ? (
              <div className={css.actions}>
                <Switch checked={skill.enabled} disabled={busy} label={t('skillEnable', { name: skill.name })} onChange={() => { props.toggleSkill(skill) }} />
                <Button variant="outline" size="sm" disabled={busy} aria-label={t('skillRemoveName', { name: skill.name })} onClick={() => { props.askRemoveSkill(skill) }}>{t('skillRemove')}</Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <Modal open={uploadOpen} title={t('skillUpload')} closeLabel={t('close')} onClose={closeUpload} description={t('skillUploadDescription')}
        footer={<><Button variant="outline" disabled={busy} onClick={closeUpload}>{t('close')}</Button><Button variant="primary" disabled={busy || selection === null} onClick={selection === null ? undefined : () => { void upload(selection) }}>{t(busy ? 'skillUploading' : 'skillImport')}</Button></>}>
        <div className={css.upload}>
          <div className={css.actions}>
            <Button variant="outline" disabled={busy} onClick={() => { const input = fileInput.current as HTMLInputElement; input.value = ''; input.click() }}>{t('skillChooseFile')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { const input = folderInput.current as HTMLInputElement; input.value = ''; input.click() }}>{t('skillChooseFolder')}</Button>
          </div>
          <input hidden ref={fileInput} type="file" accept=".md,.zip" aria-label={t('skillChooseFile')} onChange={(event) => { choose(Array.from(event.target.files as FileList), false) }} />
          <input hidden ref={folderInput} type="file" {...{ webkitdirectory: '', directory: '' }} multiple aria-label={t('skillChooseFolder')} onChange={(event) => { choose(Array.from(event.target.files as FileList), true) }} />
          {selection === null ? null : <p>{t('skillSelected', { name: selection.label, count: String(selection.files.length) })}</p>}
          {catalog === null ? null : <p className={css.description}>{t('skillLimits', { bytes: String(Math.round(catalog.uploadBytes / 1024 / 1024 * 10) / 10), count: String(catalog.uploadFiles) })}</p>}
          {fileError === null ? null : <p role="alert" className={css.error}>{t(fileError)}</p>}
          {failure === null ? null : <p role="alert" className={css.error}>{failure}</p>}
          {state.failure?.diagnostic === undefined ? null : <p className={css.diagnostic}>{state.failure.diagnostic}</p>}
        </div>
      </Modal>
      <Modal open={state.selected !== null} title={state.selected?.name ?? ''} closeLabel={t('close')} onClose={props.closeSkill} description={state.selected?.description ?? ''}>
        {state.selected?.path === undefined ? null : <p className={css.path}>{state.selected.path}</p>}
        {failure === null ? null : <p role="alert" className={css.error}>{failure}</p>}
        {state.content === null && failure !== null ? null : <pre className={css.preview}>{state.content ?? t('skillLoading')}</pre>}
      </Modal>
      <Modal open={state.confirm !== null} title={t('skillRemoveConfirm', { name: state.confirm?.name ?? '' })} closeLabel={t('close')} onClose={props.cancelRemoveSkill} description={t('skillRemoveDescription')}
        footer={<><Button variant="outline" disabled={busy} onClick={props.cancelRemoveSkill}>{t('cancel')}</Button><Button variant="primary" disabled={busy} onClick={props.confirmRemoveSkill}>{t('skillRemove')}</Button></>}>
        {failure === null ? null : <p role="alert" className={css.error}>{failure}</p>}
      </Modal>
    </section>
  )
}
