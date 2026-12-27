import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IndexedKnowledge } from '../src/library-index.ts'
import { KnowledgeLibrarian } from '../src/librarian.ts'
import type { CollectionId, KnowledgeId } from '../src/types.ts'

const library = brandString<CollectionId>('sample-library')
const other = brandString<CollectionId>('other-library')
const rules = 'a'.repeat(64)
const revisedRules = 'b'.repeat(64)
const original = brandString<KnowledgeId>(`src-${'1'.repeat(64)}`)
const secondary = brandString<KnowledgeId>(`src-${'2'.repeat(64)}`)
const wiki = brandString<KnowledgeId>('doc-2adc89e1-a43e-452d-b087-7fd7f7d315c3')
const overview = brandString<KnowledgeId>('doc-1c8d97cf-caf3-4fa1-b24f-50e6c304a6d6')

function record(id: KnowledgeId, kind: 'source' | 'wiki', content: string, sourceIds: readonly KnowledgeId[] = [],
  collectionId = library, readOnly = kind === 'source'): IndexedKnowledge {
  return { document: { id, collectionId, title: 'Fictional sample', name: 'fixture.md', relativePath: 'fixture.md', kind,
    status: 'ready', extension: '.md', category: '', tags: [], bytes: 42, updatedAt: '2026-01-01T00:00:00.000Z', readOnly, excerpt: '' },
  path: '/fixture.md', content, sourceIds }
}

const sourcePage = record(original, 'source', 'A fictional original.')
const wikiPage = record(wiki, 'wiki', 'A fictional encyclopedia entry.', [original])
const overviewPage = record(overview, 'wiki', 'A fictional library overview.', [wiki, original])

