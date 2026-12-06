/** Previewed local-file deletion with durable retry state and retained exclusion identities. */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile, readdir, realpath, unlink } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { confinedKnowledgeFile, isWithinKnowledgeRoot } from './store.ts'
import type { KnowledgeRoot } from './library-index.ts'
import type { CollectionId, KnowledgeDocument, KnowledgePurgePreview, KnowledgePurgeTarget, KnowledgePurgeToken } from './types.ts'

const targetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document'), id: z.string().regex(/^(?:src-[a-f0-9]{64}|doc-[a-f0-9-]{36})$/u) }),
  z.object({ kind: z.literal('collection'), id: z.string().min(1) }),
])
const fileSchema = z.object({ root: z.string(), path: z.string(), version: z.string(), bytes: z.number().nonnegative() })
const documentIdSchema = z.string().regex(/^(?:src-[a-f0-9]{64}|doc-[a-f0-9-]{36})$/u)
const pendingSchema = z.object({ target: targetSchema, name: z.string(), ids: z.array(documentIdSchema), files: z.array(fileSchema) })
const ledgerSchema = z.object({ version: z.literal(1), documents: z.array(documentIdSchema),
  collections: z.array(z.string().min(1)), pending: z.array(pendingSchema) })
type File = z.infer<typeof fileSchema>
type Pending = z.infer<typeof pendingSchema>
type Ledger = z.infer<typeof ledgerSchema>

function key(target: { kind: string; id: string }): string { return `${target.kind}:${target.id}` }
function missing(error: unknown): boolean { return error instanceof Error && 'code' in error && error.code === 'ENOENT' }
function digest(value: string): string { return createHash('sha256').update(value).digest('hex') }

/** Files are unlinked individually; directory recursion is used only to enumerate owned revisions. */
export class KnowledgePurge {
  private ledger: Ledger = { version: 1, documents: [], collections: [], pending: [] }
  private readonly previews = new Map<string, { token: KnowledgePurgeToken; plan: Pending; digest: string }>()

  /**
   * @param root - canonical private knowledge storage.
   * @param roots - configured source owners, used to reject cross-library file deletion.
   */
  constructor(private readonly root: string, private readonly roots: readonly KnowledgeRoot[]) {}

  /** Read durable completed exclusions and incomplete deletions before exposing restoration. */
  async initialize(): Promise<void> {
    let text: string
    try { text = await readFile((await confinedKnowledgeFile(this.root, join(this.root, 'purges.json'))).path, 'utf8') }
    catch (error) { if (missing(error)) return; throw error }
    const input: unknown = JSON.parse(text)
    this.ledger = ledgerSchema.parse(input)
  }

  /**
   * Identify an entry whose bytes have already been permanently removed.
   * @param target - recycle-bin identity.
   * @returns whether restoration and recycle-bin display must be suppressed.
   */
  completed(target: KnowledgePurgeTarget): boolean {
    return (target.kind === 'document' ? this.ledger.documents : this.ledger.collections).includes(target.id)
  }

  /**
   * List incomplete deletions that require explicit confirmation before retry.
   * @returns identities whose restoration is blocked because some files may already be gone.
   */
  pending(): readonly KnowledgePurgeTarget[] { return this.ledger.pending.map(item => item.target as KnowledgePurgeTarget) }

  /**
   * Prepare a current preview; a newer preview for the same entry invalidates its preceding token.
   * @param target - validated removed document or collection.
   * @param name - filename or collection name required for confirmation.
   * @param documents - all selected original and Wiki identities, including independently removed children.
   * @returns exact files, document count and a server-minted confirmation token.
   */
  async preview(target: KnowledgePurgeTarget, name: string, documents: readonly KnowledgeDocument[]): Promise<KnowledgePurgePreview> {
    const old = this.ledger.pending.find(item => key(item.target) === key(target))
    const plan = old === undefined ? await this.collect(target, name, documents) : { ...old, files: [] as File[] }
    if (old !== undefined) {
      for (const previous of old.files) {
        await this.assertOwnedFile(old, previous)
        const file = await this.file(previous.root, previous.path, documents[0]?.collectionId
          ?? (target.kind === 'collection' ? target.id : undefined))
        if (file !== undefined) plan.files.push(file)
      }
    }
    const token = randomUUID() as KnowledgePurgeToken
    this.previews.set(key(target), { token, plan, digest: digest(JSON.stringify(plan)) })
    return { token, target, name: plan.name, documents: plan.ids.length, files: plan.files.map(({ path, bytes }) => ({ path, bytes })) }
  }

  /**
   * Validate confirmation and every file version before persisting irreversible deletion intent.
   * @param token - latest server preview token.
   * @param confirmation - exact previewed filename or collection name.
   * @param acknowledged - explicit acknowledgement that local deletion cannot be restored.
   * @param current - freshly resolved selection, rejecting changes since preview.
   * @returns admitted file plan, durably protected from restoration.
   */
  async begin(token: KnowledgePurgeToken, confirmation: string, acknowledged: boolean,
    current: (target: KnowledgePurgeTarget) => Promise<KnowledgePurgePreview>): Promise<Pending> {
    const previous = [...this.previews.values()].find(item => item.token === token)
    if (previous === undefined) throw new Error('Permanent-deletion preview expired; open a new preview.')
    if (!acknowledged || confirmation !== previous.plan.name) throw new Error('Confirm the exact name and irreversible local-file deletion.')
    await current(previous.plan.target as KnowledgePurgeTarget)
    if (this.previews.get(key(previous.plan.target))?.digest !== previous.digest) throw new Error('Deletion targets changed; inspect and confirm the new preview.')
    const pending = [...this.ledger.pending.filter(item => key(item.target) !== key(previous.plan.target)), previous.plan]
    await this.save({ ...this.ledger, pending })
    this.previews.delete(key(previous.plan.target))
    return previous.plan
  }

