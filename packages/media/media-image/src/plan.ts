import type { ImageFormat } from '@omne-harness/image'
import type { VariantTarget } from '@omne-harness/media-contract'

export type Source = Readonly<{
  format: ImageFormat
  width: number
  height: number
  opaque: boolean
}>
export type Attempt = Readonly<{
  format: ImageFormat
  width: number
  height: number
  quality?: number
}>

const LADDER = [85, 75, 60]
const NEXT_SIZE = 0.75
/** Below this longer side a smaller copy shows too little to be worth sending. */
const SMALLEST_COPY = 64
const LOSSY: readonly ImageFormat[] = ['jpeg', 'webp']

type Size = Readonly<{ width: number; height: number }>

/** The largest size within the sides of the target, then the smaller ones for a picture whose
 * bytes do not fit at any encoding of the size before. */
function sizes(source: Source, target: VariantTarget): Size[] {
  const scaled = (scale: number) => ({
    width: Math.max(1, Math.floor(source.width * scale)),
    height: Math.max(1, Math.floor(source.height * scale)),
  })
  let scale = Math.min(1, target.maxWidth / source.width, target.maxHeight / source.height)
  const found = [scaled(scale)]
  const longer = Math.max(source.width, source.height)
  for (scale *= NEXT_SIZE; longer * scale >= SMALLEST_COPY; scale *= NEXT_SIZE)
    found.push(scaled(scale))
  return found
}

/** Groups to encode in order; the smallest fit of the first group with one wins. Fewest bytes
 * puts every lossy type of a step of the ladder in one group; otherwise a group is one encoding. */
export function attempts(source: Source, target: VariantTarget): Attempt[][] {
  return sizes(source, target).flatMap(size => encodings(source, target, size))
}

function encodings(source: Source, target: VariantTarget, size: Size): Attempt[][] {
  const { width, height } = size
  const takes = (format: ImageFormat) => target.mediaTypes.includes(`image/${format}`)
  if (target.fewestBytes === true && source.opaque) {
    const lossy = LOSSY.filter(takes)
    return [
      ...LADDER.map(quality => lossy.map(format => ({ format, width, height, quality }))),
      ...(takes('png') ? [[{ format: 'png' as const, width, height }]] : []),
    ].filter(group => group.length > 0)
  }
  const preferred: ImageFormat[] = source.opaque
    ? [source.format, 'jpeg', 'webp', 'png']
    : [source.format, 'webp', 'png']
  return [...new Set(preferred)]
    .filter(takes)
    .flatMap(format =>
      LOSSY.includes(format)
        ? LADDER.map(quality => [{ format, width, height, quality }])
        : [[{ format, width, height }]],
    )
}
