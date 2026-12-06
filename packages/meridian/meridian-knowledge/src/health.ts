/** Knowledge diagnostics and recovery for unclaimed files in managed storage. */
import { createHash, randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { lstat, mkdir, readdir, realpath, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { confinedKnowledgeFile } from './store.ts'
import type { KnowledgeIndex } from './library-index.ts'
import type { KnowledgeLinkEdit } from './markdown.ts'
import type { CollectionId, KnowledgeCollectionDefinition, KnowledgeDocument, KnowledgeHealthFinding, KnowledgeHealthFindingId,
  KnowledgeHealthMode, KnowledgeHealthReport, KnowledgeHealthRevision, KnowledgeHealthScope, KnowledgeId } from './types.ts'

interface FileVersion { readonly path: string; readonly version: string }
type Repair = { kind: 'unlink'; edit: KnowledgeLinkEdit; document: KnowledgeDocument; version: string }
  | { kind: 'quarantine'; file: FileVersion }
type Finding = Omit<KnowledgeHealthFinding, 'id' | 'repairable'>
interface HealthEntry { readonly finding: KnowledgeHealthFinding; readonly repair?: Repair }

interface Scan {
  readonly scope: KnowledgeHealthScope
  readonly root: string
  readonly collections: readonly KnowledgeCollectionDefinition[]
  readonly live: KnowledgeIndex
  readonly unavailable: readonly KnowledgeDocument[]
  readonly overlays: readonly KnowledgeDocument[]
  readonly protectedIds: ReadonlySet<KnowledgeId>
  readonly protectedPaths: ReadonlySet<string>
  readonly hasVisualWiki: (document: KnowledgeDocument) => boolean
  readonly signal: AbortSignal
}

/** Complete diagnostics and private repair data retained only for the current operation. */
export interface KnowledgeHealthPlan {
  readonly collectionId?: CollectionId
  readonly revision: KnowledgeHealthRevision
  readonly collections: number
  readonly documents: number
  readonly entries: readonly HealthEntry[]
}

function hash(value: string): string { return createHash('sha256').update(value).digest('hex') }

/**
 * Recognize a disappeared filesystem entry without masking an access or confinement failure.
 * @param error - rejected filesystem call.
 * @returns whether the path was absent.
 */
export function missingKnowledgeFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function fileVersion(root: string, path: string): Promise<FileVersion> {
  const file = await confinedKnowledgeFile(root, join(root, path))
  const info = await lstat(file.path, { bigint: true })
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Knowledge maintenance requires a regular managed file.')
  return { path, version: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':') }
}

async function entries(root: string, path: string): Promise<Dirent[]> {
  const location = join(root, path)
  const info = await lstat(location)
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(location) !== location) throw new Error('Knowledge maintenance directory changed.')
  return readdir(location, { withFileTypes: true })
}

async function hasRecord(root: string, id: string): Promise<boolean> {
  try { await lstat(join(root, 'records', `${id}.json`)); return true }
  catch (error) { if (missingKnowledgeFile(error)) return false; throw error }
}

/**
 * Check current references, document availability, and managed storage with no disk writes.
 * @param scan - validated scope and current disk-backed records for every live collection.
 * @returns diagnostics and exact versioned actions for safely repairable findings.
 */