describe('knowledge librarian checkpoints', () => {
  let root: string
  let librarian: KnowledgeLibrarian

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-librarian-spec-'))
    librarian = new KnowledgeLibrarian(root, 20)
    await librarian.initialize()
  })

  afterEach(async () => { await rm(root, { recursive: true, force: true, maxRetries: 3 }) })

  function scan(records: readonly IndexedKnowledge[], rulesVersion = rules): ReturnType<KnowledgeLibrarian['scan']> {
    return librarian.scan({ collectionId: library, rulesVersion, records }, new AbortController().signal)
  }

  it('propagates uncertain original text through local and cross-collection citations on the first inspection', async () => {
    const scanPage = { ...sourcePage, document: { ...sourcePage.document,
      ocr: { engine: 'rapid' as const, pages: 1, reviewPages: 1, unscored: false, vision: false } } }
    const localOverview = record(overview, 'wiki', 'Local overview', [wiki])
    const unrelated = record(secondary, 'wiki', 'Unrelated entry')
    const first = await scan([scanPage, wikiPage, localOverview, unrelated])
    expect(first.staleWiki).toEqual([wiki, overview])
    const otherRoot = await mkdtemp(join(root, 'other-'))
    const otherLibrarian = new KnowledgeLibrarian(otherRoot, 20)
    await otherLibrarian.initialize()
    const cross = await otherLibrarian.scan({ collectionId: other, rulesVersion: rules, records: [
      scanPage, wikiPage, record(overview, 'wiki', 'External overview', [wiki], other),
    ] }, new AbortController().signal)
    expect(cross.staleWiki).toEqual([overview])
  })

  it('baselines at adoption and carries review through restart and repeated scans', async () => {
    expect(librarian.status(library)).toMatchObject({ phase: 'idle', checkedAt: null, sources: 0, wikiPages: 0 })
    expect(librarian.staleWikiIds(library)).toEqual([])
    const initial = scan([sourcePage, wikiPage, overviewPage])
    expect(librarian.status(library).phase).toBe('running')
    await expect(scan([sourcePage])).rejects.toThrow('A librarian scan is already running.')
    expect(await initial).toMatchObject({ changed: [], removed: [], staleWiki: [],
      status: { phase: 'ready', sources: 1, wikiPages: 2 } })
    const changed = { ...sourcePage, content: 'An updated fictional original.' }
    const result = await scan([changed, wikiPage, overviewPage])
    expect(result.changed).toEqual([original])
    expect(result.staleWiki).toEqual([wiki, overview])

    librarian = new KnowledgeLibrarian(root, 20)
    await librarian.initialize()
    expect(librarian.status(library)).toMatchObject({ phase: 'ready', changed: 1, staleWiki: 2 })
    expect(librarian.staleWikiIds(library)).toEqual([wiki, overview])
    expect((await scan([changed, wikiPage, overviewPage])).changed).toEqual([])
    expect(librarian.staleWikiIds(library)).toEqual([wiki, overview])
  })

  it('keeps an edited page in review until a publication acknowledges its inspected base', async () => {
    await scan([sourcePage, wikiPage, overviewPage])
    const changed = { ...sourcePage, content: 'An updated fictional original.' }
    await scan([changed, wikiPage, overviewPage])
    const revised = { ...wikiPage, content: 'A revised entry.' }
    await scan([changed, revised, overviewPage])
    expect(await librarian.acknowledgeWiki(library, wikiPage)).toBe(false)
    expect(librarian.staleWikiIds(library)).toEqual([wiki, overview])
    expect(await librarian.acknowledgeWiki(library, revised)).toBe(true)
    expect(librarian.staleWikiIds(library)).toEqual([overview])
    expect((await scan([changed, { ...revised, content: 'A verified publication.' }, overviewPage])).staleWiki).toEqual([overview])
    const stored = await readFile(join(root, 'librarian.json'), 'utf8')
    expect(stored).not.toContain('A verified publication.')
    expect(stored).not.toContain('fixture.md')
  })

  it('distinguishes scoped rule changes, removed sources and live cross-library references', async () => {
    const external = record(secondary, 'source', 'A source in another library.', [], other)
    const imported = record(overview, 'wiki', 'An inherited entry.', [secondary], library, true)
    expect((await scan([sourcePage, wikiPage, imported, external])).staleWiki).toEqual([])
    const changed = await scan([sourcePage, wikiPage, imported, external], revisedRules)
    expect(changed.status.rulesChanged).toBe(true)
    expect(changed.staleWiki).toEqual([wiki])
    const removed = await scan([wikiPage, imported], revisedRules)
    expect(removed.removed).toEqual([original])
    expect(removed.staleWiki).toEqual([wiki, overview])
    expect(removed.status.sources).toBe(0)
  })

  it.each([true, false])('retains cross-library revisions after a restart, other library scanned first: %s', async (otherFirst) => {
    const external = record(secondary, 'source', 'Outside original.', [], other)
    const imported = record(wiki, 'wiki', 'Uses outside evidence.', [secondary], library, true)
    const downstream = record(overview, 'wiki', 'Downstream page.', [wiki])
    const inspectOther = (records: IndexedKnowledge[]) => librarian.scan(
      { collectionId: other, rulesVersion: rules, records }, new AbortController().signal)
    if (otherFirst) await inspectOther([external, imported, downstream])
    expect((await scan([external, imported, downstream])).staleWiki).toEqual([])
    librarian = new KnowledgeLibrarian(root, 20)
    await librarian.initialize()
    const records = [{ ...external, content: 'Revised original.' }, imported, downstream]
    if (otherFirst) expect((await inspectOther(records)).changed).toEqual([secondary])
    expect(await scan(records)).toMatchObject({ staleWiki: [wiki, overview], changed: [], removed: [],
      status: { sources: 0, wikiPages: 2, staleWiki: 2 } })
    expect((await scan(records)).staleWiki).toEqual([wiki, overview])
    expect((await scan([records[0]!, { ...imported, content: 'Revised entry.' }, downstream])).staleWiki).toEqual([overview])
  })

  it('traverses cycles and inherited evidence in a foreign Wiki, without flagging unrelated revisions', async () => {
    const external = record(secondary, 'source', 'Outside original.', [], other)
    const intermediate = record(wiki, 'wiki', 'Intermediate entry.', [overview], other, true)
    const local = record(overview, 'wiki', 'Depends on an outside entry.', [wiki])
    const inspect = (records: IndexedKnowledge[]) => librarian.scan({ collectionId: library, rulesVersion: rules,
      records: [local, intermediate, ...records], legacyEvidence: id => id === wiki ? { sourceIds: [secondary], issues: [] } : undefined },
    new AbortController().signal)
    expect((await inspect([sourcePage, external])).staleWiki).toEqual([])
    expect((await inspect([external, { ...sourcePage, content: 'Unrelated change.' }])).staleWiki).toEqual([])
    expect((await inspect([{ ...external, content: 'Changed externally.' }])).staleWiki).toEqual([overview])
    expect(await librarian.acknowledgeWiki(library, local)).toBe(true)
    expect((await inspect([])).staleWiki).toEqual([overview])
  })

  it('adopts earlier checkpoints without foreign dependency digests, then detects a subsequent change', async () => {
    const external = record(secondary, 'source', 'Outside original.', [], other)
    const local = record(wiki, 'wiki', 'Depends on an outside original.', [secondary])
    await scan([external, local])
    const file = join(root, 'librarian.json')
    const data = JSON.parse(await readFile(file, 'utf8')) as { collections: { items: { dependencies?: string }[] }[] }
    delete data.collections[0]!.items[0]!.dependencies
    await writeFile(file, JSON.stringify(data))
    librarian = new KnowledgeLibrarian(root, 20)
    await librarian.initialize()
    expect((await scan([external, local])).staleWiki).toEqual([])
    expect((await scan([local, { ...external, content: 'New outside revision.' }])).staleWiki).toEqual([wiki])
  })

  it('tracks explicitly unresolved legacy declarations and revisions to derived source edges', async () => {
    const imported = record(overview, 'wiki', 'An inherited entry.', [], library, true)
    const signal = new AbortController().signal
    const unresolved = { collectionId: library, rulesVersion: rules, records: [sourcePage, imported],
      legacyEvidence: () => ({ sourceIds: [], issues: ['unresolved'] }) }
    expect((await librarian.scan(unresolved, signal)).staleWiki).toEqual([overview])
    expect((await librarian.scan(unresolved, signal)).staleWiki).toEqual([overview])
    const resolved = { ...unresolved, legacyEvidence: () => ({ sourceIds: [original], issues: [] }) }
    expect((await librarian.scan(resolved, signal)).staleWiki).toEqual([])

    const changedSource = { ...sourcePage, content: 'A revised original.' }
    expect((await librarian.scan({ ...resolved, records: [changedSource, imported] }, signal)).staleWiki).toEqual([overview])
    const updatedWiki = { ...imported, content: 'A revised entry.', sourceIds: [secondary] }
    expect((await librarian.scan({ ...resolved, records: [changedSource, updatedWiki] }, signal)).staleWiki).toEqual([overview])
  })

  it('publishes a scan result only after its checkpoint commits', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(librarian.scan({ collectionId: library, rulesVersion: rules, records: [sourcePage] }, controller.signal)).rejects.toThrow()
    expect(librarian.status(library).phase).toBe('idle')

    await mkdir(join(root, 'librarian.json'))
    await expect(scan([sourcePage])).rejects.toThrow()
    expect(librarian.status(library)).toMatchObject({ phase: 'failed', checkedAt: null, sources: 0 })
  })

  it('retries rejected admission and skips admission when the snapshot is unchanged', async () => {
    await scan([sourcePage, wikiPage])
    const signal = new AbortController().signal
    const changed = { ...sourcePage, content: 'An updated fictional original.' }
    const request = { collectionId: library, rulesVersion: rules, records: [changed, wikiPage] }
    const admissions: Array<readonly KnowledgeId[]> = []
    const admit = async (ids: readonly KnowledgeId[]): Promise<void> => { admissions.push(ids) }

    await expect(librarian.scan(request, signal, async (ids) => {
      await admit(ids)
      throw new Error('Temporary queue failure')
    })).rejects.toThrow('Temporary queue failure')
    expect(librarian.isWikiStale(library, wiki)).toBe(false)
    expect(librarian.isWikiStale(other, wiki)).toBe(false)

    await librarian.scan(request, signal, admit)
    expect(librarian.isWikiStale(library, wiki)).toBe(true)
    await librarian.scan(request, signal, admit)
    expect(admissions).toEqual([[original], [original]])
  })

  it('forgets a removed library and rejects conflicting durable identities', async () => {
    await librarian.forget(library)
    await scan([sourcePage])
    await librarian.forget(library)
    expect(librarian.status(library).phase).toBe('idle')
    await scan([sourcePage])
    const filename = join(root, 'librarian.json')
    const data: { collections: unknown[] } = JSON.parse(await readFile(filename, 'utf8')) as { collections: unknown[] }
    data.collections.push(data.collections[0])
    await writeFile(filename, JSON.stringify(data))
    await expect(new KnowledgeLibrarian(root, 20).initialize()).rejects.toThrow('Invalid librarian checkpoint identities.')
  })

  it('rejects checkpoints beyond the configured document or serialized size limit', async () => {
    const bounded = new KnowledgeLibrarian(root, 1)
    const signal = new AbortController().signal
    await expect(bounded.scan({ collectionId: library, rulesVersion: rules, records: [sourcePage, wikiPage] }, signal))
      .rejects.toThrow('Librarian checkpoints exceed maxDocuments.')
    const collectionId = brandString<CollectionId>('a'.repeat(1024))
    await expect(bounded.scan({ collectionId, rulesVersion: rules, records: [] }, signal))
      .rejects.toThrow('Librarian checkpoint exceeds its size limit.')
    await writeFile(join(root, 'librarian.json'), ' '.repeat(1025))
    await expect(bounded.initialize()).rejects.toThrow('Librarian checkpoint exceeds its size limit.')
  })
})
