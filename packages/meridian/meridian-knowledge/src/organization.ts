/** Approved collection instructions and versioned fiscal draft/review operations over the live library. */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { curationFields, curationRulesVersion, curationVersion, validateCuration } from './curation.ts'
import { importedCurationFields } from './curation-import.ts'
import type { Config } from './index.ts'
import type { KnowledgeIndex, KnowledgeRoot } from './library-index.ts'
import { confinedKnowledgeFile, type KnowledgeStore } from './store.ts'
import type {
  CollectionId, KnowledgeCollection, KnowledgeCollectionGuide, KnowledgeCollectionSettings, KnowledgeCuration,
  KnowledgeCurationDraft, KnowledgeCurationRecord, KnowledgeCurationReview, KnowledgeId, KnowledgeRule,
  KnowledgeRuleDraft, KnowledgeSearchHit,
} from './types.ts'

const policyFields = ['documentNumber', 'issuer', 'issueDate', 'validity'] as const

function normalizedPolicyNumber(value: string): string {
  return value.normalize('NFKC').toLowerCase().replaceAll(/\s+/gu, '')
    .replaceAll(/[〔【(\[](\d{4})[〕】)\]]/gu, '[$1]')
}

function publishedPolicyNumber(record: KnowledgeCurationRecord | undefined): string {
  if (record?.profile !== 'policy' || (record.state !== 'reviewed' && record.state !== 'organized')) return ''
  const value = record.fields.find(field => field.key === 'documentNumber')?.value
  return value === undefined ? '' : normalizedPolicyNumber(value)
}

/** Organization mutations are serialized by the owning MeridianKnowledge service. */
export class KnowledgeOrganization {
  private settings = new Map<CollectionId, KnowledgeCollectionSettings>()
  private curations = new Map<KnowledgeId, KnowledgeCurationRecord>()
  private readonly policyNumbers = new Map<string, Set<KnowledgeId>>()
  private readonly changedRules = new Set<CollectionId>()

  /**
   * @param store - server-owned immutable revisions and atomic registries.
   * @param index - live documents, excluding recycle-bin entries.
   * @param roots - configured source directories, unavailable to browser path inputs.
   * @param collections - current collection definitions and counts.
   * @param config - resolved payload and calculation bounds.
   */
  constructor(private readonly store: KnowledgeStore, private readonly index: KnowledgeIndex,
    private readonly roots: readonly KnowledgeRoot[], private readonly collections: () => readonly KnowledgeCollection[],
    private readonly config: Config) {}

  /** Load validated organization metadata before exposing library operations. */
  async initialize(): Promise<void> {
    this.settings = new Map((await this.store.settings()).map(settings => [settings.id, settings]))
    this.curations = new Map(await this.store.curations())
    this.policyNumbers.clear()
    for (const [id, record] of this.curations) this.trackPolicyNumber(id, '', publishedPolicyNumber(record))
  }

  /**
   * Resolve the explicit general template and empty approvals for a collection without saved settings.
   * @param id - collection identity.
   * @returns complete purpose, template, vocabulary and instruction approvals.
   */
  resolveSettings(id: CollectionId): KnowledgeCollectionSettings {
    return this.settings.get(id) ?? { id, purpose: '', profile: 'general', tags: [], rules: [] }
  }

