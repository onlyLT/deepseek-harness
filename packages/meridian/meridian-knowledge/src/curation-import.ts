/** Read-only template prefills from existing Wiki properties and sections; no review is inferred. */
import { parse, stringify } from 'yaml'
import { knowledgeSections } from './markdown.ts'
import type { IndexedKnowledge } from './library-index.ts'
import type { KnowledgeProfile } from './types.ts'

const aliases: Readonly<Record<string, readonly string[]>> = {
  documentNumber: ['文号'], issuer: ['发文机关'], issueDate: ['发文日期'], validity: ['效力状态'], documentType: ['类型'],
  budgetClauses: ['预算相关条款'], sourceLocation: ['原文位置', '原文'], projectCode: ['项目编码', '项目代码'],
  authorityAmount: ['权威审定金额', '审定金额'], overview: ['项目概况', '项目简介'], performanceTargets: ['绩效目标'],
  performanceIndicators: ['绩效指标'], policyBasis: ['政策依据', '关联政策'], standardCode: ['标准编码'], value: ['标准值', '支出标准'],
  unit: ['单位', '计量单位'], conditions: ['适用条件', '适用范围'], exclusions: ['排除条件'], reviewUse: ['评审应用状态'],
  unitName: ['单位名称', '部门名称'], responsibilities: ['主要职责', '职责条目', '职责'], sourceLevel: ['来源级别', '层级'],
  summary: ['要点', '摘要', '概述'], scope: ['适用范围'],
}

/**
 * Project existing properties and section text into editable template defaults. Saving and reviewing require separate operations.
 * @param document - admitted source text, preserving original lines.
 * @param profile - selected template for fallback summary selection.
 * @returns source-backed defaults, using sections alone when metadata is invalid.
 */
export function importedCurationFields(document: IndexedKnowledge, profile: KnowledgeProfile): readonly { key: string; value: string }[] {
  let parsed: unknown
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(document.content)?.[1]
  if (header !== undefined) {
    try {
      parsed = parse(header)
    } catch (_invalidMetadata) {
      // The index reports invalid metadata; section text remains available.
    }
  }
  const properties = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? parsed as Record<string, unknown> : {}
  const sections = knowledgeSections(document.content)
  const lines = document.content.split('\n')
  const fields: { key: string; value: string }[] = []
  for (const [key, labels] of Object.entries(aliases)) {
    const names = [key, ...labels]
    const property = names.map(name => properties[name]).find(value => value !== undefined && value !== null && value !== '')
    let value = property === undefined ? '' : typeof property === 'string' ? property : stringify(property).trim()
    if (value === '') {
      const section = sections.find(item => names.includes(item.heading.replace(/^[\d.、\s]+/u, '').trim()))
      if (section !== undefined) {
        const end = sections.find(item => item.line > section.line && item.level <= section.level)?.line ?? lines.length + 1
        value = lines.slice(section.line, end - 1).join('\n').trim()
      }
    }
    if (value !== '') fields.push({ key, value })
  }
  if (profile === 'general' && !fields.some(field => field.key === 'summary')) {
    const summary = document.document.excerpt
    if (summary !== '') fields.push({ key: 'summary', value: summary })
  }
  return fields
}
