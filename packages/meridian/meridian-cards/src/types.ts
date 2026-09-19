/**
 * Client-safe card and run vocabulary shared by the Host service, the browser
 * UI, and the output-contract plugin. Everything here is plain JSON data.
 * @module @deepseek-ai/dsh-meridian-cards/types
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Lossless JSON, declared here so the Remote codec owns the recursion. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

/** A JSON object, the shape of an output contract. */
export type JsonObject = { [key: string]: JsonValue }

/** Input control kinds a card form can render. */
export type CardFieldType = 'file' | 'files' | 'text' | 'textarea' | 'select' | 'dir'

/** One form field of a card. */
export interface CardField {
  /** Template key interpolated as `{{key}}`; `^[A-Za-z_][A-Za-z0-9_]*$`. */
  readonly key: string
  readonly label: string
  readonly type: CardFieldType
  readonly required: boolean
  /** Choices for `select` fields. */
  readonly options?: readonly string[] | undefined
  readonly default?: string | undefined
  readonly placeholder?: string | undefined
}

/** Fields lifted out of `result.json` for later dashboards; carried through unchanged in this phase. */
export interface MetricsMapping {
  readonly numeric: readonly { readonly key: string; readonly label: string }[]
  readonly category: readonly { readonly key: string; readonly label: string }[]
}

/** One card definition as stored in `<card>/card.json`. */
export interface CardDef {
  /** Folder name; `^[a-z0-9]+(?:-[a-z0-9]+)*$`, doubles as the skill name the prompt invokes. */
  readonly id: string
  readonly title: string
  readonly description: string
  /** Emoji or short glyph shown in the card list. */
  readonly icon: string
  readonly recommendedTier?: string | undefined
  /** Only `form` cards exist in this phase. */
  readonly kind: 'form'
  readonly fields: readonly CardField[]
  /** `{{key}}` placeholders are replaced by field values. */
  readonly promptTemplate: string
  /** JSON Schema subset `output/result.json` must satisfy; absent means no contract. */
  readonly outputContract?: JsonObject | undefined
  readonly metricsMapping?: MetricsMapping | undefined
}

/** Card list row: the definition minus the prompt template. */
export type CardSummary = Omit<CardDef, 'promptTemplate' | 'outputContract' | 'metricsMapping'> & {
  /** Whether the card carries an output contract. */
  readonly hasContract: boolean
}

/** Terminal and live run states. */
export type RunStatus =
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'incomplete-output'

/** Durable sidecar record of one card run. */
export interface RunRecord {
  readonly runId: string
  readonly cardId: string
  readonly cardTitle: string
  readonly sessionId: SessionId
  /** Absolute per-run working directory holding `inputs/` and `output/`. */
  readonly cwd: string
  readonly status: RunStatus
  /** The card's output contract snapshot at run time; absent means no contract. */
  readonly contract?: JsonObject | undefined
  /** Corrective retries already issued by the output-contract plugin. */
  readonly attempts: number
  /** ISO-8601 timestamps. */
  readonly createdAt: string
  readonly endedAt?: string | undefined
  /** Human-readable failure summary. */
  readonly error?: string | undefined
}

/** One uploaded file for a `file`/`files` field, base64 encoded. */
export interface RunFileInput {
  readonly fieldKey: string
  /** Display name; sanitized to a leaf name on the Host. */
  readonly name: string
  /** Canonical base64 of the file bytes. */
  readonly data: string
}

/** Request to start one card run. */
export interface RunCardRequest {
  readonly cardId: string
  /** Text-like field values keyed by field key; `files` fields may be string arrays. */
  readonly values: Readonly<Record<string, string | readonly string[]>>
  /** Uploaded files; their names replace the matching field values as `inputs/<name>`. */
  readonly files: readonly RunFileInput[]
}

/** Identity of the run and the Session that executes it. */
export interface RunCardValue {
  readonly runId: string
  readonly sessionId: SessionId
}
