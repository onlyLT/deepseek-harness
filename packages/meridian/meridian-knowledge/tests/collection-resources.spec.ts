/** Published collection directory revisions survive failed writes and page independently of disk reads. */
import { mkdir, mkdtemp, realpath, rm, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it, onTestFinished } from 'vitest'
import { KnowledgeCollectionResources } from '../src/collection-resources.ts'
import type { CollectionId, KnowledgeId, KnowledgeSearchHit } from '../src/types.ts'

it('reads the last published page when disk publication fails', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-collection-resources-'))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  const resources = new KnowledgeCollectionResources(await realpath(temporary), 1024)
  const id = brandString<CollectionId>('trial-library')
  const category = '采购'.repeat(500)
  const document: KnowledgeSearchHit = {
    id: brandString<KnowledgeId>('doc-sample'), collectionId: id, title: '项目'.repeat(500), name: '项目.md',
    relativePath: 'wiki/项目.md', kind: 'wiki', status: 'ready', quality: 'readable', extension: '.md', category,
    tags: [], bytes: 12, updatedAt: '2026-11-01T00:00:00.000Z', readOnly: true, excerpt: '核对项目期限。',
  }
  const published = await resources.updateIndex(id, '测试库', [document])
  const first = await resources.readIndex(id, 0, 500)
  const topics = resources.readTopics(id, undefined, 0, 5)
  expect(topics).toMatchObject({ total: 1, items: [{ title: category.slice(0, 180), preview: { title: document.title.slice(0, 180) } }] })
  await resources.updateIndex(id, '测试库', [{ ...document, quality: 'review', error: 'Text truncated' }])
  expect(resources.readTopics(id, undefined, 0, 5).items[0]).not.toHaveProperty('preview')
  const other = { ...document, id: brandString<KnowledgeId>('doc-sample-two'), category: category + '二' }
  await resources.updateIndex(id, '测试库', [document, other])
  const one = resources.readTopics(id, undefined, 0, 2, undefined, 1600)
  expect(Buffer.byteLength(JSON.stringify(one), 'utf8')).toBeLessThanOrEqual(1600)
  expect(one).toMatchObject({ total: 2, nextOffset: 1 })
  expect(resources.readTopics(id, undefined, one.nextOffset!, 2, one.revision, 1600))
    .toMatchObject({ total: 2, offset: 1, nextOffset: null, revision: one.revision })
  expect(() => resources.readTopics(id, undefined, 0, 2, undefined, 64)).toThrow('response byte limit')
  await resources.updateIndex(id, '测试库', [document])

  await unlink(published.path)
  await mkdir(published.path)
  await expect(resources.updateIndex(id, '新目录', [])).rejects.toThrow('regular file')
  await expect(resources.readIndex(id, 0, 500)).resolves.toEqual(first)
  expect(resources.readTopics(id, undefined, 0, 5)).toEqual(topics)

  await rmdir(published.path)
  await resources.updateIndex(id, '新目录', [])
  await expect(resources.readIndex(id, 0, 10, published.revision)).rejects.toThrow('changed')
  expect(() => resources.readTopics(id, undefined, 0, 5, topics.revision)).toThrow('changed')
  resources.forgetIndex(id)
  await expect(resources.readIndex(id, 0, 10)).rejects.toThrow('no published version')
})
