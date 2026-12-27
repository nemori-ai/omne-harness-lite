const bytesOf = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength

function clipped(text: string, keep: number): string {
  const points = Array.from(text)
  if (points.length <= keep * 2) return text
  const left = `[… ${String(points.length - keep * 2)} characters left out …]`
  return [points.slice(0, keep).join(''), left, points.slice(-keep).join('')].join('\n')
}

function clippedIn(value: unknown, keep: number): unknown {
  if (typeof value === 'string') return clipped(value, keep)
  if (Array.isArray(value)) return value.map(item => clippedIn(item, keep))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, held]) => [key, clippedIn(held, keep)]),
  )
}

/** The value itself when it fits; or else with its long texts cut in the middle, as little as makes it
 * fit. Null: it does not fit however its texts are cut. */
export function clipToFit(value: unknown, maximum: number): unknown {
  if (bytesOf(value) <= maximum) return value
  let [fits, over] = [0, maximum]
  while (over - fits > 16) {
    const middle = Math.floor((fits + over) / 2)
    if (bytesOf(clippedIn(value, middle)) <= maximum) fits = middle
    else over = middle
  }
  const cut = clippedIn(value, fits)
  return bytesOf(cut) <= maximum ? cut : null
}
