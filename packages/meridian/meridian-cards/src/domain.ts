/**
 * The `meridian_runs` storage domain: one `runs` table of {@link RunRecord}
 * sidecar rows keyed by run id. Owned here; the output-contract plugin opens
 * the same spec to update statuses.
 * @module @deepseek-ai/dsh-meridian-cards/domain
 */

import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { JsonObject, JsonValue, RunRecord, RunStatus } from './types.ts'

/** Lossless JSON at the durable and wire boundaries. */
export const jsonValue: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number(), z.string(), z.array(jsonValue), z.record(z.string(), jsonValue),
]))

/** A JSON object schema, the shape of an output contract. */
export const jsonObject: z.ZodType<JsonObject> = z.record(z.string(), jsonValue)

/** Every run status value, for validation and UI ordering. */
export const RUN_STATUSES = [
  'running', 'succeeded', 'failed', 'cancelled', 'interrupted', 'incomplete-output',
] as const satisfies readonly RunStatus[]

/** Durable shape of one run record. */
export const runRecord = z.object({
  runId: z.string().min(1),
  cardId: z.string().min(1),
  cardTitle: z.string(),
  sessionId: z.string().min(1).transform(value => brandString<SessionId>(value)),
  cwd: z.string().min(1),
  status: z.enum(RUN_STATUSES),
  contract: jsonObject.optional(),
  attempts: z.number().int().min(0),
  createdAt: z.string(),
  endedAt: z.string().optional(),
  error: z.string().optional(),
})

/** The zod output, structurally identical to the shared {@link RunRecord}. */
export type StoredRunRecord = z.infer<typeof runRecord>
const _assertRecord: RunRecord = undefined as unknown as StoredRunRecord
void _assertRecord

/** The runs domain spec opened by both meridian plugins. */
export const meridianRunsDomainSpec = defineDomain({
  name: 'meridian_runs',
  version: 1,
  tables: { runs: domainTable<string, StoredRunRecord>(runRecord) },
})
