/** Page-local upload, classification and agent-instruction dialogs. */
import { useState, type ReactNode } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  CollectionId, KnowledgeCatalog, KnowledgeClassification, KnowledgeCollectionCreate, KnowledgeDocument,
  KnowledgeId, KnowledgeTrash, KnowledgeUpload, KnowledgeWikiRun,
  KnowledgeBatchId, KnowledgeBatch, KnowledgeUploadResult,
} from '@deepseek-ai/dsh-meridian-knowledge/types'
import css from './KnowledgePage.module.css'
import { PurgeDialog } from './PurgeDialog.tsx'
import type { KnowledgePurgeTarget, KnowledgePurgePreview, KnowledgePurgeRequest } from '@deepseek-ai/dsh-meridian-knowledge/types'

type Localized = PropsLocale<'meridianKnowledge'> & { readonly failure: string | null }

/**
 * Confirm a document selection or require the collection name before moving it to the recycle bin.
 * @param props - names, affected document count, operation state and confirmed removal callback.
 * @returns reversible deletion confirmation dialog.
 */
export function DeleteDialog({ names, collection, count, busy, remove, close, failure, t }: Localized & {
  readonly names: readonly string[]
  readonly collection: boolean
  readonly count: number
  readonly busy: boolean
  readonly remove: () => Promise<void>
  readonly close: () => void
}): ReactNode {
  const [confirmation, setConfirmation] = useState('')
  const [checked, setChecked] = useState(false)
  const confirmed = checked && (!collection || confirmation === names[0])
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string} title={t(collection ? 'deleteCollection' : 'deleteDocument')} closeLabel={t('cancel')} onClose={() => { if (!busy) close() }}
    footer={<><Button disabled={busy} onClick={close}>{t('cancel')}</Button><Button disabled={busy || !confirmed} variant="primary" onClick={() => { void remove() }}>{t(busy ? 'busy' : 'moveToTrash')}</Button></>}>
    <div className={css.form}>
      <p>{t(collection ? 'deleteCollectionHint' : 'deleteDocumentsHint', { count: String(count) })}</p>
      <ul className={css.fileNames}>{names.map((name, index) => <li key={index}>{name}</li>)}</ul>
      <p className={css.notice}>{t('deleteRetainsOriginals')}</p>
      {collection && <label>{t('confirmCollectionName')}<Input aria-label={t('confirmCollectionName')} value={confirmation} disabled={busy} onChange={(event) => { setConfirmation(event.target.value) }} /></label>}
      <label className={css.confirmation}><input type="checkbox" checked={checked} disabled={busy} onChange={(event) => { setChecked(event.target.checked) }} />{t('confirmSharedDeletion')}</label>
      {failure !== null && <p role="alert" className={css.error}>{t('error', { message: failure })}</p>}
    </div>
  </Modal>
}

/**
 * Restore retained library entries, requiring a parent collection to be restored before its individual documents.
 * @param props - shared recycle-bin metadata and restoration callbacks.
 * @returns the recycle-bin dialog.
 */
