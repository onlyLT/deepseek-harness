/**
 * Form values to the first user message of a card run: `{{key}}` placeholders
 * are replaced, the skill gesture line leads, and the output contract trails.
 * @module @deepseek-ai/dsh-meridian-cards/assemble
 */

import type { CardDef, CardField } from './types.ts'

/** Field values keyed by field key; `files` fields carry one path per upload. */
export type CardValues = Readonly<Record<string, string | readonly string[]>>

/** Text the prompt appends after the template when the card carries an output contract. */
export const CONTRACT_PREAMBLE = '完成任务后，必须把结构化结果写入 output/result.json，符合以下 JSON Schema：'

/** Closing line of the contract tail. */
export const CONTRACT_POSTAMBLE = '所有产出文件写入 output/ 目录。'

const PLACEHOLDER = /\{\{(\w+)\}\}/gu

/** Whether one value carries nothing to interpolate. */
function isEmpty(value: string | readonly string[]): boolean {
  return value.length === 0
}

/** Render one field's value; throws for an empty required field. */
function renderField(field: CardField, value: string | readonly string[] | undefined): string {
  if (value === undefined || isEmpty(value)) {
    if (field.required) throw new Error(`必填字段缺失：${field.label}（${field.key}）`)
    return ''
  }
  return typeof value === 'string' ? value : value.join('\n')
}

/**
 * Build the user message that starts one run of `card`.
 * @param card - the validated card.
 * @param values - field values keyed by field key.
 * @returns `/<card.id>` on its own line, the interpolated template, and the contract tail when the card has one.
 * @throws {Error} when the template names a key absent from `card.fields`, or a required field is empty.
 */
export function assemblePrompt(card: CardDef, values: CardValues): string {
  const fields = new Map(card.fields.map(field => [field.key, field]))
  const body = card.promptTemplate.replace(PLACEHOLDER, (_match, key: string) => {
    const field = fields.get(key)
    if (field === undefined) throw new Error(`模板中出现未知字段 {{${key}}}，card.fields 中没有对应定义`)
    return renderField(field, values[key])
  })
  const contract = card.outputContract
  const tail = contract === undefined
    ? ''
    : `\n\n${CONTRACT_PREAMBLE}\n${JSON.stringify(contract, null, 2)}\n${CONTRACT_POSTAMBLE}`
  return `/${card.id}\n${body}${tail}`
}
