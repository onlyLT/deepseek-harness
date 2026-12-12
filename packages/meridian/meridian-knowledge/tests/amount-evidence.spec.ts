/** Exact figures and rates cited in fictitious fiscal materials. */
import { expect, it } from 'vitest'
import { supportedCalculation, supportedStandard, unsupportedAmount, wholeFigures } from '../src/amount-evidence.ts'

it('preserves signs, decimal precision, currency scale, rate basis and percentage units', () => {
  const quotes = ['资金１，２３４．５０万元，变动−2.50%，每间每晚350元，余额123456789012345678901.01元。']
  expect(unsupportedAmount('合计0.12345亿元，变动-2.5%，**350元**/间夜。', quotes)).toBeUndefined()
  expect(unsupportedAmount('同比增加2.5%', quotes)).toBe('2.5%')
  expect(unsupportedAmount('限额350元/人天', quotes)).toBe('350元/人天')
  expect(unsupportedAmount('余额123456789012345678901.02元', quotes)).toBe('123456789012345678901.02元')
  expect(unsupportedAmount('¥350', quotes)).toBeUndefined()
  expect(unsupportedAmount('人民币800', quotes)).toBe('800')
  expect(unsupportedAmount('第3页，甲财〔2026〕8号，2026年1月2日印发。', [])).toBeUndefined()
  expect(wholeFigures('2.30万元', 2, '30万元')).toBe(false)
  expect(wholeFigures('2.30万元', 0, '2')).toBe(false)
  expect(wholeFigures('2.30万元', 0, '2.30万元')).toBe(true)
})

it('matches standards under their declared units, including full rate bases and tabular cells', () => {
  expect(supportedStandard('350', '元/人天', ['培训 | 350 | 元/人·日'])).toBe(true)
  expect(supportedStandard('350', '元/人天', ['每间每晚350元'])).toBe(false)
  expect(supportedStandard('350元', '万元', ['350元'])).toBe(false)
  expect(supportedStandard('350', '元/台', ['350元/套'])).toBe(false)
  expect(supportedStandard('3', '台', ['13台'])).toBe(false)
})

it('requires quoted factors and distinguishes document numbers from multipliers', () => {
  const product = { operation: 'multiply' as const, operands: ['3', '350', '2'], expected: '2100', unit: '元', label: '合计' }
  expect(supportedCalculation(product, ['每人每天350元，3人，2天。'])).toBe(true)
  expect(supportedCalculation(product, ['每人每天350元，3间，2晚。'])).toBe(false)
  expect(supportedCalculation(product, ['甲财〔2026〕3号，2人，350元。'])).toBe(false)
  expect(supportedCalculation(product, ['每人每天350万元，3人，2天。'])).toBe(false)
  expect(supportedCalculation({ ...product, operation: 'sum', operands: ['350', '350'], expected: '700' },
    ['350元', '350元'])).toBe(false)
})