export function TrashDialog({
  trash, loading, busy, restoreDocuments, restoreCollection, previewPurge, purgeTrash, close, failure, t,
}: Localized & {
  readonly trash: KnowledgeTrash | null
  readonly loading: boolean
  readonly busy: boolean
  readonly restoreDocuments: (ids: readonly KnowledgeId[]) => Promise<boolean>
  readonly restoreCollection: (id: CollectionId) => Promise<boolean>
  readonly previewPurge: (target: KnowledgePurgeTarget) => Promise<KnowledgePurgePreview>
  readonly purgeTrash: (request: KnowledgePurgeRequest) => Promise<boolean>
  readonly close: () => void
}): ReactNode {
  const [target, setTarget] = useState<KnowledgePurgeTarget | null>(null)
  if (target !== null) return <PurgeDialog target={target}
    label={target.kind === 'document' ? trash?.documents.find(document => document.id === target.id)?.title
      : trash?.collections.find(collection => collection.id === target.id)?.name}
    preview={previewPurge} purge={purgeTrash} busy={busy}
    failure={failure} t={t} close={() => { setTarget(null) }} />
  const pending = (kind: 'document' | 'collection', id: string): boolean => trash?.purging.some(item => item.kind === kind && item.id === id) ?? false
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string} title={t('trash')} closeLabel={t('cancel')} onClose={() => { if (!busy) close() }}>
    <div className={css.form}>
      <p className={css.notice}>{t('trashHint')}</p>
      {loading && <p role="status">{t('loading')}</p>}
      {trash !== null && trash.collections.length === 0 && trash.documents.length === 0 && <p>{t('trashEmpty')}</p>}
      {trash !== null && <>
        {trash.collections.length > 0 && <section><h3>{t('collections')}</h3>{trash.collections.map(collection => <div className={css.trashItem} key={collection.id}>
          <span>{collection.name}{pending('collection', collection.id) && <small> · {t('purgeIncomplete')}</small>}</span>
          <div className={css.actions}><Button size="sm" disabled={busy || pending('collection', collection.id)} aria-label={t('restoreNamed', { name: collection.name })} onClick={() => { void restoreCollection(collection.id) }}>{t('restore')}</Button>
            <Button size="sm" className={css.destructive} disabled={busy || loading} aria-label={t('purgeNamed', { name: collection.name })} onClick={() => { setTarget({ kind: 'collection', id: collection.id }) }}>{t('purge')}</Button></div>
        </div>)}</section>}
        {trash.documents.length > 0 && <section><h3>{t('list')}</h3>{trash.documents.map(document => <div className={css.trashItem} key={document.id}>
          <span><strong>{document.title}</strong><small className={css.muted}> · {document.name}</small>
            {pending('document', document.id) && <small> · {t('purgeIncomplete')}</small>}{trash.collections.some(collection => collection.id === document.collectionId) && <small> · {t('restoreParentFirst')}</small>}</span>
          <div className={css.actions}><Button size="sm" disabled={busy || pending('document', document.id) || trash.collections.some(collection => collection.id === document.collectionId)} aria-label={t('restoreNamed', { name: document.name })} onClick={() => { void restoreDocuments([document.id]) }}>{t('restore')}</Button>
            <Button size="sm" className={css.destructive} disabled={busy || loading || trash.purging.some(item => item.kind === 'collection' && item.id === document.collectionId)} aria-label={t('purgeNamed', { name: document.name })} onClick={() => { setTarget({ kind: 'document', id: document.id }) }}>{t('purge')}</Button></div>
        </div>)}</section>}
      </>}
      {failure !== null && <p role="alert" className={css.error}>{t('error', { message: failure })}</p>}
    </div>
  </Modal>
}

/**
 * Create a named collection shared by authenticated users, retaining input when persistence fails.
 * @param props - existing names, create callback, operation state and localized copy.
 * @returns collection creation dialog.
 */
export function CollectionDialog({ catalog, busy, create, close, created, failure, t }: Localized & {
  readonly catalog: KnowledgeCatalog
  readonly busy: boolean
  readonly create: (request: KnowledgeCollectionCreate) => Promise<CollectionId | null>
  readonly close: () => void
  readonly created: (id: CollectionId) => void
}): ReactNode {
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState('')
  const trimmed = name.trim()
  const duplicate = catalog.collections.some(collection => collection.name.trim().normalize('NFKC').toLowerCase() === trimmed.normalize('NFKC').toLowerCase())
  const invalid = /[\u0000-\u001f\u007f]/u.test(trimmed) || trimmed.length > 100
  async function submit(): Promise<void> {
    if (busy || trimmed === '' || duplicate || invalid) return
    const id = await create({ name: trimmed, purpose })
    if (id !== null) created(id)
  }
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string} title={t('createCollection')} closeLabel={t('cancel')} onClose={() => { if (!busy) close() }}
    footer={<><Button disabled={busy} onClick={close}>{t('cancel')}</Button><Button type="submit" form="knowledge-create-collection" variant="primary" disabled={busy || trimmed === '' || duplicate || invalid}>{t(busy ? 'busy' : 'createCollectionSubmit')}</Button></>}>
    <form id="knowledge-create-collection" className={css.form} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <p className={css.muted}>{t('createCollectionHint')}</p>
      <label>{t('collectionName')}<Input autoFocus aria-label={t('collectionName')} value={name} maxLength={100} disabled={busy} placeholder={t('collectionNamePlaceholder')} onChange={(event) => { setName(event.target.value) }} /></label>
      <label>{t('collectionPurpose')}<textarea aria-label={t('collectionPurpose')} className={css.textarea} value={purpose} maxLength={4000} disabled={busy} onChange={(event) => { setPurpose(event.target.value) }} rows={3} /></label>
      {duplicate && <p className={css.error} role="alert">{t('collectionNameDuplicate')}</p>}
      {invalid && <p className={css.error} role="alert">{t('collectionNameInvalid')}</p>}
      {failure !== null && <p className={css.error} role="alert">{t('error', { message: failure })}</p>}
    </form>
  </Modal>
}