  /**
   * Unlink only the admitted regular files, rechecking versions and confinement before each unlink.
   * @param plan - durably admitted deletion plan.
   * @returns completion after all bytes are removed and the recycle-bin entry becomes non-restorable.
   */
  async execute(plan: Pending): Promise<void> {
    for (const file of plan.files) {
      await this.assertOwnedFile(plan, file)
      const current = await this.file(file.root, file.path)
      if (current === undefined) continue
      if (current.version !== file.version) throw new Error(`Knowledge file changed during permanent deletion: ${file.path}`)
      await unlink(current.path)
    }
    await this.save({ ...this.ledger,
      documents: [...new Set([...this.ledger.documents, ...plan.ids])],
      collections: plan.target.kind === 'collection' ? [...new Set([...this.ledger.collections, plan.target.id])] : this.ledger.collections,
      pending: this.ledger.pending.filter(item => key(item.target) !== key(plan.target)
        && !(item.target.kind === 'document' && plan.ids.includes(item.target.id))),
    })
  }

  private async save(ledger: Ledger): Promise<void> {
    await writeFileAtomic(join(this.root, 'purges.json'), `${JSON.stringify(ledger)}\n`, { mode: 0o600 })
    this.ledger = ledger
  }

  private async file(root: string, path: string, collectionId?: CollectionId): Promise<File | undefined> {
    const canonical = await realpath(root)
    if (canonical !== this.root) {
      let known = false
      for (const source of this.roots) {
        if ((await lstat(source.path)).isSymbolicLink()) throw new Error('Permanent deletion cannot use a linked source directory.')
        if (await realpath(source.path) === canonical) known = true
      }
      if (!known) throw new Error('Unknown permanent-deletion file owner.')
    }
    if (!isWithinKnowledgeRoot(canonical, resolve(path)) || resolve(path) === canonical) throw new Error('Permanent deletion must select a file inside its owner.')
    if (canonical !== this.root && collectionId !== undefined) {
      for (const other of this.roots) {
        if (other.id !== collectionId && !this.completed({ kind: 'collection', id: other.id })
          && isWithinKnowledgeRoot(await realpath(other.path), resolve(path))) throw new Error('This local file is shared by another configured library; remove the overlap before permanent deletion.')
      }
    }
    let file: { path: string; bytes: number }
    try { file = await confinedKnowledgeFile(canonical, path) }
    catch (error) { if (missing(error)) return undefined; throw error }
    const info = await lstat(file.path, { bigint: true })
    return { root: canonical, ...file, version: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':') }
  }

  private async assertOwnedFile(plan: Pending, file: File): Promise<void> {
    if (file.root !== this.root) {
      const path = relative(file.root, file.path).split(sep).join('/')
      for (const root of this.roots) {
        if (await realpath(root.path) === file.root && plan.ids.includes(`src-${digest(JSON.stringify([root.id, path]))}`)) return
      }
      throw new Error('Permanent-deletion source does not belong to the selected documents.')
    }
    const path = resolve(file.path)
    const owned = plan.ids.some(id => isWithinKnowledgeRoot(join(this.root, 'files', id), path)
      || path === join(this.root, 'records', `${id}.json`)
      || (path.startsWith(join(this.root, 'curation', `${id}-`)) && path.endsWith('.json')))
    const resource = plan.target.kind === 'collection'
      && isWithinKnowledgeRoot(join(this.root, 'collection-resources', digest(plan.target.id)), path)
    if (!owned && !resource) throw new Error('Permanent-deletion file does not belong to the selected recycle-bin entry.')
  }

  private async collect(target: KnowledgePurgeTarget, name: string, documents: readonly KnowledgeDocument[]): Promise<Pending> {
    const files = new Map<string, File>()
    const add = async (root: string, path: string, collectionId?: CollectionId): Promise<void> => {
      const file = await this.file(root, path, collectionId)
      if (file !== undefined) files.set(file.path, file)
    }
    const tree = async (path: string): Promise<void> => {
      let info
      try { info = await lstat(path) } catch (error) { if (missing(error)) return; throw error }
      if (info.isSymbolicLink()) throw new Error('Permanent deletion cannot traverse symbolic links or junctions.')
      if (!isWithinKnowledgeRoot(this.root, await realpath(path))) throw new Error('Permanent deletion escaped managed storage.')
      if (info.isDirectory()) { for (const entry of await readdir(path)) await tree(join(path, entry)) }
      else await add(this.root, path)
    }
    const revisions = await readdir(join(this.root, 'curation'))
    for (const document of documents) {
      if (document.readOnly) {
        const owner = this.roots.find(root => root.id === document.collectionId)
        if (owner === undefined || document.id !== `src-${digest(JSON.stringify([owner.id, document.relativePath]))}`) throw new Error('Imported document identity does not match its local path.')
        await add(await realpath(owner.path), resolve(owner.path, document.relativePath), owner.id)
      }
      await tree(join(this.root, 'files', document.id))
      await add(this.root, join(this.root, 'records', `${document.id}.json`))
      for (const revision of revisions.filter(file => file.startsWith(`${document.id}-`) && file.endsWith('.json'))) {
        await add(this.root, join(this.root, 'curation', revision))
      }
    }
    if (target.kind === 'collection') await tree(join(this.root, 'collection-resources', digest(target.id)))
    return { target, name, ids: documents.map(document => document.id), files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path, 'en')) }
  }
}
