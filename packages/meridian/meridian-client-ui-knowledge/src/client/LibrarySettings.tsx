/** Library initialization, explicit instruction approval and generated directory navigation. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, MarkdownDelegateProvider, MarkdownText, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CollectionId, KnowledgeCollectionGuide, KnowledgeCollectionIndex, KnowledgeId, KnowledgeProfile,
  KnowledgeRuleDraft } from '@deepseek-ai/dsh-meridian-knowledge/types'
import type { OrganizationActions } from './OrganizationDialogs.tsx'
import css from './KnowledgePage.module.css'

/**
 * Preview draft instructions, approve exact versions, and browse live generated navigation.
 * @param props - collection identity, Remote actions and localized copy.
 * @returns the library settings and initialization dialog.
 */
export function LibrarySettings({ id, actions, close, t }: PropsLocale<'meridianKnowledge'> & {
  readonly id: CollectionId
  readonly actions: OrganizationActions
  readonly close: () => void
}): ReactNode {
  const alive = useRef(true)
  const [guide, setGuide] = useState<KnowledgeCollectionGuide | null>(null)
  const [purpose, setPurpose] = useState('')
  const [profile, setProfile] = useState<KnowledgeProfile>('general')
  const [tags, setTags] = useState('')
  const [content, setContent] = useState('')
  const [approved, setApproved] = useState<readonly string[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState<string | null>(null)
  const [navigation, setNavigation] = useState<KnowledgeCollectionIndex | null>(null)
  function adopt(value: KnowledgeCollectionGuide): void {
    setGuide(value)
    const fields = value.ruleDraft ?? value.settings
    setPurpose(fields.purpose); setProfile(fields.profile); setTags(fields.tags.join('、'))
    setContent(value.ruleDraft?.content ?? ''); setConfirmed(false)
    setApproved(value.rules.filter(rule => rule.status === 'approved' && rule.name !== '库级规程.md').map(rule => rule.name))
  }
  useEffect(() => {
    alive.current = true
    void actions.openCollection(id).then((value) => { if (alive.current) adopt(value) })
      .catch((error: unknown) => { if (alive.current) setFailure(error instanceof Error ? error.message : String(error)) })
      .finally(() => { if (alive.current) setBusy(false) })
    return () => { alive.current = false }
  }, [actions.openCollection, id])
  const parsedTags = [...new Set(tags.split(/[,，、\n]/u).map(value => value.trim()).filter(Boolean))]
  const draft = guide?.ruleDraft
  const dirty = draft !== undefined && (content !== draft.content || purpose !== draft.purpose || profile !== draft.profile
    || JSON.stringify(parsedTags) !== JSON.stringify(draft.tags))
  const active = draft !== undefined && draft.revision === guide?.settings.managedRule?.revision
  async function perform(operation: () => Promise<void>): Promise<void> {
    setBusy(true); setFailure(null)
    try { await operation() }
    catch (error) { if (alive.current) setFailure(error instanceof Error ? error.message : String(error)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function saveDraft(): Promise<KnowledgeRuleDraft | undefined> {
    if (guide === null) return undefined
    await actions.saveCollectionSettings({ ...guide.settings,
      ...(draft === undefined ? { purpose, profile, tags: parsedTags } : {}),
      rules: guide.rules.filter(rule => rule.name !== '库级规程.md' && approved.includes(rule.name)).map(({ name, sha256 }) => ({ name, sha256 })) })
    if (draft === undefined) return undefined
    return actions.saveCollectionRuleDraft({ id, revision: draft.revision, purpose, profile, tags: parsedTags, content })
  }
  async function loadIndex(offset = 0): Promise<void> {
    await perform(async () => {
      const next = await actions.readCollectionIndex(id, offset)
      if (alive.current) setNavigation(previous => offset === 0 || previous?.revision !== next.revision ? next
        : { ...next, offset: 0, content: previous.content + next.content })
    })
  }
  const profiles = ['general', 'policy', 'project', 'standard', 'duties'] as const
  const labels = { general: 'profileGeneral', policy: 'profilePolicy', project: 'profileProject', standard: 'profileStandard', duties: 'profileDuties' } as const
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string} title={t('collectionSettings')}
    closeLabel={t('cancel')} onClose={() => { if (!busy) close() }} footer={<>
      <Button disabled={busy} onClick={close}>{t('cancel')}</Button>
      <Button disabled={busy || guide === null || (draft !== undefined && content.trim() === '')} onClick={() => { void perform(async () => {
        await saveDraft()
        if (alive.current) adopt(await actions.openCollection(id))
      }) }}>{t(draft === undefined ? 'saveSettings' : 'saveRuleDraft')}</Button>
      {draft !== undefined && <Button variant="primary" disabled={busy || dirty || !confirmed || active} onClick={() => { void perform(async () => {
        await actions.approveCollectionRules({ id, revision: draft.revision, sha256: draft.sha256 })
        if (alive.current) adopt(await actions.openCollection(id))
      }) }}>{t('activateRuleDraft')}</Button>}
    </>}>
    <div className={css.form}>
      {guide !== null && <>
        <strong>{guide.collection.name}</strong>
        <label>{t('collectionPurpose')}<textarea aria-label={t('collectionPurpose')} className={css.textarea} maxLength={4000} value={purpose} disabled={busy} onChange={(event) => { setPurpose(event.target.value); setConfirmed(false) }} rows={3} /></label>
        <details><summary>{t('curationOptions')}</summary>
          <label>{t('curationTemplate')}<select aria-label={t('curationTemplate')} className={css.select} value={profile} disabled={busy} onChange={(event) => { setProfile(event.target.value as KnowledgeProfile); setConfirmed(false) }}>
            {profiles.map(value => <option key={value} value={value}>{t(labels[value])}</option>)}
          </select></label>
          <label>{t('controlledTags')}<textarea aria-label={t('controlledTags')} className={css.textarea} value={tags} disabled={busy} onChange={(event) => { setTags(event.target.value); setConfirmed(false) }} rows={2} /></label>
          <p className={css.muted}>{t('controlledTagsHint')}</p>
        </details>
        <section><h3>{t('managedRuleDraft')}</h3><p className={css.notice}>{t('managedRulesHint')}</p>
          {draft === undefined ? <Button disabled={busy} onClick={() => { void perform(async () => {
            await actions.prepareCollectionRules(id)
            if (alive.current) adopt(await actions.openCollection(id))
          }) }}>{t('prepareRuleDraft')}</Button> : <>
            <Tag tone={active ? 'success' : 'warning'}>{t(active ? 'ruleApproved' : 'ruleUnapproved')}</Tag>
            <p className={css.muted}>{t('ruleRevision', { revision: draft.revision.slice(0, 8) })}</p>
            <div data-knowledge-rule-preview><MarkdownText text={content} labels={{ code: { copyLabel: t('copyCode'), copiedLabel: t('copied') }, footnotes: t('links') }} /></div>
            <details><summary>{t('editRuleDraft')}</summary><textarea aria-label={t('editRuleDraft')} className={css.textarea} value={content} disabled={busy} onChange={(event) => { setContent(event.target.value); setConfirmed(false) }} rows={14} /></details>
            <div className={css.actions}>
              <Button disabled={busy} onClick={() => { void perform(async () => {
                if (dirty) await saveDraft()
                const session = await actions.generateCollectionRules(id)
                if (alive.current) { close(); actions.openTask(session) }
              }) }}>{t('generateRulesWithAgent')}</Button>
              <Button disabled={busy || dirty} onClick={() => { void perform(async () => { if (alive.current) adopt(await actions.openCollection(id)) }) }}>{t('reloadRuleDraft')}</Button>
            </div>
            {dirty && <p className={css.notice}>{t('saveBeforeApprove')}</p>}
            <label className={css.confirmation}><input type="checkbox" disabled={busy || dirty || active} checked={confirmed} onChange={(event) => { setConfirmed(event.target.checked) }} />{t('confirmManagedRule')}</label>
            {(guide.ruleHistory?.length ?? 0) > 0 && <details><summary>{t('ruleHistory')}</summary><ul>{guide.ruleHistory?.map(item => <li key={item.revision}>{item.updatedAt} · {item.revision.slice(0, 8)}{item.approved ? ` · ${t('ruleApproved')}` : ''}</li>)}</ul></details>}
          </>}
        </section>
        <details><summary>{t('trustedRules')}</summary><p className={css.notice}>{t('trustedRulesHint')}</p>
          {guide.rules.filter(rule => rule.name !== '库级规程.md').map(rule => <section key={rule.name}>
            <label className={css.confirmation}><input type="checkbox" disabled={busy} checked={approved.includes(rule.name)} onChange={(event) => { setApproved(current => event.target.checked ? [...current, rule.name] : current.filter(name => name !== rule.name)) }} />{t('approveRule', { name: rule.name })}</label>
            <Tag tone={rule.status === 'approved' ? 'success' : 'warning'}>{t(rule.status === 'approved' ? 'ruleApproved' : rule.status === 'changed' ? 'ruleChanged' : 'ruleUnapproved')}</Tag>
            <details><summary>{t('previewRule')}</summary><pre className={css.rulePreview}>{rule.content}</pre></details>
          </section>)}
        </details>
        <details onToggle={(event) => { if (event.currentTarget.open && navigation === null) void loadIndex() }}><summary>{t('autoLibraryIndex')}</summary>
          <p className={css.muted}>{t('autoLibraryIndexHint')}</p>
          {navigation !== null && <div><MarkdownDelegateProvider openFile={(path) => {
            const match = /^documents\/((?:src-|doc-)[a-f0-9-]+)\.md$/u.exec(path)
            if (match?.[1] !== undefined) { close(); actions.select(match[1] as KnowledgeId) }
          }}><MarkdownText text={navigation.content} labels={{ code: { copyLabel: t('copyCode'), copiedLabel: t('copied') }, footnotes: t('links') }} /></MarkdownDelegateProvider>
          {navigation.nextOffset !== null && <Button disabled={busy} onClick={() => { if (navigation.nextOffset !== null) void loadIndex(navigation.nextOffset) }}>{t('loadMoreIndex')}</Button>}
          </div>}
        </details>
        {guide.indexes.length > 0 && <details><summary>{t('libraryEntry')}</summary>{guide.indexes.map(index => <div key={index.id}><strong>{index.title}</strong><ul>{index.sections.map(section => <li key={section.line}>{section.heading} · {t('sourceLine', { line: String(section.line) })}</li>)}</ul></div>)}</details>}
      </>}
      {busy && <p role="status">{t('busy')}</p>}
      {failure !== null && <p role="alert" className={css.error}>{t('error', { message: failure })}</p>}
    </div>
  </Modal>
}
