/** Read-only task-log excerpts exclude reasoning blocks and preserve explicit truncation. */
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { KnowledgeIngestion, KnowledgeIngestionLog } from './types.ts'

/**
 * Present a bounded event window without promoting its internal Session into a chat.
 * @param ingestion - current task progress.
 * @param events - one immutable persistence window plus an optional lookahead event.
 * @param offset - requested event offset.
 * @param limit - maximum examined events.
 * @param maxBytes - complete response byte limit, including metadata.
 * @returns readable entries and the first unconsumed event offset.
 */
export function ingestionLog(ingestion: KnowledgeIngestion, events: readonly SessionEvent[], offset: number,
  limit: number, maxBytes: number): KnowledgeIngestionLog {
  const entries: KnowledgeIngestionLog['entries'][number][] = []
  let nextOffset: number | null = events.length > limit ? offset + limit : null
  const page = (): KnowledgeIngestionLog => ({ ingestion, entries, nextOffset })
  const maximum = Math.max(1, Math.floor(maxBytes / 16))
  for (const event of events.slice(0, limit)) {
    let kind: KnowledgeIngestionLog['entries'][number]['kind']
    let text: string
    let name: string | undefined
    switch (event.type) {
      case 'assistant/message':
        text = event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
        if (text === '') continue
        kind = 'message'
        break
      case 'tool/call':
        kind = 'tool'; name = event.data.name; text = event.data.arguments
        break
      case 'tool/result': {
        const result = event.data.message.content[0]
        kind = result.isError ? 'error' : 'result'
        text = result.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
        break
      }
      case 'turn/end':
        kind = event.data.reason.kind === 'completed' ? 'completed' : 'error'
        text = JSON.stringify(event.data.reason)
        break
      default: continue // Other extensible Session events do not contain task-log entries.
    }
    entries.push({ sequence: event.seq, time: event.time, kind, text: text.slice(0, maximum),
      truncated: text.length > maximum, ...(name === undefined ? {} : { name }) })
    if (Buffer.byteLength(JSON.stringify(page())) > maxBytes) {
      entries.pop()
      nextOffset = event.seq
      if (entries.length === 0) throw new Error('Task progress exceeds maxResponseBytes; increase the configured response limit.')
      break
    }
  }
  if (Buffer.byteLength(JSON.stringify(page())) > maxBytes) throw new Error('Task progress exceeds maxResponseBytes.')
  return page()
}
