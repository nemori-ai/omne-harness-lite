import type { ContentReference } from '@omne-harness/content-block'

/** What the model reads where an image was left out: it must not think it saw the image. */
export const MEDIA_OMITTED_TEXT =
  '[An image from earlier in this conversation was left out of this request to keep its size down; its content reference follows, so it can be read again when it is needed.]'

export const SOUND_OMITTED_TEXT =
  '[A sound from earlier in this conversation was left out of this request to keep its size down; its content reference follows, so it can be heard again, in shorter parts when it is long.]'

export const FILE_OMITTED_TEXT =
  '[A file from earlier in this conversation was left out of this request to keep its size down; its content reference follows, so it can be read again, in shorter parts when it is long.]'

export function omittedTextOf(block: Readonly<{ kind: string }>): string {
  return block.kind === 'voice'
    ? SOUND_OMITTED_TEXT
    : block.kind === 'file'
      ? FILE_OMITTED_TEXT
      : MEDIA_OMITTED_TEXT
}

/** The longest side an image is sent with: a larger one is sent as a version within it. */
export const IMAGE_EDGE = 2000

export const IMAGE_PART_OVERHEAD_BYTES = 256

const RESERVE_STEPS = 8

export function referenceKey(reference: ContentReference): string {
  return JSON.stringify([reference.storage, reference.key, reference.digest])
}

export function base64Bytes(bytes: number): number {
  return 4 * Math.ceil(bytes / 3)
}

function checkLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit <= 0)
    throw new RangeError('a request limit must be a positive integer')
}

function reserveStep(limit: number): number {
  return Math.ceil(limit / RESERVE_STEPS)
}

/** The bytes the images of a request may take: the limit less the room everything else takes, in whole steps. */
export function imageBudget(limit: number, fixed: number): number {
  checkLimit(limit)
  const step = reserveStep(limit)
  return Math.max(0, limit - step * Math.ceil(fixed / step))
}

export function imageRoom(limit: number): number {
  return Math.max(1, limit - reserveStep(limit))
}

export function imagesOverCount(images: number, most: number | undefined): number {
  return most === undefined ? 0 : Math.max(0, images - most)
}

export type ImageLimit = Readonly<{ takes: readonly number[]; most: number }>

/** One line for every limit, in the units of the largest: an image weighs the largest share it takes of a limit, and a cell is half a limit. */
export function sharedLine(
  limits: readonly ImageLimit[],
): Readonly<{ weights: readonly number[]; spacing: number }> {
  const whole = Math.max(1, ...limits.map(({ most }) => most))
  const images = limits[0]?.takes.length ?? 0
  return {
    weights: Array.from({ length: images }, (_, index) =>
      Math.max(...limits.map(({ takes, most }) => Math.ceil(((takes[index] ?? 0) * whole) / most))),
    ),
    spacing: Math.max(1, Math.floor(whole / 2)),
  }
}

export function sentSides(
  width: number,
  height: number,
  edge: number,
): Readonly<{ width: number; height: number }> {
  const scale = Math.min(1, edge / width, edge / height)
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  }
}

export function estimatedWireBytes(
  input: Readonly<{
    bytes: number
    widthPixels: number | null
    heightPixels: number | null
    maxBytes: number
    edge: number | null
  }>,
): number {
  const { bytes, widthPixels, heightPixels, maxBytes, edge } = input
  const scale =
    edge === null || widthPixels === null || heightPixels === null
      ? 1
      : Math.min(1, edge / widthPixels, edge / heightPixels)
  const sent = Math.min(
    Number.isFinite(bytes) && bytes > 0 ? bytes * scale * scale : maxBytes,
    maxBytes,
  )
  return IMAGE_PART_OVERHEAD_BYTES + base64Bytes(Math.ceil(sent))
}

// The weights lie end to end on a line cut into cells of `spacing`; a longer request has the same cells.
/** Where the kept images begin: the first image of a cell, at `needed` or after it. */
export function cutOf(
  input: Readonly<{ weights: readonly number[]; spacing: number; needed: number }>,
): number {
  const { weights, spacing, needed } = input
  if (!Number.isSafeInteger(spacing) || spacing <= 0)
    throw new RangeError('the spacing of the cut places must be a positive integer')
  let start = 0
  let cell = -1
  for (const [index, weight] of weights.entries()) {
    const now = Math.floor(start / spacing)
    if (now !== cell && index >= needed) return index
    cell = now
    start += weight
  }
  return needed
}