export async function scanKnowledgeHealth(scan: Scan): Promise<KnowledgeHealthPlan> {
  const { scope, root, live, signal } = scan
  const inScope = (collectionId: KnowledgeDocument['collectionId']): boolean => scope.collectionId === undefined || scope.collectionId === collectionId
  const findings: HealthEntry[] = []
  const identities = new Map<string, number>()
  const add = (finding: Finding, repair?: Repair): void => {
    const key = JSON.stringify(finding)
    const ordinal = (identities.get(key) ?? 0) + 1
    identities.set(key, ordinal)
    findings.push({ finding: { ...finding, id: hash(`${key}:${ordinal}`) as KnowledgeHealthFindingId, repairable: repair !== undefined },
      ...(repair === undefined ? {} : { repair }) })
  }
  const describe = (document: KnowledgeDocument): Pick<Finding, 'collectionId' | 'documentId' | 'title' | 'path'> => ({
    collectionId: document.collectionId, documentId: document.id, title: document.title.slice(0, 400),
    path: document.relativePath.slice(0, 400),
  })
  const issues = live.referenceDiagnostics()
  let documents = 0
  for (const record of live.records()) {
    signal.throwIfAborted()
    const { document } = record
    if (!inScope(document.collectionId)) continue
    documents += 1
    const metadata = describe(document)
    const recognized = document.status === 'unsupported' && scan.hasVisualWiki(document)
    if (!recognized && (document.status !== 'ready' || document.error !== undefined)) {
      add({ ...metadata, kind: 'unreadable_document', status: document.status,
        ...(document.error === undefined ? {} : { target: document.error.slice(0, 400) }) })
    }
    for (const sourceId of record.sourceIds) {
      if (live.get(sourceId) === undefined) add({ ...metadata, kind: 'missing_citation', target: sourceId.slice(0, 400) })
    }
    let version: string | undefined
    for (const issue of issues.get(document.id) ?? []) {
      let repair: Repair | undefined
      if (issue.reason === 'missing' && issue.edit !== undefined && document.kind === 'wiki' && !document.readOnly) {
        version ??= hash(record.content)
        repair = { kind: 'unlink', edit: issue.edit, document, version }
      }
      add({ ...metadata, kind: 'broken_link', target: issue.target.slice(0, 400), reason: issue.reason,
        ...(issue.line === undefined ? {} : { line: issue.line }) }, repair)
    }
  }
  for (const document of scan.unavailable) {
    if (!inScope(document.collectionId)) continue
    documents += 1
    add({ ...describe(document), kind: 'missing_file' })
  }
  for (const document of scan.overlays) {
    if (!inScope(document.collectionId) || live.get(document.id) !== undefined) continue
    const file = await fileVersion(root, `records/${document.id}.json`)
    add({ ...describe(document), path: file.path, target: document.relativePath.slice(0, 400), kind: 'orphan_file' }, { kind: 'quarantine', file })
  }
  if (scope.collectionId === undefined) {
    for (const directory of await entries(root, 'files')) {
      signal.throwIfAborted()
      if (!directory.isDirectory() || !/^doc-[a-f0-9-]{36}$/u.test(directory.name)
        || scan.protectedIds.has(directory.name as KnowledgeId) || await hasRecord(root, directory.name)) continue
      const relative = `files/${directory.name}`
      for (const revision of await entries(root, relative)) {
        if (!revision.isDirectory() || !/^[a-f0-9-]{36}$/u.test(revision.name)) continue
        for (const entry of await entries(root, `${relative}/${revision.name}`)) {
          if (!entry.isFile()) continue
          const path = `${relative}/${revision.name}/${entry.name}`
          if (scan.protectedPaths.has(path)) continue
          const file = await fileVersion(root, path)
          add({ kind: 'orphan_file', path }, { kind: 'quarantine', file })
        }
      }
    }
  }
  findings.sort((a, b) => (a.finding.collectionId ?? '').localeCompare(b.finding.collectionId ?? '', 'en')
    || a.finding.path.localeCompare(b.finding.path, 'en') || (a.finding.line ?? 0) - (b.finding.line ?? 0)
    || a.finding.id.localeCompare(b.finding.id, 'en'))
  const digest = createHash('sha256').update(JSON.stringify([scope.collectionId, scan.collections.length, documents]))
  for (const entry of findings) digest.update(JSON.stringify(entry))
  return { ...(scope.collectionId === undefined ? {} : { collectionId: scope.collectionId }),
    collections: scan.collections.length, documents, revision: digest.digest('hex') as KnowledgeHealthRevision, entries: findings }
}

/**
 * Page filtered findings with counts and a version pinned to the complete scan.
 * @param plan - current report and internal actions.
 * @param offset - validated zero-based offset within the filtered findings.
 * @param limit - maximum findings per page.
 * @param maxBytes - byte limit for the complete serialized report.
 * @param mode - filter applied before paging.
 * @returns a report with an explicit continuation when findings remain.
 */
