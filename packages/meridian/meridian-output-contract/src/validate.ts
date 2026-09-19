/**
 * Hand-rolled JSON Schema subset that checks a card run's `output/result.json`
 * against the card's `outputContract`. The subset is the one meridian card
 * authors write by hand: `type` of `object` (`properties`, `required`, extra
 * keys allowed), `array` (`items`), `string`, `number`, `integer`, `boolean`,
 * `null`, plus scalar `enum`, nested to any depth. A node with an absent or
 * unknown `type` asserts nothing beyond its `enum`. Every violation is
 * collected, so one corrective message can name them all.
 * @module @deepseek-ai/dsh-meridian-output-contract/validate
 */

/** Outcome of one contract check: `ok`, or every violation in walk order. */
export type ValidationResult = { readonly ok: true } | { readonly ok: false; readonly errors: readonly string[] }

/** Whether a value is a plain JSON object (not an array, not `null`). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The type keyword's violation for one value, or `undefined` when the value
 * satisfies it or the keyword is absent or unknown.
 */
function typeMismatch(type: unknown, value: unknown): string | undefined {
  switch (type) {
    case 'object': return isRecord(value) ? undefined : 'expected object'
    case 'array': return Array.isArray(value) ? undefined : 'expected array'
    case 'string': return typeof value === 'string' ? undefined : 'expected string'
    case 'number': return typeof value === 'number' && Number.isFinite(value) ? undefined : 'expected number'
    case 'integer': return Number.isInteger(value) ? undefined : 'expected integer'
    case 'boolean': return typeof value === 'boolean' ? undefined : 'expected boolean'
    case 'null': return value === null ? undefined : 'expected null'
    default: return undefined
  }
}

/** Append every violation of `schema` at `value` to `errors`, prefixed by `path`. */
function walk(schema: unknown, value: unknown, path: string, errors: string[]): void {
  if (!isRecord(schema)) return
  const mismatch = typeMismatch(schema.type, value)
  if (mismatch !== undefined) {
    errors.push(`${path}: ${mismatch}`)
    return
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(candidate => candidate === value)) {
    errors.push(`${path}: expected one of ${schema.enum.map(candidate => JSON.stringify(candidate)).join(', ')}`)
    return
  }
  if (isRecord(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === 'string' && !(key in value)) errors.push(`${path}: missing required property "${key}"`)
      }
    }
    if (isRecord(schema.properties)) {
      for (const [key, property] of Object.entries(schema.properties)) {
        if (key in value) walk(property, value[key], `${path}.${key}`, errors)
      }
    }
    return
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    value.forEach((item, index) => { walk(schema.items, item, `${path}[${index}]`, errors) })
  }
}

/**
 * Check a parsed `output/result.json` value against a card's output contract.
 * @param contract - the card's JSON Schema subset; keywords outside the subset are ignored.
 * @param value - the parsed JSON value to check.
 * @returns `{ ok: true }`, or every violation as `<json-path>: <problem>` lines such as
 * `$.核减率: expected number` or `$: missing required property "项目名称"`.
 */
export function validateResult(contract: Readonly<Record<string, unknown>>, value: unknown): ValidationResult {
  const errors: string[] = []
  walk(contract, value, '$', errors)
  return errors.length === 0 ? { ok: true } : { ok: false, errors }
}
