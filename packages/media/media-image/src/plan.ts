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
const LOSSY: readonly ImageFormat[] = ['jpeg', 'webp']

/** Groups to encode in order; the smallest fit of the first group with one wins. Fewest bytes
 * puts every lossy type of a step of the ladder in one group; otherwise a group is one encoding. */
export function attempts(source: Source, target: VariantTarget): Attempt[][] {
  const scale = Math.min(1, target.maxWidth / source.width, target.maxHeight / source.height)
  const width = Math.max(1, Math.floor(source.width * scale))
  const height = Math.max(1, Math.floor(source.height * scale))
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