export function knowledgeHealthPage(
  plan: KnowledgeHealthPlan, offset: number, limit: number, maxBytes: number, mode: KnowledgeHealthMode = 'all',
): KnowledgeHealthReport {
  const { entries: findings, ...summary } = plan
  const repairableFindings = findings.reduce((count, entry) => count + Number(entry.finding.repairable), 0)
  const filtered = mode === 'all' ? findings : findings.filter(entry => entry.finding.repairable === (mode === 'repairable'))
  const page = filtered.slice(offset, offset + limit).map(entry => entry.finding)
  const result = (): KnowledgeHealthReport => ({ ...summary, totalFindings: findings.length, repairableFindings,
    filteredFindings: filtered.length, findings: page, nextOffset: offset + page.length < filtered.length ? offset + page.length : null })
  while (page.length > 1 && Buffer.byteLength(JSON.stringify(result())) > maxBytes) page.pop()
  if (Buffer.byteLength(JSON.stringify(result())) > maxBytes) throw new Error('One knowledge health finding exceeds maxResponseBytes.')
  return result()
}

/**
 * Move an unclaimed file to recoverable storage using its original path inside a unique repair directory.
 * @param root - canonical private data root.
 * @param file - exact version from the acknowledged and revalidated report.
 * @param quarantine - unique directory name shared by files moved in one repair.
 */
export async function quarantineKnowledgeFile(root: string, file: FileVersion, quarantine: string): Promise<void> {
  const parts = file.path.split('/')
  if (parts[0] === 'files' && await hasRecord(root, parts[1] ?? '')) throw new Error('Knowledge file gained an owner during repair; rescan the library.')
  const name = parts.pop()
  if (name === undefined) throw new Error('Knowledge quarantine requires a file.')
  let directory = root
  for (const part of ['health-quarantine', quarantine, ...parts]) {
    directory = join(directory, part)
    try { await mkdir(directory, { mode: 0o700 }) }
    catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error }
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) {
      throw new Error('Knowledge quarantine cannot contain symbolic links or junctions.')
    }
  }
  if ((await fileVersion(root, file.path)).version !== file.version) throw new Error('Knowledge file changed during repair; rescan and review the findings.')
  await rename(join(root, file.path), join(directory, name))
}

/**
 * Validate selected findings before starting any repair and group exact link edits by document.
 * @param plan - newly scanned version of the selected scope.
 * @param revision - version shown to the user before confirmation.
 * @param ids - repairable finding identities explicitly selected by the user.
 * @returns grouped link edits and an isolated move plan.
 */
export function selectHealthRepairs(
  plan: KnowledgeHealthPlan, revision: KnowledgeHealthRevision, ids: readonly KnowledgeHealthFindingId[],
): {
  readonly edits: ReadonlyMap<KnowledgeId, readonly KnowledgeLinkEdit[]>
  readonly files: readonly FileVersion[]
  readonly quarantine: string
} {
  if (revision !== plan.revision) throw new Error('Knowledge health findings changed; rescan and review them before repair.')
  const approved = new Set(ids)
  if (approved.size === 0 || approved.size !== ids.length) throw new Error('Select one or more distinct repairable knowledge findings.')
  const edits = new Map<KnowledgeId, KnowledgeLinkEdit[]>()
  const files: FileVersion[] = []
  for (const { finding, repair } of plan.entries) {
    if (!approved.delete(finding.id)) continue
    if (repair === undefined) throw new Error('Selected knowledge finding cannot be repaired automatically.')
    if (repair.kind === 'quarantine') files.push(repair.file)
    else {
      const pending = edits.get(repair.document.id) ?? []
      pending.push(repair.edit)
      edits.set(repair.document.id, pending)
    }
  }
  if (approved.size > 0) throw new Error('Selected knowledge finding is outside the current report.')
  return { edits, files, quarantine: randomUUID() }
}
