import { describe, expect, it } from 'vitest'
import { validateResult } from '../src/validate.ts'

const reviewContract = {
  type: 'object',
  required: ['项目名称', '核减率'],
  properties: {
    项目名称: { type: 'string' },
    核减率: { type: 'number' },
    问题列表: { type: 'array', items: { type: 'string' } },
    结论: { type: 'string', enum: ['通过', '核减', '不通过'] },
    明细: {
      type: 'object',
      required: ['条数'],
      properties: { 条数: { type: 'integer' }, 备注: { type: 'null' }, 已复核: { type: 'boolean' } },
    },
  },
} as const

describe('validateResult', () => {
  it.each([
    ['a complete review result', { 项目名称: '智慧园区', 核减率: 0.12, 问题列表: ['a'], 结论: '核减', 明细: { 条数: 3, 备注: null, 已复核: true } }],
    ['extra keys', { 项目名称: 'x', 核减率: 1, 额外: { anything: [1, 2] } }],
    ['an absent optional property', { 项目名称: 'x', 核减率: 1 }],
  ])('accepts %s', (_label, value) => {
    expect(validateResult(reviewContract, value)).toEqual({ ok: true })
  })

  it.each([
    ['a non-object root', 'text', ['$: expected object']],
    ['a null root', null, ['$: expected object']],
    ['an array root', [], ['$: expected object']],
    ['missing required properties', {}, ['$: missing required property "项目名称"', '$: missing required property "核减率"']],
    ['a wrong scalar type', { 项目名称: 1, 核减率: '12%' }, ['$.项目名称: expected string', '$.核减率: expected number']],
    ['a non-finite number', { 项目名称: 'x', 核减率: Number.NaN }, ['$.核减率: expected number']],
    ['a wrong array item', { 项目名称: 'x', 核减率: 1, 问题列表: ['ok', 2] }, ['$.问题列表[1]: expected string']],
    ['a non-array where an array is required', { 项目名称: 'x', 核减率: 1, 问题列表: 'none' }, ['$.问题列表: expected array']],
    ['a value outside the enum', { 项目名称: 'x', 核减率: 1, 结论: '待定' }, ['$.结论: expected one of "通过", "核减", "不通过"']],
    ['a nested integer, null, and boolean mismatch', { 项目名称: 'x', 核减率: 1, 明细: { 条数: 1.5, 备注: 'n', 已复核: 'yes' } }, [
      '$.明细.条数: expected integer',
      '$.明细.备注: expected null',
      '$.明细.已复核: expected boolean',
    ]],
    ['a nested missing required property', { 项目名称: 'x', 核减率: 1, 明细: {} }, ['$.明细: missing required property "条数"']],
  ])('rejects %s', (_label, value, errors) => {
    expect(validateResult(reviewContract, value)).toEqual({ ok: false, errors })
  })

  it('collects every violation instead of stopping at the first', () => {
    const result = validateResult(reviewContract, { 项目名称: 1, 问题列表: [1, 2], 结论: '?' })
    expect(result).toEqual({
      ok: false,
      errors: [
        '$: missing required property "核减率"',
        '$.项目名称: expected string',
        '$.问题列表[0]: expected string',
        '$.问题列表[1]: expected string',
        '$.结论: expected one of "通过", "核减", "不通过"',
      ],
    })
  })

  it('asserts nothing for an absent or unknown type', () => {
    expect(validateResult({}, 'anything')).toEqual({ ok: true })
    expect(validateResult({ type: 'date' }, 42)).toEqual({ ok: true })
    expect(validateResult({ properties: { a: { type: 'string' } } }, { a: 1 })).toEqual({ ok: false, errors: ['$.a: expected string'] })
    expect(validateResult({ properties: { a: { type: 'string' } } }, 'not an object')).toEqual({ ok: true })
  })

  it('checks an enum on an untyped node and against scalars only', () => {
    expect(validateResult({ enum: [1, 'b', null] }, null)).toEqual({ ok: true })
    expect(validateResult({ enum: [1, 'b'] }, 2)).toEqual({ ok: false, errors: ['$: expected one of 1, "b"'] })
    expect(validateResult({ enum: 'not a list' }, 2)).toEqual({ ok: true })
  })

  it('reports the type before the enum for one node', () => {
    expect(validateResult({ type: 'string', enum: ['a'] }, 1)).toEqual({ ok: false, errors: ['$: expected string'] })
  })

  it('accepts an object schema that declares required keys but no properties', () => {
    expect(validateResult({ type: 'object', required: ['a'] }, { a: 1 })).toEqual({ ok: true })
  })

  it('ignores malformed schema nodes and non-string required entries', () => {
    expect(validateResult({ type: 'object', properties: { a: true, b: 'string' }, required: [1, 'a'] }, { a: 1 }))
      .toEqual({ ok: true })
    expect(validateResult({ type: 'array' }, [1, 'mixed', null])).toEqual({ ok: true })
    expect(validateResult({ type: 'array', items: 'string' }, [1])).toEqual({ ok: true })
  })
})
