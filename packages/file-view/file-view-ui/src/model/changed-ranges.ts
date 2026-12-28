/** Whether a place is in one of the ranges, which stand one after another: only a few of them are looked at. */
export function isWithin<K extends string>(
  ranges: readonly Readonly<Record<K, number>>[],
  { from, to }: Readonly<{ from: K; to: K }>,
  place: number,
): boolean {
  let [low, high] = [0, ranges.length]
  while (low < high) {
    const middle = (low + high) >> 1
    const range = ranges[middle]
    if (range === undefined) return false
    if (place < range[from]) high = middle
    else if (place >= range[to]) low = middle + 1
    else return true
  }
  return false
}
