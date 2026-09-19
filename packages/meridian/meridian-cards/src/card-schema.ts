/**
 * `card.json` validation: one parsed JSON document becomes a {@link CardDef}
 * or a readable error naming the offending path.
 * @module @deepseek-ai/dsh-meridian-cards/card-schema
 */

import { z } from 'zod'
import { jsonObject } from './domain.ts'
import type { CardDef, CardSummary } from './types.ts'

/** Folder-name identity shared by the card and the skill it invokes. */
export const CARD_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** Template placeholder key: `{{key}}` is a `\w+` word. */
export const FIELD_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u

const cardFieldTypes = ['file', 'files', 'text', 'textarea', 'select', 'dir'] as const

const metricsEntry = z.object({ key: z.string().min(1), label: z.string().min(1) })

const cardField = z.object({
  key: z.string().regex(FIELD_KEY_PATTERN, 'key 必须匹配 ^[A-Za-z_][A-Za-z0-9_]*$'),
  label: z.string().min(1),
  type: z.enum(cardFieldTypes),
  required: z.boolean(),
  options: z.array(z.string()).nonempty().optional(),
  default: z.string().optional(),
  placeholder: z.string().optional(),
}).refine(field => field.type !== 'select' || field.options !== undefined, {
  message: 'select 字段必须提供非空 options',
  path: ['options'],
})

const cardDef = z.object({
  id: z.string().regex(CARD_ID_PATTERN, 'id 必须匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  title: z.string().min(1),
  description: z.string(),
  icon: z.string(),
  recommendedTier: z.string().optional(),
  kind: z.literal('form'),
  fields: z.array(cardField),
  promptTemplate: z.string().min(1),
  outputContract: jsonObject.optional(),
  metricsMapping: z.object({
    numeric: z.array(metricsEntry),
    category: z.array(metricsEntry),
  }).optional(),
})

/** Render one zod issue as `path: message`. */
function describeIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.map(segment => String(segment)).join('.')
  return path.length === 0 ? issue.message : `${path}: ${issue.message}`
}

/**
 * Validate one parsed `card.json` document.
 * @param value - the parsed JSON.
 * @returns the validated card definition.
 * @throws {Error} with every violation listed as `path: message`, joined by `; `.
 */
export function parseCardDef(value: unknown): CardDef {
  const result = cardDef.safeParse(value)
  if (!result.success) throw new Error(`card.json 无效：${result.error.issues.map(describeIssue).join('; ')}`)
  const parsed = result.data
  return {
    id: parsed.id,
    title: parsed.title,
    description: parsed.description,
    icon: parsed.icon,
    ...parsed.recommendedTier === undefined ? {} : { recommendedTier: parsed.recommendedTier },
    kind: parsed.kind,
    fields: parsed.fields.map(field => ({
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
      ...field.options === undefined ? {} : { options: field.options },
      ...field.default === undefined ? {} : { default: field.default },
      ...field.placeholder === undefined ? {} : { placeholder: field.placeholder },
    })),
    promptTemplate: parsed.promptTemplate,
    ...parsed.outputContract === undefined ? {} : { outputContract: parsed.outputContract },
    ...parsed.metricsMapping === undefined ? {} : { metricsMapping: parsed.metricsMapping },
  }
}

/**
 * Project one card to its list row.
 * @param card - the validated card.
 * @returns the card without its template, contract, and metrics mapping, plus `hasContract`.
 */
export function cardSummary(card: CardDef): CardSummary {
  const { promptTemplate: _template, outputContract, metricsMapping: _metrics, ...rest } = card
  return { ...rest, hasContract: outputContract !== undefined }
}
