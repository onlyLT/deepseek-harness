/** Compare explicit Chinese currency amounts, rates and percentages with quoted evidence. */
import Decimal from 'decimal.js'
import type { KnowledgeCalculation } from './types.ts'

interface Amount {
  readonly literal: string
  readonly number: string
  readonly value: string
  readonly basis: string
}

const scale = new Map([['亿元', 8], ['千万元', 7], ['百万元', 6], ['万元', 4], ['千元', 3], ['元', 0]])
const numberPattern = /(?<![\d.])[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/gu
const unitPattern = /^[ \t]*(?:[,|][ \t]*)?(千万元|百万元|亿元|万元|千元|元|%)/u
const beforeRate = /((?:每(?:人|间|户|晚|日|天|夜|月|年|次|辆|亩|小时)){1,2}|人均|日均)(?:限额|标准|补助|补贴|为|不超过|人民币|¥| ){0,5}$/u
const dimension = /(?:人|间|户|晚|日|天|夜|月|年|次|辆|亩|小时|公里|平方米|台|个|套|场|件|份|项|张|床|吨|批|所)(?:[·/每 ]?(?:日|天|夜|晚|年|月|次|小时|公里))?/u
const afterRate = new RegExp(String.raw`^[ \t]*(?:/|每)[ \t]*\(?(${dimension.source}|[\p{L}\d]+)`, 'u')
const quantity = new RegExp('^' + dimension.source, 'u')

function normalize(text: string): string {
  return text.normalize('NFKC').replaceAll('**', '').replaceAll('−', '-')
}

function amounts(input: string): Amount[] {
  const text = normalize(input)
  const result: Amount[] = []
  for (const match of text.matchAll(numberPattern)) {
    const start = match.index
    const end = start + match[0].length
    const prefix = text.slice(Math.max(0, start - 32), start)
    const unit = unitPattern.exec(text.slice(end))
    const symbol = unit?.[1] ?? (/(?:¥|人民币)\s*$/u.test(prefix) ? '元' : undefined)
    if (symbol === undefined) continue
    const after = end + (unit?.[0].length ?? 0)
    const suffix = afterRate.exec(text.slice(after))
    const basis = suffix?.[1] ?? beforeRate.exec(prefix)?.[1] ?? ''
    const literal = text.slice(start, after + (suffix?.[0].length ?? 0))
    // Construct the scaled decimal directly. Arithmetic with a shared precision can round long amounts.
    const value = new Decimal(match[0].replaceAll(',', '') + 'e' + String(scale.get(symbol) ?? 0)).toString()
    result.push({ literal, number: match[0], value: value + (symbol === '%' ? '%' : '元'),
      basis: basis.replaceAll(/[每均·/ ]/gu, '').replaceAll('日', '天').replaceAll('晚', '夜') })
  }
  return result
}

/**
 * Prevent excerpts starting or ending inside a number from supplying a different amount.
 * @param source - source text containing the excerpt.
 * @param start - offset of the exact occurrence being checked.
 * @param quote - excerpt as provided by the caller.
 * @returns whether the excerpt preserves its first and last number.
 */
export function wholeFigures(source: string, start: number, quote: string): boolean {
  const prefix = normalize(source.slice(Math.max(0, start - 2), start))
  const suffix = normalize(source.slice(start + quote.length, start + quote.length + 2))
  return !(/^\d/u.test(normalize(quote.slice(0, 1))) && /(?:\d[.,]?|[-+])$/u.test(prefix))
    && !(/\d$/u.test(normalize(quote.slice(-1))) && /^[.,]?\d/u.test(suffix))
}

/**
 * Check explicit currency and percentage claims against the supplied excerpts.
 * @param text - generated text, excluding any generated source appendix.
 * @param quotes - excerpts available to support this claim.
 * @returns the first unsupported amount, or undefined when the text has no unmatched amounts.
 */
export function unsupportedAmount(text: string, quotes: readonly string[]): string | undefined {
  const claims = amounts(text)
  if (claims.length === 0) return undefined
  const supported = new Set<string>()
  for (const quote of quotes) {
    for (const { value, basis } of amounts(quote)) {
      supported.add(value)
      supported.add(value + basis)
      // Prose can shorten “每人每日” to “每日”. Structured standard fields require the full basis.
      if (/^[人间户辆][天夜年月次]$/u.test(basis)) supported.add(value + basis.slice(1))
    }
  }
  return claims.find(claim => !supported.has(claim.value + claim.basis))?.literal
}

/**
 * Validate the declared unit even when the standard value is a separate bare number.
 * @param value - value reported by the draft.
 * @param unit - unit stated separately by the same draft.
 * @param quotes - quoted evidence and verified calculation results.
 * @returns whether the explicit numbers are supported under the stated unit.
 */
export function supportedStandard(value: string, unit: string, quotes: readonly string[]): boolean {
  const normalizedUnit = normalize(unit.trim())
  const numbers = [...normalize(value).matchAll(numberPattern)]
  if (numbers.length === 0) return true
  if (amounts('1' + normalizedUnit).length === 0) {
    return quotes.some((quote) => {
      const text = normalize(quote)
      const values = new Set(text.match(numberPattern))
      return text.includes(normalizedUnit) && numbers.every(match => values.has(match[0]))
    })
  }
  const direct = amounts(value)
  const claims = direct.length ? direct.map(amount => amount.number) : numbers.map(match => match[0])
  const candidates = quotes.flatMap(amounts)
  return claims.every((number) => {
    const claim = amounts(number + normalizedUnit)[0]
    return claim !== undefined && candidates.some(item => item.value === claim.value && item.basis === claim.basis)
  })
}

function factorsIn(text: string): { value: string; unit: string }[] {
  const factors: { value: string; unit: string }[] = []
  for (const match of text.matchAll(numberPattern)) {
    const after = text.slice(match.index + match[0].length).trimStart()
    const before = text.slice(Math.max(0, match.index - 10), match.index).trimEnd()
    if (unitPattern.test(after) || /(?:¥|人民币)$/u.test(before)) continue
    const count = quantity.exec(after)?.[0]
    // A bare document number, year or article number is not a cited quantity.
    if (count === '年' && /^\d{4}$/u.test(match[0])) continue
    if (!count) {
      if (!/[×*]$/u.test(before) && !/^[×*]/u.test(after) && !/(?:数量|倍数)[:为]?$/u.test(before)) continue
    }
    factors.push({ value: new Decimal(match[0].replaceAll(',', '')).toString(),
      unit: (count ?? '').replaceAll('日', '天').replaceAll('晚', '夜') })
  }
  return factors
}

/**
 * Match each decimal operand to a quoted figure before using the result in a fiscal field.
 * @param calculation - arithmetically valid sum or product.
 * @param quotes - exact source excerpts, excluding other calculated results.
 * @returns whether the operands occur in evidence with a matching monetary unit.
 */
export function supportedCalculation(calculation: KnowledgeCalculation, quotes: readonly string[]): boolean {
  const sources = [...new Set(quotes)].map(normalize)
  const candidates = sources.flatMap(amounts)
  const factors = sources.flatMap(factorsIn)
  let price: Amount | undefined
  let basis = ''
  const units: string[] = []
  for (const operand of calculation.operands) {
    const claim = amounts(operand + calculation.unit)[0]
    if (claim !== undefined && (!price || calculation.operation === 'sum')) {
      const index = candidates.findIndex(item => item.value === claim.value
        && (item.basis === claim.basis || (calculation.operation === 'multiply' && item.basis.includes(claim.basis))))
      if (index >= 0) {
        price = candidates.splice(index, 1)[0]
        basis = claim.basis
        continue
      }
      if (calculation.operation === 'sum') return false
    }
    const value = new Decimal(operand).toString()
    const index = factors.findIndex(factor => factor.value === value)
    const factor = factors[index]
    if (factor === undefined) return false
    factors.splice(index, 1)
    units.push(factor.unit)
  }
  if (!price) return amounts('1' + calculation.unit).length === 0 && sources.some(text => text.includes(calculation.unit))
  return units.reduce((remaining, unit) => remaining.replace(unit, ''), price.basis) === basis
}
