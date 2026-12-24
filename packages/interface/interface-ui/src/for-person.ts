import { FOR_PERSON } from '@omne-harness/shell-contract'
import type { Box, Picture } from './answer.ts'

const FILL = '#808080'

/** Where the page draws what is for the person alone, in the pixels of the page. */
export function boxesForPerson(root: Document): readonly Box[] {
  const name = Object.keys(FOR_PERSON)[0]!
  return [...root.querySelectorAll(`[${name}]`)].flatMap(element => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return width * height > 0 ? [{ x: left, y: top, w: width, h: height }] : []
  })
}

/** The picture with those places painted over; `of` is the part of the page it was taken of. */
export async function paintedOver(
  picture: Picture,
  boxes: readonly Box[],
  of: Box,
): Promise<Picture> {
  if (boxes.length === 0) return picture
  const bytes = new Uint8Array(picture.bytes)
  const drawn = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  const canvas = new OffscreenCanvas(drawn.width, drawn.height)
  const pen = canvas.getContext('2d')!
  pen.drawImage(drawn, 0, 0)
  pen.fillStyle = FILL
  const [across, down] = [drawn.width / of.w, drawn.height / of.h]
  for (const { x, y, w, h } of boxes) {
    const [left, top] = [Math.floor((x - of.x) * across) - 1, Math.floor((y - of.y) * down) - 1]
    pen.fillRect(left, top, Math.ceil(w * across) + 2, Math.ceil(h * down) + 2)
  }
  const covered = await canvas.convertToBlob({ type: 'image/png' })
  return { ...picture, bytes: new Uint8Array(await covered.arrayBuffer()) }
}
