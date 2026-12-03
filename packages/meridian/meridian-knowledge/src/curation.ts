/** Fiscal organization templates, exact decimal calculations and source-evidence validation. */
import { createHash } from 'node:crypto'
import Decimal from 'decimal.js'
import type { IndexedKnowledge } from './library-index.ts'
import type {
  KnowledgeCollectionSettings, KnowledgeCuration, KnowledgeCurationIssue, KnowledgeCurationRecord, KnowledgeId, KnowledgeProfile,
} from './types.ts'

type Field = { readonly key: string; readonly required: boolean; readonly options?: readonly string[] }

/**
 * Fingerprint the active library settings, excluding unapproved drafts.
 * @param settings - current purpose, template, vocabulary and approved instructions.
 * @returns a stable digest used to invalidate organization after approved changes.
 */
export function curationRulesVersion(settings: KnowledgeCollectionSettings): string {
  return createHash('sha256').update(JSON.stringify([settings.purpose, settings.profile, settings.tags,
    settings.rules, settings.managedRule?.sha256])).digest('hex')
}

/**
 * Select the structured fields required before fiscal organization can complete.
 * @param profile - explicitly selected business template.
 * @returns required fields and closed classifications; field labels are localized by the UI.
 */
export function curationFields(profile: KnowledgeProfile): readonly Field[] {
  const required = (keys: readonly string[]): Field[] => keys.map(key => ({ key, required: true }))
  const optional = (keys: readonly string[]): Field[] => keys.map(key => ({ key, required: false }))
  switch (profile) {
    case 'policy': return [...optional(['documentNumber', 'issuer', 'issueDate', 'validity']), ...required(['budgetClauses', 'sourceLocation']),
      { key: 'documentType', required: true, options: ['政策依据', '申报佐证', '资金下达文件'] }]
    case 'project': return [...optional(['projectCode', 'authorityAmount', 'performanceTargets', 'performanceIndicators', 'policyBasis']),
      ...required(['overview', 'sourceLocation'])]
    case 'standard': return [...optional(['standardCode', 'exclusions', 'reviewUse']),
      ...required(['value', 'unit', 'conditions', 'policyBasis', 'sourceLocation'])]
    case 'duties': return [...required(['unitName', 'responsibilities', 'sourceLocation']), ...optional(['sourceLevel'])]
    case 'general': return [...required(['summary', 'sourceLocation']), ...optional(['scope'])]
  }
}

/**
 * Fingerprint indexed content and the recorded source version without modifying the source.
 * @param record - current live indexed document.
 * @returns a digest that changes when refreshed content or source metadata changes.
 */
export function curationVersion(record: IndexedKnowledge): string {
  return createHash('sha256').update(JSON.stringify([
    record.document.updatedAt, record.document.bytes, record.document.status, record.document.error,
    record.document.category, record.document.tags, record.content,
  ])).digest('hex')
}

/**
 * Validate a draft against its selected template and current, live evidence.
 * Arithmetic checks do not establish that operands, units or policy applicability are authoritative.
 * @param document - current annotated document.
 * @param record - current immutable curation revision, when present.
 * @param settings - approved template and tag vocabulary.
 * @param find - live source lookup, excluding the recycle bin.
 * @returns workflow state and deterministic completion blockers; duplicate candidates are added by the service.
 */