function readBase64(file: File, failure: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const value = reader.result as string
      const comma = value.indexOf(',')
      resolve(comma === -1 ? '' : value.slice(comma + 1))
    }
    reader.onerror = () => { reject(new Error(failure)) }
    reader.readAsDataURL(file)
  })
}

/**
 * Upload files sequentially and report queue failures separately from original admission.
 * @param props - collection catalog, upload callbacks and navigation to the uploaded collection's tasks.
 * @returns upload dialog.
 */
export function UploadDialog({ catalog, initialCollection, upload, createBatch, finishBatch, openOrganization,
  close, failure, t }: Localized & {
    readonly catalog: KnowledgeCatalog
    readonly initialCollection: CollectionId | undefined
    readonly upload: (request: KnowledgeUpload) => Promise<KnowledgeUploadResult | null>
    readonly createBatch: (request: { collectionId: CollectionId; totalFiles: number; parallel: boolean }) => Promise<KnowledgeBatch>
    readonly finishBatch: (id: KnowledgeBatchId) => Promise<void>
    readonly openOrganization: (id: CollectionId) => void
    readonly close: () => void
  }): ReactNode {
  const [collection, setCollection] = useState<CollectionId | ''>(initialCollection ?? catalog.collections[0]?.id ?? '')
  const [files, setFiles] = useState<readonly { file: File; slot: string }[]>([])
  const [uploadFailures, setUploadFailures] = useState<readonly string[]>([])
  const [parseIssues, setParseIssues] = useState<readonly { name: string; message: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [parallel, setParallel] = useState(true)
  const [batchId, setBatchId] = useState<KnowledgeBatchId | null>(null)
  const [duplicates, setDuplicates] = useState<readonly { name: string; result: KnowledgeUploadResult }[]>([])
  const [organizationFailures, setOrganizationFailures] = useState<readonly { name: string; message: string }[]>([])

  async function closeUpload(showOrganization = false): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      if (batchId !== null) await finishBatch(batchId)
      if (showOrganization && collection !== '') openOrganization(collection)
      close()
    }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  async function submit(): Promise<void> {
    if (busy) return
    if (files.length === 0 || collection === '') { setError(t('uploadEmpty')); return }
    const eligible = files.filter(item => item.file.size <= catalog.uploadBytes)
    const oversized = files.filter(item => item.file.size > catalog.uploadBytes)
    setError(null)
    setUploadFailures(oversized.map(({ file }) => t('uploadTooLarge', { name: file.name })))
    if (eligible.length === 0) return
    setBusy(true)
    const completed = new Set<string>()
    let hasFeedback = duplicates.length > 0 || organizationFailures.length > 0 || parseIssues.length > 0 || oversized.length > 0
    try {
      let batch = batchId
      if (batch === null && eligible.length > 1) {
        batch = (await createBatch({ collectionId: collection, totalFiles: eligible.length, parallel })).id
        setBatchId(batch)
      }
      for (const [index, { file, slot }] of eligible.entries()) {
        setProgress(t('uploadProgress', { name: file.name, done: String(index + 1), total: String(eligible.length) }))
        let result: KnowledgeUploadResult | null
        try {
          const data = await readBase64(file, t('uploadReadError', { name: file.name }))
          result = await upload({ collectionId: collection, name: file.name, data,
            ...(batch === null ? {} : { batchId: batch, batchItemId: slot }) })
          if (result === null) {
            setUploadFailures(current => [...current, t('uploadRetryFile', { name: file.name })])
            continue
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          setUploadFailures(current => [...current, t('uploadFileError', { name: file.name, message })])
          continue
        }
        completed.add(slot)
        if (result.error !== undefined || result.status === 'failed' || result.status === 'unsupported') {
          hasFeedback = true
          const message = result.error ?? t(result.status)
          setParseIssues(current => [...current, { name: file.name, message }])
        }
        if (result.disposition === 'duplicate') {
          hasFeedback = true
          setDuplicates(current => [...current, { name: file.name, result }])
        }
        if (result.organizationError !== undefined) {
          hasFeedback = true
          const message = result.organizationError
          setOrganizationFailures(current => [...current, { name: file.name, message }])
        }
      }
      if (completed.size !== eligible.length) return
      if (batch !== null) {
        await finishBatch(batch)
        setBatchId(null)
        openOrganization(collection)
      }
      if (!hasFeedback) close()
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally {
      setFiles(eligible.filter(item => !completed.has(item.slot)))
      setProgress(null)
      setBusy(false)
    }
  }

  const submitKey = catalog.autoOrganizeUploads ? 'uploadOrganize' : 'uploadSubmit'
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string} title={t('uploadTitle')} closeLabel={t('cancel')} onClose={() => { void closeUpload() }}
    footer={<><Button disabled={busy} onClick={() => { void closeUpload() }}>{t('cancel')}</Button><Button variant="primary" disabled={busy || collection === '' || files.length === 0} onClick={() => { void submit() }}>{t(busy ? 'busy' : submitKey)}</Button></>}>
    <div className={css.form}>
      <p className={css.muted}>{t(catalog.autoOrganizeUploads ? 'autoUploadHint' : 'uploadHint')}</p>
      <p className={css.muted}>{t('duplicateUploadHint')}</p>
      <p className={css.muted}>{t('uploadLimit', { size: String(Math.floor(catalog.uploadBytes / (1024 * 1024))) })}</p>
      <label>{t('uploadCollection')}<select aria-label={t('uploadCollection')} className={css.select} value={collection} disabled={busy || batchId !== null} onChange={(event) => { setCollection(catalog.collections.find(item => item.id === event.target.value)?.id ?? '') }}>
        {catalog.collections.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>{t('chooseFiles')}<input aria-label={t('chooseFiles')} type="file" multiple disabled={busy || batchId !== null} onChange={(event) => { setFiles(Array.from(event.target.files ?? [], (file, index) => ({ file, slot: String(index + 1) })))
        setUploadFailures([]); setError(null) }} /></label>
      {files.length > 1 && <label className={css.confirmation}><input type="checkbox" checked={parallel} disabled={busy || batchId !== null} onChange={(event) => { setParallel(event.target.checked) }} />{t('parallelOrganization')}</label>}
      {files.length > 1 && <p className={css.muted}>{t('parallelOrganizationHint')}</p>}
      <ul className={css.fileNames}>{files.map(({ file, slot }) => <li key={slot}>{file.name}</li>)}</ul>
      {uploadFailures.length > 0 && <ul className={css.error} role="alert">
        {uploadFailures.map((message, index) => <li key={index}>{message}</li>)}
      </ul>}
      {parseIssues.length > 0 && <ul className={css.notice} role="status">
        {parseIssues.map((item, index) => <li key={index}>{t('uploadParseIssue', item)}</li>)}
      </ul>}
      {duplicates.map((item, index) => <p className={css.notice} key={index}>{t('duplicateUploadSkipped', { name: item.name, collection: catalog.collections.find(entry => entry.id === item.result.collectionId)?.name ?? '', title: item.result.title })}</p>)}
      {organizationFailures.length > 0 && <div className={css.notice}>
        <div role="status">
          <ul className={css.fileNames}>{organizationFailures.map((item, index) => <li key={index}>{t('uploadQueueError', item)}</li>)}</ul>
        </div>
        <Button disabled={busy || files.length > 0} onClick={() => { void closeUpload(true) }}>{t('uploadQueueRetry')}</Button>
      </div>}
      {progress !== null && <p role="status">{progress}</p>}
      {error !== null && <p className={css.error} role="alert">{error}</p>}
      {failure !== null && <p className={css.error} role="alert">{t('error', { message: failure })}</p>}
    </div>
  </Modal>
}

/**
 * Edit shared metadata without modifying an imported source file.
 * @param props - selected document, commit callback and localized copy.
 * @returns classification dialog.
 */
export function ClassificationDialog({ document, save, busy, close, failure, t }: Localized & {
  readonly document: KnowledgeDocument
  readonly busy: boolean
  readonly save: (request: KnowledgeClassification) => Promise<boolean>
  readonly close: () => void
}): ReactNode {
  const [category, setCategory] = useState(document.category)
  const [tags, setTags] = useState(document.tags.join(', '))
  async function submit(): Promise<void> {
    const parsedTags = [...new Set(tags.split(/[,，]/u).map(tag => tag.trim()).filter(Boolean))]
    if (await save({ id: document.id, category: category.trim(), tags: parsedTags })) close()
  }
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string} title={t('classify')} closeLabel={t('cancel')} onClose={() => { if (!busy) close() }}
    footer={<><Button disabled={busy} onClick={close}>{t('cancel')}</Button><Button disabled={busy} variant="primary" onClick={() => { void submit() }}>{t(busy ? 'busy' : 'saveClassification')}</Button></>}>
    <div className={css.form}>
      <label>{t('category')}<Input aria-label={t('category')} value={category} disabled={busy} onChange={(event) => { setCategory(event.target.value) }} /></label>
      <label>{t('tags')}<Input aria-label={t('tags')} value={tags} placeholder={t('tagsHint')} disabled={busy} onChange={(event) => { setTags(event.target.value) }} /></label>
      {failure !== null && <p className={css.error} role="alert">{t('error', { message: failure })}</p>}
    </div>
  </Modal>
}

/**
 * Collect optional instructions before opening an ordinary logged agent chat.
 * @param props - selected source identities and the Host run callback.
 * @returns Wiki construction dialog.
 */
export function WikiDialog({ ids, busy, run, close, failure, t }: Localized & {
  readonly ids: readonly KnowledgeId[]
  readonly busy: boolean
  readonly run: (request: KnowledgeWikiRun) => Promise<boolean>
  readonly close: () => void
}): ReactNode {
  const [instruction, setInstruction] = useState('')
  async function submit(): Promise<void> {
    if (await run({ documentIds: ids, ...(instruction.trim() === '' ? {} : { instruction: instruction.trim() }) })) close()
  }
  return <Modal open className={css.modal as string} contentClassName={css.dialogContent as string} title={t('buildWiki')} closeLabel={t('cancel')} description={t('wikiHint')} onClose={() => { if (!busy) close() }}
    footer={<><Button disabled={busy} onClick={close}>{t('cancel')}</Button><Button disabled={busy} variant="primary" onClick={() => { void submit() }}>{t(busy ? 'busy' : 'startWiki')}</Button></>}>
    <div className={css.form}>
      <p>{t('selectedCount', { count: String(ids.length) })}</p>
      <label>{t('wikiInstruction')}<textarea aria-label={t('wikiInstruction')} className={css.textarea} rows={4} value={instruction} placeholder={t('wikiInstructionPlaceholder')} disabled={busy} onChange={(event) => { setInstruction(event.target.value) }} /></label>
      {failure !== null && <p className={css.error} role="alert">{t('error', { message: failure })}</p>}
    </div>
  </Modal>
}
