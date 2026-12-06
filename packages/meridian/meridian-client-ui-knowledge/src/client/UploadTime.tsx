/** Upload admission times remain separate from source modification and organization times. */
import type { ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { KnowledgeDocument } from '@deepseek-ai/dsh-meridian-knowledge/types'

/**
 * Display a recorded upload time or its explicit absence without inferring it from updates.
 * @param props - document upload metadata and localized labels.
 * @returns a browser-local timestamp, imported-source label or unknown-time label.
 */
export function UploadTime({ document, t }: PropsLocale<'meridianKnowledge'> & {
  readonly document: Pick<KnowledgeDocument, 'uploadedAt' | 'readOnly' | 'kind'>
}): ReactNode {
  return <span>{t('uploadedTime')}：{document.uploadedAt === undefined
    ? t(document.readOnly ? 'importedWithoutUpload' : document.kind === 'wiki' ? 'generatedWithoutUpload' : 'uploadTimeUnknown')
    : <time data-upload-time dateTime={document.uploadedAt}>{new Date(document.uploadedAt).toLocaleString()}</time>}</span>
}
