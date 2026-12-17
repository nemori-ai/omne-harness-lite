export const IMAGE_MEDIA_TYPES = ['image/png'] as const

export type ImageRule = (input: Readonly<{ width: number; height: number }>) => number | null

const TILE = 32
const MIN_TILES = 8
const OVERHEAD = 2

function isPixelCount(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

// Measured on the pinned endpoint: the shortest side scales up to one tile, each side rounds to a
// whole tile, fewer than eight tiles scale up to eight, and two framing tokens are added.
const mimoDynamic32: ImageRule = ({ width, height }) => {
  if (!isPixelCount(width) || !isPixelCount(height)) return null
  const shortest = Math.min(width, height)
  const scale = shortest < TILE ? TILE / shortest : 1
  let across = Math.round((width * scale) / TILE)
  let down = Math.round((height * scale) / TILE)
  if (across * down < MIN_TILES) {
    const grow = Math.sqrt(MIN_TILES / (across * down))
    across = Math.ceil(across * grow)
    down = Math.ceil(down * grow)
  }
  return across * down + OVERHEAD
}

export const IMAGE_RULES = {
  'mimo-dynamic-32/1': mimoDynamic32,
} as const satisfies Readonly<Record<string, ImageRule>>

export type ImageRuleName = keyof typeof IMAGE_RULES
