/** Pure helpers behind the card form: required-field checks, upload encoding, and failure text. */

import type { CardDef, CardField } from '@deepseek-ai/dsh-meridian-cards/client'
import type { FileDraft, FormFiles, FormValues } from './cards-store.ts'

/**
 * Whether a field takes uploads rather than typed text.
 * @param field - the card field.
 * @returns true for `file` and `files` fields.
 */
export function isFileField(field: CardField): boolean {
  return field.type === 'file' || field.type === 'files'
}

/**
 * The required fields the draft leaves empty, in card order.
 * @param card - the open card.
 * @param values - typed field values.
 * @param files - uploaded files per field.
 * @returns the fields still needed before a run can start.
 */
export function missingRequired(card: CardDef, values: FormValues, files: FormFiles): CardField[] {
  return card.fields.filter((field) => {
    if (!field.required) return false
    if (isFileField(field)) return (files[field.key] ?? []).length === 0
    const value = values[field.key]
    return value === undefined || (Array.isArray(value) ? value.length === 0 : value.trim() === '')
  })
}

/** Read one file as canonical base64 through a data URL. */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = reader.result as string
      // `data:<type>;base64,<payload>`; an empty file yields `data:` with no comma.
      const comma = url.indexOf(',')
      resolve(comma === -1 ? '' : url.slice(comma + 1))
    }
    reader.onerror = () => { reject(reader.error ?? new Error(`could not read ${file.name}`)) }
    reader.readAsDataURL(file)
  })
}

/**
 * Encode chosen files as upload drafts.
 * @param files - the input's file list.
 * @returns name and base64 data per file, in list order.
 */
export async function readFileDrafts(files: Iterable<File>): Promise<FileDraft[]> {
  const drafts: FileDraft[] = []
  for (const file of files) drafts.push({ name: file.name, data: await readAsBase64(file) })
  return drafts
}

/**
 * One failure line for a Remote refusal or transport failure.
 * @param error - the Remote's error carrier.
 * @returns the message with its code.
 */
export function failureText(error: { readonly code: string; readonly message: string }): string {
  return `${error.message} (${error.code})`
}
