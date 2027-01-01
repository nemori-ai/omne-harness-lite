const STEPS_MOST = 1_500
type Pair = readonly [before: number, after: number]

/** The longest run of pairs that are the same in two lists, found by the fewest steps; undefined when that is too many. */
function pairsOf(one: readonly string[], other: readonly string[]): readonly Pair[] | undefined {
  const [n, m] = [one.length, other.length]
  const best = new Map<number, number>([[1, 0]])
  const trail: Map<number, number>[] = []
  for (let steps = 0; steps <= Math.min(n + m, STEPS_MOST); steps += 1) {
    trail.push(new Map(best))
    for (let k = -steps; k <= steps; k += 2) {
      const isDown =
        k === -steps || (k !== steps && (best.get(k - 1) ?? -1) < (best.get(k + 1) ?? -1))
      let x = isDown ? (best.get(k + 1) ?? 0) : (best.get(k - 1) ?? 0) + 1
      while (x < n && x - k < m && one[x] === other[x - k]) x += 1
      best.set(k, x)
      if (x >= n && x - k >= m) return walkedBack(trail, n, m)
    }
  }
  return undefined
}

function walkedBack(
  trail: readonly ReadonlyMap<number, number>[],
  n: number,
  m: number,
): readonly Pair[] {
  const pairs: Pair[] = []
  let [x, y] = [n, m]
  for (let steps = trail.length - 1; steps >= 0; steps -= 1) {
    const best = trail[steps]!
    const k = x - y
    const isDown =
      k === -steps || (k !== steps && (best.get(k - 1) ?? -1) < (best.get(k + 1) ?? -1))
    const before = isDown ? k + 1 : k - 1
    const fromX = best.get(before) ?? 0
    const fromY = fromX - before
    while (x > fromX && y > fromY && x > 0 && y > 0) {
      x -= 1
      y -= 1
      pairs.push([x, y])
    }
    ;[x, y] = [fromX, fromY]
  }
  return pairs.reverse()
}

/** How much of what was said is said still, line by line. */
function shareOf(was: string, is: string): number {
  const lines = was.split('\n').filter(each => each !== '')
  return lines.filter(each => is.includes(each)).length / Math.max(1, lines.length)
}

/** Between two that are known, what was there before stands at the beginning, the end, or some of each. */
function settled(
  one: readonly string[],
  other: readonly string[],
  known: readonly Pair[],
): readonly (number | undefined)[] {
  const to: (number | undefined)[] = Array.from({ length: one.length })
  let [lastX, lastY] = [-1, -1]
  for (const [x, y] of [...known, [one.length, other.length] as const]) {
    const [before, after] = [x - lastX - 1, y - lastY - 1]
    const both = Math.min(before, after)
    const scoreOf = (head: number) => {
      let score = 0
      for (let at = 0; at < both; at += 1) {
        const isHead = at < head
        const was = one[isHead ? lastX + 1 + at : x - both + at]!
        const is = other[isHead ? lastY + 1 + at : y - both + at]!
        score += was === is ? 2 : shareOf(was, is)
      }
      return score
    }
    let head = both
    for (let at = both; at >= 0 && before !== after; at -= 1)
      if (scoreOf(at) > scoreOf(head)) head = at
    for (let at = 0; at < both; at += 1) {
      const isHead = at < head
      to[isHead ? lastX + 1 + at : x - both + at] = isHead ? lastY + 1 + at : y - both + at
    }
    if (x < one.length) to[x] = y
    ;[lastX, lastY] = [x, y]
  }
  return to
}

/** For each of a list which it became in the other, or undefined when it is gone; undefined altogether when too much is another. */
export function pairedUp(
  one: readonly string[],
  other: readonly string[],
): readonly (number | undefined)[] | undefined {
  const known = pairsOf(one, other)
  return known === undefined ? undefined : settled(one, other, known)
}

/** What one of a list is known by: all that is said of it, what matters most of that, and its name where it has one. */
export type Marks = Readonly<{ all: string; main: string; name?: string }>

/** The same told apart more than once: first by all that is said of each, and between those it finds by less. */
export function pairedClosely(
  one: readonly Marks[],
  other: readonly Marks[],
  by: readonly (keyof Marks)[] = ['all', 'main', 'name'],
): readonly (number | undefined)[] {
  const [first, ...others] = by
  const [was, is] = [one, other].map(list => list.map(each => each[first ?? 'main'] ?? '')) as [
    string[],
    string[],
  ]
  if (first === undefined) return settled(was, is, [])
  const isMarked = first !== 'name' || one.some(({ name }) => name !== undefined)
  const known = (isMarked ? pairsOf(was, is) : undefined) ?? []
  const to: (number | undefined)[] = Array.from({ length: one.length })
  let [lastX, lastY] = [0, 0]
  for (const [x, y] of [...known, [one.length, other.length] as const]) {
    const near = pairedClosely(one.slice(lastX, x), other.slice(lastY, y), others)
    near.forEach(
      (each, at) => void (to[lastX + at] = each === undefined ? undefined : lastY + each),
    )
    if (x < one.length) to[x] = y
    ;[lastX, lastY] = [x + 1, y + 1]
  }
  return to
}
