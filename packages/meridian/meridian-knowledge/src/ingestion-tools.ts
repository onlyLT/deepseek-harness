/** Agent-scoped input and output for organization of one source. */
import type { Context } from '@deepseek-ai/cordis'
import { AttachmentId, type AttachmentStore } from '@deepseek-ai/dsh-attachment'
import { defineTool } from '@deepseek-ai/dsh-tools'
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
  readonly readSource: boolean
  readonly visual?: {
    readonly source: VisualSource
    readonly store: AttachmentStore
    readonly seen: Set<number>
  }
  completed: boolean
  draftSaved: boolean
  sourceRead: boolean
  wiki?: UploadWikiDraft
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
    ctx.tools.register(defineTool({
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
        if (ingestion.readSource && !ingestion.sourceRead) throw new Error('Read the selected source text before saving the Wiki draft.')
        if (visual !== undefined && visual.source.pages.some(page => !visual.seen.has(page))) {
          throw new Error('Read each listed visual page before saving the Wiki draft.')
        }
        ingestion.wiki = draft
        return Promise.resolve({ staged: true })
      },
      presentCall: ({ title }) => ({ card: 'generic', title: 'Stage upload Wiki', kind: 'other', rawInput: title }),
    }))
  }
  if (visual !== undefined) {
    allowed.push('knowledge_read_upload_image')
    ctx.tools.register(defineTool({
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
    }))
  }
  return allowed
}
