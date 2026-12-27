/** Synthetic knowledge records shared by the package's Client presentation tests. */
import type { CollectionId, KnowledgeCatalog, KnowledgeSearchHit, KnowledgeId, KnowledgeRead } from '@deepseek-ai/dsh-meridian-knowledge/types'

export const collectionId = 'policies' as CollectionId
export const documentId = 'policy-a' as KnowledgeId
export const otherId = 'wiki-b' as KnowledgeId
export const document: KnowledgeSearchHit = {
  quality: 'unavailable',
  id: documentId, collectionId, title: '支出标准', name: '支出标准.pdf', relativePath: 'raw/支出标准.pdf',
  kind: 'source', status: 'unparsed', extension: 'pdf', category: '部门预算', tags: ['浙江'],
  bytes: 100, updatedAt: '2026-01-01T00:00:00.000Z', readOnly: true, excerpt: '',
}
export const wiki: KnowledgeSearchHit = {
  ...document, id: otherId, title: '预算编制', name: '预算编制.md', relativePath: 'wiki/预算编制.md',
  kind: 'wiki', status: 'ready', quality: 'readable', extension: 'md', excerpt: '项目申报应附绩效目标。',
}
export const catalog: KnowledgeCatalog = {
  autoOrganizeUploads: false, ingestionPollMs: 2000,
  collections: [{ id: collectionId, name: '政策库', documents: 2, sources: 1, wikiPages: 1, ready: 1 }],
  uploadBytes: 1024, documentTextCharacters: 10000, categories: ['部门预算'], extensions: ['pdf', 'md'],
}
export const detail: KnowledgeRead = { document, content: '', links: [], backlinks: [wiki] }
