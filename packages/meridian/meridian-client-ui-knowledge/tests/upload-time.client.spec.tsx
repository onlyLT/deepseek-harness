// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { UploadTime } from '../src/client/UploadTime.tsx'
import { zh } from '../src/client/locales.ts'
import { document } from './fixtures.client.ts'

afterEach(cleanup)
const t = makeTranslate(zh) as Parameters<typeof UploadTime>[0]['t']

it('displays the recorded upload time without substituting later modification times', () => {
  const uploadedAt = '2026-01-02T03:04:05.000Z'
  const result = render(<UploadTime document={{ ...document, uploadedAt }} t={t} />)
  expect(result.container.querySelector('time')?.dateTime).toBe(uploadedAt)
  expect(screen.getByText(new Date(uploadedAt).toLocaleString())).toBeTruthy()
})

it('distinguishes imported, generated and older records whose upload times are absent', () => {
  const result = render(<UploadTime document={document} t={t} />)
  expect(screen.getByText('上传时间：本地导入资料')).toBeTruthy()
  result.rerender(<UploadTime document={{ ...document, readOnly: false }} t={t} />)
  expect(screen.getByText('上传时间：历史资料未记录')).toBeTruthy()
  result.rerender(<UploadTime document={{ ...document, readOnly: false, kind: 'wiki' }} t={t} />)
  expect(screen.getByText('上传时间：Wiki 生成资料')).toBeTruthy()
  expect(result.container.querySelector('time')).toBeNull()
})
