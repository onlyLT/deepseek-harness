/** Durable upload groups survive partial admission and reject cross-group corruption. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { KnowledgeBatches } from '../src/batches.ts'
import type { CollectionId, KnowledgeId } from '../src/types.ts'

it('retains partial uploads across restart and refuses sealed or over-capacity admission', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-knowledge-batches-'))
  onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
  const batches = new KnowledgeBatches(root, 4)
  await batches.initialize()
  const first = 'doc-11111111-1111-4111-8111-111111111111' as KnowledgeId
  const second = 'doc-22222222-2222-4222-8222-222222222222' as KnowledgeId
  const batch = await batches.create('policy' as CollectionId, 3, true)
  await batches.add(batch.id, first)
  await batches.add(batch.id, second)
  await expect(batches.add(batch.id, first)).rejects.toThrow('full or already sealed')
  await batches.seal(batch.id)
  await expect(batches.add(batch.id, 'doc-33333333-3333-4333-8333-333333333333' as KnowledgeId)).rejects.toThrow('sealed')
  const restarted = new KnowledgeBatches(root, 4)
  await restarted.initialize()
  expect(restarted.get(batch.id)).toMatchObject({ totalFiles: 3, sealed: true, parallel: true, documentIds: [first, second] })
  expect(restarted.forDocument(second)).toBe(batch.id)
  await expect(restarted.create('policy' as CollectionId, 5, true)).rejects.toThrow('maxDocuments')
  const registry = JSON.parse(await readFile(join(root, 'ingestion-batches.json'), 'utf8')) as { version: 1; batches: object[] }
  await writeFile(join(root, 'ingestion-batches.json'), JSON.stringify({ ...registry, batches: [...registry.batches, ...registry.batches] }))
  await expect(new KnowledgeBatches(root, 4).initialize()).rejects.toThrow('repeated identities')
})

it('loads earlier batches without duplicate counts and retains skipped files without assigning existing documents', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-knowledge-batch-duplicates-'))
  onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
  const batches = new KnowledgeBatches(root, 4)
  const batch = await batches.create('policy' as CollectionId, 1, false)
  const { duplicates: _duplicates, ...earlier } = batch
  await writeFile(join(root, 'ingestion-batches.json'), JSON.stringify({ version: 1, batches: [earlier] }))
  const loaded = new KnowledgeBatches(root, 4)
  await loaded.initialize()
  expect(loaded.get(batch.id).duplicates).toEqual([])
  const existing = 'doc-11111111-1111-4111-8111-111111111111' as KnowledgeId
  await loaded.skip(batch.id, 'renamed.txt', existing)
  await expect(loaded.skip(batch.id, 'another.txt', existing)).rejects.toThrow('full')
  const restarted = new KnowledgeBatches(root, 4)
  await restarted.initialize()
  expect(restarted.get(batch.id).duplicates).toEqual([{ name: 'renamed.txt', id: existing }])
  expect(restarted.forDocument(existing)).toBeUndefined()
})
