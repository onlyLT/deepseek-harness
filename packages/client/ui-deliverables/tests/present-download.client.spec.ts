// @vitest-environment jsdom
/** Browser downloads retain exact bytes, coalesce gestures, and stop saving after disposal. */
import { afterEach, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { PresentedOpenController } from '../src/client/present-open.ts'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

const id = SessionId('fork')
const key = '/api/present.open?sessionId=fork&seq=2&index=1'
const downloadUrl = '/api/present.download?sessionId=fork&seq=2&index=1'

function browserSave() {
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:download')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('日记模板.docx')
    expect(this.href).toBe('blob:download')
    expect(document.body.contains(this)).toBe(true)
  })
  return { createObjectURL, revokeObjectURL, click }
}

it('saves complete binary bytes under the declared filename and releases its temporary URL', async () => {
  const save = browserSave()
  const response = new Response(Uint8Array.of(80, 75, 0, 255))
  const fetcher = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetcher)
  const controller = new PresentedOpenController()
  await controller.download(id, 2, 1, '日记模板.docx')
  expect(fetcher).toHaveBeenCalledWith(downloadUrl, { signal: expect.any(AbortSignal) as AbortSignal })
  const blob = save.createObjectURL.mock.calls[0]?.[0] as unknown as Blob
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(Uint8Array.of(80, 75, 0, 255))
  expect(save.click).toHaveBeenCalledOnce()
  expect(save.revokeObjectURL).toHaveBeenCalledWith('blob:download')
  expect(document.querySelector('a[download]')).toBeNull()
  expect(controller.state.getSnapshot()[key]).toBe('downloaded')
  await controller.dispose()
})

it.each(['http', 'network', 'body', 'browser', 'too-large'])('keeps %s failures retryable', async (failure) => {
  const save = browserSave()
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(new Response('complete')))
  if (failure === 'http' || failure === 'too-large') fetcher.mockResolvedValueOnce(new Response(null, { status: failure === 'http' ? 404 : 413 }))
  else if (failure === 'network') fetcher.mockRejectedValueOnce(new Error('offline'))
  else if (failure === 'body') {
    const response = new Response('partial')
    vi.spyOn(response, 'blob').mockRejectedValueOnce(new Error('interrupted'))
    fetcher.mockResolvedValueOnce(response)
  } else save.click.mockImplementationOnce(() => { throw new Error('save failed') })
  vi.stubGlobal('fetch', fetcher)
  const controller = new PresentedOpenController()
  await controller.download(id, 2, 1, '日记模板.docx')
  expect(controller.state.getSnapshot()[key]).toBe(failure === 'too-large' ? 'downloadTooLarge' : 'downloadError')
  if (failure === 'browser') expect(save.revokeObjectURL).toHaveBeenCalledWith('blob:download')
  else expect(save.click).not.toHaveBeenCalled()
  await controller.download(id, 2, 1, '日记模板.docx')
  expect(controller.state.getSnapshot()[key]).toBe('downloaded')
  await controller.dispose()
})

it('shares pending state with native actions and prevents late saving after disposal', async () => {
  const save = browserSave()
  const body = Promise.withResolvers<Blob>()
  const entered = Promise.withResolvers<undefined>()
  const response = new Response('file')
  vi.spyOn(response, 'blob').mockImplementation(() => { entered.resolve(undefined); return body.promise })
  const fetcher = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetcher)
  const controller = new PresentedOpenController()
  const downloading = controller.download(id, 2, 1, '日记模板.docx')
  await entered.promise
  await controller.download(id, 2, 1, '日记模板.docx')
  await controller.open(id, 2, 1)
  expect(fetcher).toHaveBeenCalledOnce()
  expect(controller.state.getSnapshot()[key]).toBe('downloading')
  const state = controller.state.getSnapshot()
  let disposed = false
  const disposal = controller.dispose().then(() => { disposed = true })
  expect(disposed).toBe(false)
  body.resolve(new Blob(['late']))
  await Promise.all([downloading, disposal])
  expect(disposed).toBe(true)
  expect(controller.state.getSnapshot()).toBe(state)
  expect(save.createObjectURL).not.toHaveBeenCalled()
  await controller.download(id, 2, 1, '日记模板.docx')
  expect(fetcher).toHaveBeenCalledOnce()
})
