/** Authenticated downloads of indexed originals and Wiki pages. */
import { open } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { KnowledgeId } from './types.ts'
import type {} from './index.ts'

/** Connection owns browser authentication and Host/Origin validation. */
export const inject = ['connection', 'meridianKnowledge']

/** Safe file lookup owned by the knowledge service. */
export interface KnowledgeSourceResolver {
  /**
   * Resolve an indexed identity, rejecting paths outside configured and managed roots.
   * @param id - indexed document identity.
   * @returns the checked local file and its display name.
   */
  sourceFile(id: KnowledgeId): Promise<{ readonly path: string; readonly name: string; readonly bytes: number }>
}

/**
 * Register a source download route behind the shared authenticated API.
 * @param ctx - Host plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/knowledge/source',
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: request => downloadSource(ctx.meridianKnowledge, request),
  }), 'meridian-knowledge: source downloads')
}

/**
 * Stream an indexed file as an attachment; request parameters never name filesystem paths.
 * @param service - trusted indexed-file resolver.
 * @param request - request already admitted by Connection.
 * @returns a streamed attachment or a response without local path details.
 */
export async function downloadSource(service: KnowledgeSourceResolver, request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
  }
  const id = new URL(request.url).searchParams.get('id')
  if (id === null || id.length === 0 || id.length > 512) {
    return new Response('document id is required', { status: 400 })
  }
  request.signal.throwIfAborted()
  let source: Awaited<ReturnType<KnowledgeSourceResolver['sourceFile']>>
  try {
    source = await service.sourceFile(brandString<KnowledgeId>(id))
  } catch (error) {
    if (request.signal.aborted) throw error
    return new Response('document is unavailable', { status: 404 })
  }
  const file = await open(source.path, 'r')
  try {
    request.signal.throwIfAborted()
    const stat = await file.stat()
    if (!stat.isFile()) {
      await file.close()
      return new Response('document is unavailable', { status: 404 })
    }
    const headers = {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(source.name).replace(/['()*]/gu, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      'content-length': String(stat.size),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    }
    if (request.method === 'HEAD') {
      await file.close()
      return new Response(null, { headers })
    }
    const stream = file.createReadStream({ autoClose: true, signal: request.signal })
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { headers })
  } catch (error) {
    await file.close()
    throw error
  }
}