export function validateCuration(
  document: IndexedKnowledge, record: KnowledgeCurationRecord | undefined, settings: KnowledgeCollectionSettings,
  find: (id: KnowledgeId) => IndexedKnowledge | undefined,
): KnowledgeCuration {
  const issues: KnowledgeCurationIssue[] = []
  const calculations: KnowledgeCuration['calculations'][number][] = []
  const issue = (code: string, field: string, message: string): void => { issues.push({ code, field, message }) }
  if (record === undefined) return { id: document.document.id,
    state: document.document.status === 'unparsed' ? 'awaiting_parse' : document.document.status !== 'ready' ? 'unavailable'
      : document.document.kind === 'wiki' && document.document.readOnly ? 'imported'
        : document.document.importedStatus === '已整编' ? 'imported'
          : document.document.kind === 'wiki' ? 'draft' : 'unorganized',
    record: null, issues, calculations, duplicateCandidates: [] }
  if (record.profile !== settings.profile) issue('template_changed', 'profile', 'The collection template changed; save a new organization revision.')
  if (record.rulesVersion !== undefined && record.rulesVersion !== curationRulesVersion(settings)) issue('rules_changed', 'profile', 'Approved library rules changed; organize this document again.')
  if (record.documentVersion !== curationVersion(document)) issue('document_changed', 'document', 'The document changed; organize a new revision.')
  const values = new Map(record.fields.map(field => [field.key, field.value]))
  const fields = curationFields(settings.profile)
  for (const field of fields) {
    const value = values.get(field.key)?.trim() ?? ''
    if (field.required && (value === '' || /^(?:待核(?:实)?|待补|未知|未提供|待定)$/u.test(value))) issue('required_field', field.key, 'A source-grounded value is required.')
    if (value !== '' && field.options !== undefined && !field.options.includes(value)) issue('field_option', field.key, 'The value is outside the template classifications.')
  }
  for (const field of record.fields) if (!fields.some(item => item.key === field.key)) issue('unknown_field', field.key, 'The field is not part of the selected template.')
  for (const tag of document.document.tags) {
    if (settings.tags.length > 0 && !settings.tags.includes(tag)) issue('uncontrolled_tag', 'tags', `Tag is outside the approved vocabulary: ${tag}`)
  }
  if (record.evidence.length === 0) issue('missing_evidence', 'evidence', 'At least one located verbatim source excerpt is required.')
  for (const evidence of record.evidence) {
    const source = find(evidence.id)
    if (source === undefined) { issue('missing_source', 'evidence', `Source is not in the live library: ${evidence.id}`); continue }
    if (source.document.status !== 'ready' || source.document.error !== undefined) issue('source_coverage', 'evidence', `Source extraction or metadata needs verification: ${evidence.id}`)
    const lines = source.content.split('\n')
    if (!Number.isSafeInteger(evidence.line) || !Number.isSafeInteger(evidence.endLine) || evidence.line < 1
      || evidence.endLine < evidence.line || evidence.endLine > lines.length
      || evidence.quote.trim() === '' || !lines.slice(evidence.line - 1, evidence.endLine).join('\n').includes(evidence.quote)) {
      issue('evidence_location', 'evidence', `The excerpt does not match the stated source lines: ${evidence.id}`)
    }
  }
  for (const source of record.sourceVersions) {
    const current = find(source.id)
    if (current === undefined || curationVersion(current) !== source.version) issue('source_changed', 'evidence', `Source changed or was removed: ${source.id}`)
  }
  for (const calculation of record.calculations) {
    const numbers = [...calculation.operands, calculation.expected]
    if (calculation.operands.length === 0 || numbers.some(value => !/^-?\d{1,32}(?:\.\d{1,16})?$/u.test(value)) || calculation.unit.trim() === '') {
      issue('invalid_calculation', 'calculations', `Use plain decimal operands and an explicit unit: ${calculation.label}`)
      continue
    }
    const digits = numbers.reduce((total, value) => total + value.replaceAll(/[-.]/gu, '').length, 0) + 10
    const Exact = Decimal.clone({ precision: digits })
    let actual = new Exact(calculation.operation === 'sum' ? 0 : 1)
    for (const operand of calculation.operands) actual = calculation.operation === 'sum' ? actual.plus(operand) : actual.times(operand)
    const passed = actual.eq(calculation.expected)
    calculations.push({ label: calculation.label, actual: actual.toFixed(),
      expected: calculation.expected, unit: calculation.unit, passed })
    if (!passed) issue('arithmetic_mismatch', 'calculations', `The expected amount does not match the decimal calculation: ${calculation.label}`)
  }
  return { id: document.document.id, state: record.state === 'organized' && issues.length > 0 ? 'draft'
    : record.state === 'reviewed' && issues.length > 0 ? 'pending_review' : record.state,
  record, issues, calculations, duplicateCandidates: [] }
}
