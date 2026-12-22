import type { GroundItem } from './items.ts'

export type Point = Readonly<{ x: number; y: number }>
export type Size = Readonly<{ width: number; height: number }>

/** How a model counts positions: image pixels, thousandths of each side, or fractions of each side. */
export type Scale = 'pixels' | 'thousandths' | 'fractions'

/** Turns a model's point into image pixels. Which scale applies is a fact of the model, never guessed from the numbers. */
export function toPixels(point: Point, scale: Scale, image: Size): Point {
  if (scale === 'pixels') return point
  const whole = scale === 'thousandths' ? 1000 : 1
  return { x: (point.x * image.width) / whole, y: (point.y * image.height) / whole }
}

export const hits = (point: Point, item: GroundItem): boolean =>
  point.x >= 0 &&
  point.y >= 0 &&
  point.x < item.image.width &&
  point.y < item.image.height &&
  item.boxes.some(
    ([left, top, right, bottom]) =>
      point.x >= left && point.x <= right && point.y >= top && point.y <= bottom,
  )

export type Spread = Readonly<{ bias: Point; scatter: number }>

/** Splits the misses into a fixed shift, which is a wrong conversion, and a scatter, which is unsure aim. */
export function spreadOf(offsets: readonly Point[]): Spread {
  if (offsets.length === 0) throw new Error('no offsets')
  const mean = (pick: (offset: Point) => number): number =>
    offsets.reduce((total, offset) => total + pick(offset), 0) / offsets.length
  const bias = { x: mean(offset => offset.x), y: mean(offset => offset.y) }
  return {
    bias,
    scatter: Math.sqrt(mean(offset => (offset.x - bias.x) ** 2 + (offset.y - bias.y) ** 2)),
  }
}
