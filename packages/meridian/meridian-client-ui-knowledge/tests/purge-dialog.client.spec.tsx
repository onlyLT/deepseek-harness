// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { KnowledgePurgePreview } from '@deepseek-ai/dsh-meridian-knowledge/types'
import { PurgeDialog } from '../src/client/PurgeDialog.tsx'
import { zh } from '../src/client/locales.ts'
import { documentId } from './fixtures.client.ts'

afterEach(cleanup)
const t = makeTranslate(zh) as Parameters<typeof PurgeDialog>[0]['t']
const target = { kind: 'document' as const, id: documentId }
const plan: KnowledgePurgePreview = { token: 'preview-token' as KnowledgePurgePreview['token'], target,
  name: '支出标准.pdf', documents: 1, files: [{ path: 'E:/测试库/支出标准.pdf', bytes: 123 }] }

it('requires the displayed exact name and irreversible acknowledgement before permanent deletion', async () => {
  const purge = vi.fn(async () => true)
  const close = vi.fn()
  render(<PurgeDialog target={target} label="年度支出规则 Wiki" preview={vi.fn(async () => plan)} purge={purge}
    close={close} busy={false} failure={null} t={t} />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认永久删除本地文件' }).disabled).toBe(true)
  await screen.findByText('E:/测试库/支出标准.pdf')
  expect(screen.getByText('年度支出规则 Wiki')).toBeTruthy()
  expect(screen.getByText(plan.name)).toBeTruthy()
  const input = screen.getByLabelText('输入上方文件名或知识库完整名称')
  fireEvent.change(input, { target: { value: '支出标准' } })
  fireEvent.click(screen.getByRole('checkbox'))
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: '确认永久删除本地文件' })
  expect(confirm.disabled).toBe(true)
  fireEvent.change(input, { target: { value: plan.name } })
  expect(confirm.disabled).toBe(false)
  fireEvent.click(confirm)
  await waitFor(() => { expect(close).toHaveBeenCalledOnce() })
  expect(purge).toHaveBeenCalledWith({ token: plan.token, confirmation: plan.name, acknowledged: true })
})

it('keeps failed previews disabled and clears confirmation when reloading the deletion list', async () => {
  const preview = vi.fn().mockRejectedValueOnce(new Error('Local path is shared')).mockResolvedValue(plan)
  const purge = vi.fn(async () => false)
  render(<PurgeDialog target={target} preview={preview} purge={purge} close={vi.fn()} busy={false} failure={null} t={t} />)
  await screen.findByRole('alert')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认永久删除本地文件' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '重新读取删除清单' }))
  await screen.findByText(plan.name)
  fireEvent.change(screen.getByLabelText('输入上方文件名或知识库完整名称'), { target: { value: plan.name } })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: '重新读取删除清单' }))
  await waitFor(() => { expect(preview).toHaveBeenCalledTimes(3) })
  expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false)
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('')
  expect(purge).not.toHaveBeenCalled()
})
