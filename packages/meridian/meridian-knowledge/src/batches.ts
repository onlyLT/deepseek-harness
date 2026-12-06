/** Durable upload groups; document admission is serialized by the knowledge service. */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { confinedKnowledgeFile } from './store.ts'
import type { CollectionId, KnowledgeBatch, KnowledgeBatchId, KnowledgeId } from './types.ts'

const schema = z.object({ version: z.literal(1), batches: z.array(z.object({
  id: z.string().regex(/^batch-[a-f0-9-]{36}$/u), collectionId: z.string().min(1), totalFiles: z.number().int().positive(),
  parallel: z.boolean(), documentIds: z.array(z.string().regex(/^(?:src-[a-f0-9]{64}|doc-[a-f0-9-]{36})$/u)),
  duplicates: z.array(z.object({ name: z.string().min(1).max(255),
    id: z.string().regex(/^(?:src-[a-f0-9]{64}|doc-[a-f0-9-]{36})$/u) })).default([]),
  sealed: z.boolean(), createdAt: z.iso.datetime(),
})) })

/** Persists batches independently of transient parent Agents and their child runs. */
export class KnowledgeBatches {
  private records = new Map<KnowledgeBatchId, KnowledgeBatch>()
  private readonly membership = new Map<KnowledgeId, KnowledgeBatchId>()

  /**
   * @param root - canonical private knowledge storage.
   * @param maximum - bound for batch count and expected documents in one batch.
   */
  constructor(private readonly root: string, private readonly maximum: number) {}

  /** Load validated groups; malformed or duplicate membership rejects startup. */
  async initialize(): Promise<void> {
    let text: string
    try { text = await readFile((await confinedKnowledgeFile(this.root, join(this.root, 'ingestion-batches.json'))).path, 'utf8') }
    catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return; throw error }
    const input: unknown = JSON.parse(text)
    const value = schema.parse(input)
    if (value.batches.length > this.maximum) throw new Error('Knowledge batch registry exceeds maxDocuments.')
    for (const item of value.batches) {
      const record = { ...item, id: item.id as KnowledgeBatchId, collectionId: item.collectionId as CollectionId,
        documentIds: item.documentIds as KnowledgeId[],
        duplicates: item.duplicates.map(duplicate => ({ ...duplicate, id: duplicate.id as KnowledgeId })) }
      if (this.records.has(record.id) || record.totalFiles > this.maximum || record.documentIds.length + record.duplicates.length > record.totalFiles) throw new Error('Knowledge batch registry has invalid counts or repeated identities.')
      for (const id of record.documentIds) {
        if (this.membership.has(id)) throw new Error('Knowledge document belongs to more than one upload batch.')
        this.membership.set(id, record.id)
      }
      this.records.set(record.id, record)
    }
  }

  /**
   * List retained upload groups, including incomplete uploads.
   * @returns groups in creation order.
   */
  list(): readonly KnowledgeBatch[] { return [...this.records.values()] }

  /**
   * Resolve one batch or reject a guessed identity.
   * @param id - server-minted batch identity.
   * @returns its durable record.
   */
  get(id: KnowledgeBatchId): KnowledgeBatch {
    const value = this.records.get(id)
    if (value === undefined) throw new Error('Unknown knowledge upload batch.')
    return value
  }

  /**
   * Resolve a document's retained upload group.
   * @param id - document identity.
   * @returns its batch identity, when uploaded in a batch.
   */
  forDocument(id: KnowledgeId): KnowledgeBatchId | undefined { return this.membership.get(id) }

  /**
   * Start one upload group without model calls or an ordinary chat.
   * @param collectionId - live owning library.
   * @param totalFiles - number selected for upload.
   * @param parallel - whether organization uses delegated child Agents.
   * @returns the durable new batch.
   */
  async create(collectionId: CollectionId, totalFiles: number, parallel: boolean): Promise<KnowledgeBatch> {
    if (!Number.isSafeInteger(totalFiles) || totalFiles < 1 || totalFiles > this.maximum || this.records.size >= this.maximum) throw new Error('Knowledge batch count exceeds maxDocuments.')
    const record: KnowledgeBatch = { id: `batch-${randomUUID()}` as KnowledgeBatchId, collectionId, totalFiles, parallel,
      documentIds: [], duplicates: [], sealed: false, createdAt: new Date().toISOString() }
    await this.commit(record)
    return record
  }

  /**
   * Add one committed upload, preserving a truthful total across partial uploads and retries.
   * @param batchId - open batch whose capacity was checked before file admission.
   * @param id - committed document identity.
   */
  async add(batchId: KnowledgeBatchId, id: KnowledgeId): Promise<void> {
    const batch = this.get(batchId)
    if (batch.sealed || batch.documentIds.length + batch.duplicates.length >= batch.totalFiles || this.membership.has(id)) throw new Error('Knowledge upload batch is full or already sealed.')
    await this.commit({ ...batch, documentIds: [...batch.documentIds, id] })
    this.membership.set(id, batchId)
  }

  /**
   * Count a skipped duplicate without enrolling the existing document in another batch.
   * @param batchId - open upload group.
   * @param name - original upload filename.
   * @param id - existing live document.
   */
  async skip(batchId: KnowledgeBatchId, name: string, id: KnowledgeId): Promise<void> {
    const batch = this.get(batchId)
    if (batch.sealed || batch.documentIds.length + batch.duplicates.length >= batch.totalFiles) throw new Error('Knowledge upload batch is full or already sealed.')
    await this.commit({ ...batch, duplicates: [...batch.duplicates, { name, id }] })
  }

  /**
   * Mark file upload finished; organization continues independently of the browser.
   * @param id - open upload batch.
   * @returns the sealed batch.
   */
  async seal(id: KnowledgeBatchId): Promise<KnowledgeBatch> {
    const record = { ...this.get(id), sealed: true }
    await this.commit(record)
    return record
  }

  private async commit(record: KnowledgeBatch): Promise<void> {
    const next = new Map(this.records)
    next.set(record.id, record)
    await writeFileAtomic(join(this.root, 'ingestion-batches.json'), `${JSON.stringify({ version: 1, batches: [...next.values()] })}\n`, { mode: 0o600 })
    this.records = next
  }
}
