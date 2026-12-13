/** Restrict the visual model to the suspicious rows, retaining nearby headings and column context. */
import type { SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { KnowledgeOcrPage } from './types.ts'

/**
 * Crop flagged OCR rows with the adjacent text needed for visual review.
 * @param image - original raster or a rendering of the same page at the attachment resolution.
 * @param page - local OCR coordinates at extraction resolution.
 * @param signal - cancellation of the visual task.
 * @returns a PNG of the flagged rows only, with clear separation between non-adjacent regions.
 */
export async function cropOcrReview(image: SaveImageAttachment, page: KnowledgeOcrPage, signal: AbortSignal): Promise<SaveImageAttachment> {
  signal.throwIfAborted()
  const { createCanvas, loadImage } = await import('@napi-rs/canvas')
  const raster = await loadImage(Buffer.from(image.data))
  signal.throwIfAborted()
  const ranges: { top: number; bottom: number }[] = []
  const ratio = raster.height / page.height
  for (const b of page.blocks.filter(b => b.suspect).sort((a,b) => a.y - b.y)) {
    const top = Math.max(0, Math.floor((b.y - b.height * 0.5) * ratio))
    const bottom = Math.min(raster.height, Math.ceil((b.y + b.height * 1.5) * ratio))
    const last = ranges.at(-1)
    if (last && last.bottom + 2 >= top) last.bottom = Math.max(last.bottom, bottom)
    else ranges.push({ top, bottom })
  }
  if (!ranges.length) throw new Error('The uncertain OCR page has no review coordinates.')
  const canvas = createCanvas(raster.width, ranges.reduce((n, r) => n + r.bottom - r.top + 2, -2))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#eeeeee'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  let y = 0
  for (const { top, bottom } of ranges) {
    const height = bottom - top
    ctx.drawImage(raster, 0, top, raster.width, height, 0, y, raster.width, height)
    y += height + 2
  }
  return { mediaType: 'image/png', data: canvas.toBuffer('image/png'), name: 'OCR review ' + String(page.page) + '.png' }
}