  /**
   * Open library guidance and source health; changed instruction bytes are never silently trusted.
   * @param id - visible collection identity.
   * @returns approved or candidate rules, index entry sections and required draft fields.
   */
  async open(id: CollectionId): Promise<Omit<KnowledgeCollectionGuide, 'capabilities'>> {
    const collection = this.collections().find(item => item.id === id)
    if (collection === undefined) throw new Error(`Unknown knowledge collection: ${id}`)
    const settings = this.resolveSettings(id)
    const rules: KnowledgeRule[] = []
    if (settings.managedRule !== undefined) {
      const rule = settings.managedRule
      if (rule.id !== id || createHash('sha256').update(rule.content).digest('hex') !== rule.sha256) throw new Error('Approved library instructions have an invalid identity or hash.')
      rules.push({ name: '库级规程.md', sha256: rule.sha256, content: rule.content, status: 'approved' })
    }
    const root = this.roots.find(item => item.id === id)
    if (root !== undefined) {
      for (const name of ['CLAUDE.md', 'AGENTS.md']) {
        const path = join(root.path, name)
        try { await lstat(path) }
        catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue; throw error }
        const source = await confinedKnowledgeFile(root.path, path)
        if (source.bytes > this.config.maxTextCharacters * 4) throw new Error(`Knowledge instruction file exceeds maxTextCharacters: ${name}`)
        const bytes = await readFile(source.path)
        const content = new TextDecoder('utf8', { fatal: true }).decode(bytes)
        if (content.length > this.config.maxTextCharacters) throw new Error(`Knowledge instruction file exceeds maxTextCharacters: ${name}`)
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        const approval = settings.rules.find(rule => rule.name === name)
        rules.push({ name, sha256, content, status: approval === undefined ? 'unapproved' : approval.sha256 === sha256 ? 'approved' : 'changed' })
      }
    }
    const indexes = this.index.records().filter(record => record.document.collectionId === id
      && /(?:^|\/)index\.md$/iu.test(record.document.relativePath))
      .slice(0, this.config.maxSearchResults).map(record => ({ id: record.document.id, title: record.document.title,
        characters: record.content.length,
        sections: this.index.outline(record.document.id, 0, Math.min(20, this.config.maxSearchResults)).sections }))
    if (rules.some(rule => rule.status === 'changed')) this.changedRules.add(id)
    else this.changedRules.delete(id)
    return { collection, settings, rules, indexes, coverage: this.index.coverage({ query: '', collectionId: id }), fields: curationFields(settings.profile) }
  }

  /**
   * Save explicit manager approvals only for current root-level instruction bytes.
   * @param request - complete collection settings.
   * @returns durable settings; uploads can never become instruction candidates.
   */
  async saveSettings(request: KnowledgeCollectionSettings): Promise<KnowledgeCollectionSettings> {
    if (request.purpose.length > 4000) throw new Error('Knowledge collection purpose exceeds 4000 characters.')
    const guide = await this.open(request.id)
    const names = new Set<string>()
    for (const rule of request.rules) {
      if (!['CLAUDE.md', 'AGENTS.md'].includes(rule.name) || names.has(rule.name) || !guide.rules.some(candidate => candidate.name === rule.name && candidate.sha256 === rule.sha256)) throw new Error('Instruction approval must match a current root-level CLAUDE.md or AGENTS.md file.')
      names.add(rule.name)
    }
    if (request.tags.length > 100 || request.tags.some(tag => tag.length > 200)) throw new Error('Controlled tags allow at most 100 entries of 200 characters.')
    const { managedRule: _untrustedRule, ...fields } = request
    const active = this.resolveSettings(request.id).managedRule
    const settings = { ...fields, purpose: request.purpose.trim(),
      ...(active === undefined ? {} : { managedRule: active }),
      tags: [...new Set(request.tags.map(tag => tag.trim()).filter(Boolean))] }
    const next = new Map(this.settings)
    next.set(settings.id, settings)
    await this.store.saveSettings([...next.values()])
    this.settings = next
    return settings
  }

  /**
   * Activate a revision already checked against the stored draft by the owning service.
   * @param rule - exact revision explicitly approved by a user, never accepted from a tool.
   * @returns settings committed atomically with the approved instructions.
   */
  async approveManagedRule(rule: KnowledgeRuleDraft): Promise<KnowledgeCollectionSettings> {
    const previous = this.resolveSettings(rule.id)
    const settings = { ...previous, purpose: rule.purpose, profile: rule.profile, tags: rule.tags, managedRule: rule }
    const next = new Map(this.settings)
    next.set(rule.id, settings)
    await this.store.saveSettings([...next.values()])
    this.settings = next
    return settings
  }

  /**
   * Enforce an approved tag vocabulary without modifying it implicitly.
   * @param id - owning collection.
   * @param tags - complete proposed tag list.
   */
  assertTags(id: CollectionId, tags: readonly string[]): void {
    const vocabulary = this.resolveSettings(id).tags
    if (vocabulary.length > 0 && tags.some(tag => !vocabulary.includes(tag))) throw new Error('Tags are outside the collection controlled vocabulary.')
  }

  /**
   * Resolve organization state without computing duplicate suggestions for a search row.
   * @param id - live document identity.
   * @returns state independently validated against the current template and source evidence.
   */
  state(id: KnowledgeId): KnowledgeCuration['state'] {
    const document = this.source(id)
    const state = validateCuration(document, this.curations.get(id), this.resolveSettings(document.document.collectionId),
      key => this.index.get(key)).state
    return state === 'organized' && this.changedRules.has(document.document.collectionId) ? 'draft' : state
  }

  /**
   * Project current policy fields without computing curation suggestions or reading originals.
   * @param id - live document identity.
   * @returns workflow state and nonempty policy fields from a completed, current curation.
   */
  metadata(id: KnowledgeId): Pick<KnowledgeSearchHit, 'curationState' | 'policy'> {
    const curationState = this.state(id)
    const record = this.curations.get(id)
    if (record?.profile !== 'policy' || (curationState !== 'organized' && curationState !== 'reviewed')
      || this.changedRules.has(this.source(id).document.collectionId)) return { curationState }
    const fields = new Map(record.fields.map(field => [field.key, field.value.trim()]))
    const policy: Partial<Record<typeof policyFields[number], string>> = {}
    for (const key of policyFields) {
      const value = fields.get(key)
      if (value) policy[key] = value
    }
    return Object.keys(policy).length === 0 ? { curationState } : { curationState, policy }
  }

  /**
   * Match a complete document number, allowing alternate year brackets and spacing.
   * @param query - complete document number, or undefined to list records with a published number.
   * @param collectionId - optional collection scope.
   * @returns live policy identities with a current matching document number.
   */
  matchingPolicyNumbers(query: string | undefined, collectionId?: CollectionId): ReadonlySet<KnowledgeId> {
    const candidates = query === undefined ? this.policyNumbers.values() : [this.policyNumbers.get(normalizedPolicyNumber(query)) ?? []]
    const matches = new Set<KnowledgeId>()
    for (const group of candidates) for (const id of group) {
      const document = this.index.get(id)?.document
      if (document === undefined || (collectionId !== undefined && document.collectionId !== collectionId)) continue
      if (this.metadata(id).policy?.documentNumber !== undefined) matches.add(id)
    }
    return matches
  }

  /**
   * Identify explicitly saved organization work, including incomplete drafts.
   * @param id - indexed document identity.
   * @returns whether a durable organization revision exists.
   */
  hasRecord(id: KnowledgeId): boolean { return this.curations.has(id) }

  /**
   * Read workflow state and current validation independently of extraction status.
   * @param id - live document identity.
   * @returns review blockers, decimal results and non-destructive duplicate suggestions.
   */
  get(id: KnowledgeId): KnowledgeCuration {
    const document = this.source(id)
    const validated = validateCuration(document, this.curations.get(id), this.resolveSettings(document.document.collectionId),
      key => this.index.get(key))
    const result: KnowledgeCuration = validated.record !== null && this.changedRules.has(document.document.collectionId)
      ? { ...validated, state: validated.state === 'organized' ? 'draft' : validated.state, issues: [...validated.issues,
        { code: 'rules_changed', field: 'profile', message: 'Approved root instructions changed; confirm them before organization can complete.' }] }
      : validated
    const title = document.document.title.normalize('NFKC').replaceAll(/[^\p{L}\p{N}]/gu, '').toLowerCase()
    const key = result.record?.fields.find(field => ['documentNumber', 'projectCode', 'standardCode'].includes(field.key))?.value.trim()
    const duplicateCandidates = this.index.records().filter(candidate => candidate.document.id !== id
      && candidate.document.collectionId === document.document.collectionId
      && (candidate.document.title.normalize('NFKC').replaceAll(/[^\p{L}\p{N}]/gu, '').toLowerCase() === title
        || (key !== undefined && key !== '' && candidate.content.includes(key))))
      .slice(0, this.config.maxDuplicateCandidates).map(candidate => candidate.document)
    const evidenceSources = [...new Set(result.record?.evidence.map(item => item.id) ?? [])]
      .map(key => this.index.get(key)?.document).filter((value): value is NonNullable<typeof value> => value !== undefined)
    const settings = this.resolveSettings(document.document.collectionId)
    const keys = curationFields(settings.profile).map(field => field.key)
    return { ...result, duplicateCandidates, evidenceSources,
      ...(document.document.importedStatus === undefined ? {} : { importedStatus: document.document.importedStatus }),
      ...(result.record === null
        ? { prefill: importedCurationFields(document, settings.profile).filter(field => keys.includes(field.key)) } : {}) }
  }

  /**
   * Save a new structured draft without rewriting source bytes or imported Wiki annotations.
   * @param request - expected revision, template fields, source quotes and arithmetic checks.
   * @returns committed draft and its current validation results.
   */
  async save(request: KnowledgeCurationDraft): Promise<KnowledgeCuration> {
    const document = this.source(request.id)
    const previous = this.curations.get(request.id)
    if (request.revision !== previous?.revision) throw new Error('Curation revision changed; reload before saving.')
    if (JSON.stringify(request).length > this.config.maxTextCharacters) throw new Error('Curation draft exceeds maxTextCharacters.')
    if (request.calculations.length > this.config.maxCurationCalculations
      || request.calculations.reduce((sum, item) => sum + item.operands.length, 0) > this.config.maxCurationOperands) throw new Error('Curation calculations exceed the configured limit.')
    if (new Set(request.fields.map(field => field.key)).size !== request.fields.length) throw new Error('Curation field names must be unique.')
    const profile = this.resolveSettings(document.document.collectionId).profile
    if (request.fields.some(field => !curationFields(profile).some(expected => expected.key === field.key))) throw new Error('Curation contains fields outside its collection template.')
    const sourceIds = [...new Set(request.evidence.map(item => item.id))]
    if (sourceIds.length > this.config.maxWikiSources) throw new Error('Curation evidence exceeds maxWikiSources.')
    const sourceVersions = sourceIds.map(id => ({ id, version: curationVersion(this.source(id)) }))
    const record: KnowledgeCurationRecord = { ...request, version: 1, revision: randomUUID(), previous: previous?.revision ?? null,
      profile, state: 'draft', rulesVersion: curationRulesVersion(this.resolveSettings(document.document.collectionId)),
      documentVersion: curationVersion(document), sourceVersions, updatedAt: new Date().toISOString() }
    await this.commit(record)
    return this.get(request.id)
  }

  /**
   * Submit only a valid, current draft for explicit review.
   * @param request - document identity and expected draft revision.
   * @returns committed pending-review state.
   */
  async submit(request: { id: KnowledgeId; revision: string }): Promise<KnowledgeCuration> {
    const current = this.get(request.id)
    const record = current.record
    if (record === null || record.revision !== request.revision || record.state !== 'draft') throw new Error('Submit the current draft revision for review.')
    if (current.issues.length > 0) throw new Error(`Curation has unresolved validation issues: ${current.issues.map(issue => issue.code).join(', ')}`)
    await this.commit({ ...record, revision: randomUUID(), previous: record.revision, state: 'pending_review', updatedAt: new Date().toISOString() })
    return this.get(request.id)
  }

  /**
   * Complete organization only when source positions, fields, versions and calculations pass validation.
   * @param request - current saved revision; completion never represents human review.
   * @returns the automatically validated organized state.
   */
  async complete(request: { id: KnowledgeId; revision: string }): Promise<KnowledgeCuration> {
    const current = this.get(request.id)
    const record = current.record
    if (record === null || record.revision !== request.revision) throw new Error('Complete the current saved organization revision.')
    if (current.issues.length > 0) throw new Error(`Organization has unresolved validation issues: ${current.issues.map(issue => issue.code).join(', ')}`)
    if (record.state === 'organized') return current
    await this.commit({ ...record, revision: randomUUID(), previous: record.revision, state: 'organized', updatedAt: new Date().toISOString() })
    return this.get(request.id)
  }

  /**
   * Record an explicit review with source and applicability acknowledgements.
   * @param request - expected pending revision, decision and review note.
   * @returns reviewed state or returned draft; approval cannot override validation failures.
   */
  async review(request: KnowledgeCurationReview): Promise<KnowledgeCuration> {
    const current = this.get(request.id)
    const record = current.record
    if (record === null || record.revision !== request.revision || record.state !== 'pending_review') throw new Error('Review the current pending-review revision.')
    if (request.note.trim() === '') throw new Error('Curation review requires a note.')
    if (request.approve && (!request.confirmSources || !request.confirmApplicability || current.issues.length > 0)) throw new Error('Approval requires confirmed sources, applicability and passing validation.')
    await this.commit({ ...record, revision: randomUUID(), previous: record.revision,
      state: request.approve ? 'reviewed' : 'draft', note: request.note.trim(), updatedAt: new Date().toISOString() })
    return this.get(request.id)
  }

  /**
   * Read retained immutable organization revisions without promoting a removed document.
   * @param request - live document identity and optional revision continuation.
   * @returns newest-first revisions and the next older revision identity.
   */
  async history(request: { id: KnowledgeId; revision?: string; limit?: number }): Promise<{
    records: readonly KnowledgeCurationRecord[]
    nextRevision: string | null
  }> {
    this.source(request.id)
    const limit = request.limit ?? Math.min(20, this.config.maxSearchResults)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > this.config.maxSearchResults) throw new Error('Curation history limit exceeds maxSearchResults.')
    const records: KnowledgeCurationRecord[] = []
    let revision: string | null = request.revision ?? this.curations.get(request.id)?.revision ?? null
    while (revision !== null && records.length < limit) {
      const record = await this.store.curationRevision(request.id, revision)
      records.push(record)
      revision = record.previous
    }
    return { records, nextRevision: revision }
  }

  private source(id: KnowledgeId) {
    const document = this.index.get(id)
    if (document === undefined) throw new Error(`Unknown knowledge document: ${id}`)
    return document
  }

  private async commit(record: KnowledgeCurationRecord): Promise<void> {
    await this.store.saveCuration(record, this.curations)
    this.trackPolicyNumber(record.id, publishedPolicyNumber(this.curations.get(record.id)), publishedPolicyNumber(record))
    this.curations.set(record.id, record)
  }

  private trackPolicyNumber(id: KnowledgeId, previous: string, current: string): void {
    if (previous === current) return
    const prior = this.policyNumbers.get(previous)
    if (prior !== undefined) {
      prior.delete(id)
      if (prior.size === 0) this.policyNumbers.delete(previous)
    }
    if (current === '') return
    const next = this.policyNumbers.get(current)
    if (next === undefined) this.policyNumbers.set(current, new Set([id]))
    else next.add(id)
  }
}
