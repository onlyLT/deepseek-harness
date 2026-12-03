/** CommonMark references and section locations, with Wiki links outside code and link labels. */
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Nodes } from 'mdast'
import { parse as parseYaml } from 'yaml'
import type { KnowledgeLocation, KnowledgeSection } from './types.ts'

/** A written reference and its original document line. */
export interface KnowledgeReference {
  readonly target: string
  readonly line: number
  readonly invalid?: boolean
}

/**
 * Preserve source line numbering while excluding YAML properties from Markdown parsing.
 * @param content - original document text.
 * @returns Markdown body with property lines replaced by empty lines.
 */
export function markdownBody(content: string): string {
  return content.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u,
    value => '\n'.repeat(value.split('\n').length - 1))
}

/**
 * Parse balanced Markdown destinations and Wiki targets without treating code as references.
 * @param content - Markdown including optional YAML properties.
 * @returns written local or external references; resolution and access checks belong to the index.
 */
export function knowledgeReferences(content: string): readonly KnowledgeReference[] {
  const output: KnowledgeReference[] = []
  const tree = fromMarkdown(markdownBody(content))
  const definitions = new Map<string, string>()
  for (const node of tree.children) if (node.type === 'definition') definitions.set(node.identifier.toLowerCase(), node.url)
  function wiki(value: string, line: number): void {
    for (const match of value.matchAll(/!?\[\[([^\]\n]+)\]\]/gu)) {
      output.push({ target: (match[1] ?? '').split('|', 1)[0] ?? '', line: line + value.slice(0, match.index).split('\n').length - 1 })
    }
    if (value.includes('[[') && !value.includes(']]')) output.push({ target: value.slice(0, 160), line, invalid: true })
  }
  function visit(node: Nodes): void {
    const line = node.position?.start.line ?? 1
    if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'html' || node.type === 'definition') return
    if (node.type === 'link' || node.type === 'image') { output.push({ target: node.url, line }); return }
    if (node.type === 'linkReference' || node.type === 'imageReference') {
      const target = definitions.get(node.identifier.toLowerCase())
      output.push({ target: target ?? node.identifier, line, ...(target === undefined ? { invalid: true } : {}) })
      return
    }
    if (node.type === 'text') {
      wiki(node.value, line)
      if (/\[[^\n]*\]\(/u.test(node.value)) output.push({ target: node.value.slice(0, 160), line, invalid: true })
    }
    if ('children' in node) for (const child of node.children) visit(child)
  }
  visit(tree)
  const properties = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content)?.[1]
  if (properties !== undefined) {
    try {
      const parsed: unknown = parseYaml(properties)
      if (typeof parsed === 'object' && parsed !== null) {
        const record = parsed as Record<string, unknown>
        for (const field of ['来源', '原文']) {
          const value = record[field]
          const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
          for (const target of values) {
            if (target.includes('[[')) wiki(target, 1)
            else output.push({ target, line: 1 })
          }
        }
      }
    } catch (_error) {
      // Invalid properties already have an indexing diagnostic; body references remain usable.
    }
  }
  return output
}

/**
 * Locate Markdown headings without including code or YAML property keys.
 * @param content - indexed document text.
 * @returns headings with one-based lines and zero-based character offsets.
 */
export function knowledgeSections(content: string): readonly KnowledgeSection[] {
  const body = markdownBody(content)
  const tree = fromMarkdown(body)
  const originalLines = content.split('\n')
  const offsets = [0]
  for (const line of originalLines) offsets.push((offsets.at(-1) ?? 0) + line.length + 1)
  function text(node: Nodes): string {
    if ('value' in node && typeof node.value === 'string') return node.value
    return 'children' in node ? node.children.map(text).join('') : ''
  }
  return tree.children.filter(node => node.type === 'heading').map(node => ({ heading: text(node), level: node.depth,
    line: node.position?.start.line ?? 1, offset: offsets[(node.position?.start.line ?? 1) - 1] ?? 0 }))
}

/**
 * Return source coordinates and a short unmodified context around an indexed character offset.
 * @param content - full indexed text.
 * @param offset - zero-based matched character position.
 * @param length - matched character count.
 * @returns one-based line and column, containing heading and PDF page when present.
 */
export function knowledgeLocation(content: string, offset: number, length: number): KnowledgeLocation {
  const before = content.slice(0, offset)
  const line = before.split('\n').length
  const headings = [...before.matchAll(/^#{1,6}\s+(.+)$/gmu)]
  const heading = headings.at(-1)?.[1]?.trim()
  const pages = [...before.matchAll(/^## Page (\d+)$/gmu)]
  const page = pages.at(-1)?.[1]
  return { line, endLine: line + content.slice(offset, offset + length).split('\n').length - 1,
    column: offset - before.lastIndexOf('\n'), excerpt: content.slice(Math.max(0, offset - 70), offset + Math.min(Math.max(length, 1), 240) + 180),
    ...(heading === undefined ? {} : { heading }), ...(page === undefined ? {} : { page: Number(page) }) }
}
