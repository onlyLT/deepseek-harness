/**
 * Per-run working directory: `<runsRoot>/<runId>/{inputs,output}`, with every
 * uploaded file decoded into `inputs/` under a sanitized, deduplicated leaf name.
 * @module @deepseek-ai/dsh-meridian-cards/run
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CardValues } from './assemble.ts'
import type { CardDef, RunFileInput } from './types.ts'

/** Directory name under the run directory that receives uploads. */
export const INPUTS_DIR = 'inputs'

/** Directory name under the run directory the model writes results into. */
export const OUTPUT_DIR = 'output'

/** One upload with its final leaf name. */
export interface PlannedInputFile {
  readonly file: RunFileInput
  /** Sanitized leaf name unique within `inputs/`. */
  readonly name: string
  /** Forward-slash path relative to the run directory: `inputs/<name>`. */
  readonly relativePath: string
}

/** What {@link prepareRunDirectory} created. */
export interface PreparedRunDirectory {
  /** Absolute run directory. */
  readonly cwd: string
  /** Relative `inputs/<name>` paths per field key, in upload order. */
  readonly inputPaths: ReadonlyMap<string, readonly string[]>
}

/** Options for {@link prepareRunDirectory}. */
export interface PrepareRunDirectoryOptions {
  /** Absolute directory that holds every run. */
  readonly runsRoot: string
  readonly runId: string
  readonly files: readonly RunFileInput[]
}

const FALLBACK_NAME = 'file'

/**
 * Reduce one display name to a safe leaf name: the last path segment with control characters removed.
 * @param name - the uploaded display name.
 * @returns the leaf name, or `file` when nothing usable remains.
 */
export function sanitizeFileName(name: string): string {
  // `split` always yields at least one element, so `pop` cannot return undefined here.
  const leaf = name.split(/[\\/]/u).pop() as string
  const cleaned = leaf.replace(/[\u0000-\u001f\u007f]/gu, '').trim()
  return cleaned.length === 0 || cleaned === '.' || cleaned === '..' ? FALLBACK_NAME : cleaned
}

/** `name(n).ext` for the n-th duplicate of `name.ext`. */
function numberedName(name: string, n: number): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)}(${n})${name.slice(dot)}` : `${name}(${n})`
}

/**
 * Assign every upload its final unique leaf name, in upload order.
 * @param files - the uploads.
 * @returns one plan entry per upload.
 */
export function planInputFiles(files: readonly RunFileInput[]): PlannedInputFile[] {
  const taken = new Set<string>()
  return files.map((file) => {
    const base = sanitizeFileName(file.name)
    let name = base
    for (let n = 1; taken.has(name); n += 1) name = numberedName(base, n)
    taken.add(name)
    return { file, name, relativePath: `${INPUTS_DIR}/${name}` }
  })
}

/**
 * Group planned relative paths by field key.
 * @param files - the uploads.
 * @returns `inputs/<name>` paths per field key, in upload order.
 */
export function inputPathsOf(files: readonly RunFileInput[]): Map<string, string[]> {
  const paths = new Map<string, string[]>()
  for (const { file, relativePath } of planInputFiles(files)) {
    const list = paths.get(file.fieldKey)
    if (list === undefined) paths.set(file.fieldKey, [relativePath])
    else list.push(relativePath)
  }
  return paths
}

/**
 * Create the run directory and write every upload.
 * @param options - root, run id, and uploads.
 * @returns the absolute run directory and the relative input paths per field key.
 */
export async function prepareRunDirectory(options: PrepareRunDirectoryOptions): Promise<PreparedRunDirectory> {
  const cwd = join(options.runsRoot, options.runId)
  await mkdir(join(cwd, INPUTS_DIR), { recursive: true })
  await mkdir(join(cwd, OUTPUT_DIR), { recursive: true })
  for (const { file, name } of planInputFiles(options.files)) {
    await writeFile(join(cwd, INPUTS_DIR, name), Buffer.from(file.data, 'base64'))
  }
  return { cwd, inputPaths: inputPathsOf(options.files) }
}

/**
 * Replace `file`/`files` field values with the uploaded relative paths.
 * @param card - the card whose fields decide which keys are file-typed.
 * @param values - submitted field values.
 * @param inputPaths - relative paths per field key from {@link prepareRunDirectory} or {@link inputPathsOf}.
 * @returns the values with each uploaded field replaced (`file` by one string, `files` by the
 * string array); fields without uploads keep their submitted value.
 * @throws {Error} when a `file` field received more than one upload.
 */
export function applyFileValues(
  card: CardDef,
  values: CardValues,
  inputPaths: ReadonlyMap<string, readonly string[]>,
): CardValues {
  const next: Record<string, string | readonly string[]> = { ...values }
  for (const field of card.fields) {
    const paths = inputPaths.get(field.key)
    if (paths === undefined) continue
    if (field.type === 'files') {
      next[field.key] = paths
    } else if (field.type === 'file') {
      if (paths.length > 1) throw new Error(`字段 ${field.label} 只接受一个文件`)
      next[field.key] = paths[0] as string
    }
  }
  return next
}
