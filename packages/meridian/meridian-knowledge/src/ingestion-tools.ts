/** Agent-scoped input and output for organization of one source. */
import type { Context } from '@deepseek-ai/cordis'
import { AttachmentId, type AttachmentStore } from '@deepseek-ai/dsh-attachment'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { unsupportedAmount } from './amount-evidence.ts'
import type { VisualSource } from './extract.ts'

/** Wiki draft published by the ingestion owner after a successful Agent turn. */
export interface UploadWikiDraft {
  title: string
  content: string
}

/** Evidence and staged writes owned by a single organization task. */
export interface UploadIngestion {
  readonly publishWiki: boolean
  readonly curateSource: boolean
  readonly text: string
  readonly windows: Map<number, number>
  readonly visual?: {
    readonly source: VisualSource
    readonly store: AttachmentStore
    readonly seen: Set<number>
  }
  completed: boolean
  draftRevision?: string
  wiki?: UploadWikiDraft
}

/**
 * Accept only windows actually returned from the same immutable text snapshot.
 * @param task - source and received windows for this interval.
 * @param offset - zero-based character offset of the response.
 * @param content - text returned by the read tool.
 */
export function trackUploadRead(task: UploadIngestion, offset: number, content: string): void {
  if (content.length === 0 || offset < 0 || !Number.isSafeInteger(offset) || !task.text.startsWith(content, offset)) return
  task.windows.set(offset, Math.max(task.windows.get(offset) ?? 0, offset + content.length))
}

/**
 * Require complete non-whitespace text coverage before accepting an automatic summary.
 * @param task - source and read windows of the current interval.
 * @param draft - proposed summary, including its title.
 */
export function validateUploadWiki(task: UploadIngestion, draft: UploadWikiDraft): void {
  let end = 0
  for (const [start, stop] of [...task.windows].sort(([a], [b]) => a - b)) {
    if (start > end && task.text.slice(end, start).trim() !== '') break
    end = Math.max(end, stop)
  }
  if (task.text.slice(end).trim() !== '') {
    throw new Error(`Read the remaining source text with knowledge_read at offset ${end} before saving the Wiki.`)
  }
  if (task.visual !== undefined) {
    if (task.visual.source.pages.some(page => !task.visual?.seen.has(page))) throw new Error('Read each listed visual page before saving the Wiki draft.')
    return
  }
  const missing = unsupportedAmount(draft.title + '\n' + draft.content, [task.text])
  if (missing !== undefined) throw new Error(`The selected source does not support this Wiki amount or unit: ${missing}`)
}

/**
 * Register tools visible only to the Agent organizing the selected source.
 * @param ctx - Agent context carrying the restricted tool runtime.
 * @param ingestion - current task input and staged output.
 * @param maxCharacters - maximum characters in the Wiki body.
 * @returns tool names to admit in the current Agent.
 */
export function registerUploadIngestionTools(ctx: Context, ingestion: UploadIngestion, maxCharacters: number): string[] {
  const allowed: string[] = []
  const visual = ingestion.visual
  if (ingestion.publishWiki) {
    allowed.push('knowledge_save_upload_wiki')
    ctx.effect(() => ctx.tools.register(defineTool({
      name: 'knowledge_save_upload_wiki',
      description: 'Stage a complete Markdown Wiki page for the current source. The library publishes it with a source citation when the organization turn succeeds. Cite page or line locations and state unresolved points. For image evidence, distinguish model recognition from verified text.',
      parameters: {
        title: { type: 'string', required: true, description: 'A title that identifies the document and its subject.' },
        content: { type: 'string', required: true, description: 'Complete Markdown using only supported source facts.' },
      },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { staged: { type: 'boolean', required: true } } },
        render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }],
      },
      execute({ title, content }, exec) {
        exec.signal.throwIfAborted()
        const draft = { title: title.trim(), content: content.trim() }
        if (draft.title === '' || draft.title.length > 500 || draft.content === '' || draft.content.length > maxCharacters) {
          throw new Error('Wiki title or content is empty or exceeds the configured length limit.')
        }
        validateUploadWiki(ingestion, draft)
        ingestion.wiki = draft
        return Promise.resolve({ staged: true })
      },
      presentCall: ({ title }) => ({ card: 'generic', title: 'Stage upload Wiki', kind: 'other', rawInput: title }),
    })))
  }
  if (visual !== undefined) {
    allowed.push('knowledge_read_upload_image')
    ctx.effect(() => ctx.tools.register(defineTool({
      name: 'knowledge_read_upload_image',
      description: 'Read one image or scanned page of the current source. The valid one-based page numbers are listed in the organization request.',
      parameters: { page: { type: 'integer', required: true, description: 'Page number listed in the request.' } },
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            attachmentId: { type: 'string', required: true },
            mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], required: true },
            bytes: { type: 'integer', required: true },
            width: { type: 'integer', required: true },
            height: { type: 'integer', required: true },
            name: { type: 'string' },
            originalDimensions: { type: 'object', additionalProperties: false, properties: {
              width: { type: 'integer', required: true }, height: { type: 'integer', required: true },
            } },
          },
        },
        render: ({ page }, result) => [{ type: 'text', text: `Source image, page ${page}.` },
          { type: 'image', attachment: { ...result, attachmentId: AttachmentId(result.attachmentId) } }],
      },
      async execute({ page }, exec) {
        if (!visual.source.pages.includes(page)) throw new Error('The requested image is outside the source page list.')
        const input = await visual.source.image(page, exec.signal)
        const [ref] = await visual.store.saveImages([input])
        exec.signal.throwIfAborted()
        if (ref === undefined) throw new Error('The attachment provider returned no image reference.')
        visual.seen.add(page)
        return ref
      },
      presentCall: ({ page }) => ({ card: 'generic', title: 'Read upload image', kind: 'read', rawInput: String(page) }),
    })))
  }
  return allowed
}
