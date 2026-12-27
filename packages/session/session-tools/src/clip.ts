const bytesOf = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength

/** The text with its middle left out, or the text itself when that would not make it shorter. */
function clipped(text: string, keep: number): string {
  const points = Array.from(text)
  const left = `\n[… ${String(points.length - keep * 2)} characters left out …]\n`
  if (points.length <= keep * 2 + left.length) return text
  return points.slice(0, keep).join('') + left + points.slice(points.length - keep).join('')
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
 * fit. It may still not fit: then its texts are as short as they get. */
export function clipToFit(value: unknown, maximum: number): unknown {
  if (bytesOf(value) <= maximum) return value
  let [fits, over] = [0, maximum]
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2)
    if (bytesOf(clippedIn(value, middle)) <= maximum) fits = middle
    else over = middle
  }
  return clippedIn(value, fits)
}
