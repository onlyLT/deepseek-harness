/** Indexed-file downloads preserve bytes and never accept filesystem paths. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { downloadSource, type KnowledgeSourceResolver } from '../src/download.ts'
import type { KnowledgeId } from '../src/types.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function fixture(): Promise<KnowledgeSourceResolver> {
  const root = await mkdtemp(join(tmpdir(), 'knowledge-download-'))
  roots.push(root)
  const path = join(root, 'source.txt')
  await writeFile(path, '财政知识库\n')
  return {
    async sourceFile(id) {
      if (id !== brandString<KnowledgeId>('source')) throw new Error('private path must not reach response')
      return { path, name: '财政 "资料".txt', bytes: 16 }
    },
  }
}

describe('indexed source downloads', () => {
  it('streams original bytes with an encoded attachment filename and no executable content type', async () => {
    const response = await downloadSource(await fixture(), new Request('http://localhost/api/knowledge/source?id=source'))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('content-disposition')).toContain(encodeURIComponent('财政 "资料".txt'))
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await response.text()).toBe('财政知识库\n')
  })

  it('answers HEAD without retaining a file stream', async () => {
    const response = await downloadSource(await fixture(), new Request('http://localhost/api/knowledge/source?id=source', { method: 'HEAD' }))
    expect(response.status).toBe(200)
    expect(response.body).toBeNull()
    expect(Number(response.headers.get('content-length'))).toBe(Buffer.byteLength('财政知识库\n'))
  })

  it('refuses missing, unknown, and path-valued document identities without exposing local paths', async () => {
    const service = await fixture()
    expect((await downloadSource(service, new Request('http://localhost/api/knowledge/source'))).status).toBe(400)
    for (const id of ['missing', '../../secret']) {
      const response = await downloadSource(service, new Request(`http://localhost/api/knowledge/source?id=${encodeURIComponent(id)}`))
      expect(response.status).toBe(404)
      expect(await response.text()).toBe('document is unavailable')
    }
    expect((await downloadSource(service, new Request('http://localhost/api/knowledge/source?id=source', { method: 'POST' }))).status).toBe(405)
  })

  it('honors request cancellation before opening a file', async () => {
    const controller = new AbortController()
    controller.abort(new Error('download cancelled'))
    await expect(downloadSource(await fixture(), new Request('http://localhost/api/knowledge/source?id=source', { signal: controller.signal })))
      .rejects.toThrow('download cancelled')
  })
})
