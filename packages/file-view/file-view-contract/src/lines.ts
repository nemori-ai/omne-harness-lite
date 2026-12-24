/** So many lines, after the first `start` of them; none is a place between two lines. A last line without an end counts. */
export type LineSpan = Readonly<{ start: number; count: number }>

export type LineChange = Readonly<{ from: LineSpan; to: LineSpan }>

export type LinePiece = Readonly<{ at: LineSpan; put: readonly string[] }>

/** Texts further apart than this are told apart as one change of everything between their common ends. */
const MOST_ROUNDS = 1000

export const endOf = ({ start, count }: LineSpan): number => start + count

export function linesOf(text: string): readonly string[] {
  const lines: string[] = []
  for (let from = 0; from < text.length;) {
    const end = text.indexOf('\n', from)
    const next = end === -1 ? text.length : end + 1
    lines.push(text.slice(from, next))
    from = next
  }
  return lines
}

export const linesAt = (lines: readonly string[], span: LineSpan): readonly string[] =>
  lines.slice(span.start, endOf(span))

export function spliced(lines: readonly string[], pieces: readonly LinePiece[]): string {
  const parts: (readonly string[])[] = []
  let from = 0
  for (const { at, put } of pieces) {
    parts.push(lines.slice(from, at.start), put)
    from = endOf(at)
  }
  parts.push(lines.slice(from))
  const all = parts.flat()
  return all
    .map((line, at) => (at === all.length - 1 || line.endsWith('\n') ? line : `${line}\n`))
    .join('')
}

/** The changes that lead from one text to the other, in order and with an equal line between any two. */
export function changedLines(
  from: readonly string[],
  to: readonly string[],
): readonly LineChange[] {
  const shorter = Math.min(from.length, to.length)
  let head = 0
  while (head < shorter && from[head] === to[head]) head += 1
  let tail = 0
  while (tail < shorter - head && from.at(-1 - tail) === to.at(-1 - tail)) tail += 1

  const changes: LineChange[] = []
  let [here, there] = [head, head]
  const equalFrom = (x: number, y: number): void => {
    if (x > here || y > there)
      changes.push({
        from: { start: here, count: x - here },
        to: { start: there, count: y - there },
      })
    here = x + 1
    there = y + 1
  }
  const between = pairedLines(
    from.slice(head, from.length - tail),
    to.slice(head, to.length - tail),
  )
  for (const [x, y] of between) equalFrom(head + x, head + y)
  equalFrom(from.length - tail, to.length - tail)
  return changes
}

/** The fewest lines taken out and put in, as Myers finds them. Round by round: how far into `from` each diagonal gets. */
function pairedLines(
  from: readonly string[],
  to: readonly string[],
): readonly (readonly [number, number])[] {
  if (from.length === 0 || to.length === 0) return []
  const rounds: number[][] = []
  for (let round = 0; round <= MOST_ROUNDS; round += 1) {
    const reached: number[] = []
    for (let slot = 0; slot <= round; slot += 1) {
      let x = entered(rounds, round, slot).x
      let y = x - (2 * slot - round)
      while (x < from.length && y < to.length && from[x] === to[y]) {
        x += 1
        y += 1
      }
      reached.push(x)
      if (x >= from.length && y >= to.length) return pairsBack(rounds, round, x, y)
    }
    rounds.push(reached)
  }
  return []
}

function entered(rounds: readonly number[][], round: number, slot: number) {
  const before = rounds[round - 1]
  if (before === undefined) return { x: 0, isPutIn: false }
  const [below, above] = [before[slot - 1] ?? -1, before[slot] ?? -1]
  const isPutIn = slot === 0 || (slot !== round && below < above)
  return { x: isPutIn ? above : below + 1, isPutIn }
}

function pairsBack(rounds: readonly number[][], last: number, x: number, y: number) {
  const pairs: (readonly [number, number])[] = []
  for (let round = last; round >= 0; round -= 1) {
    const step = entered(rounds, round, (x - y + round) / 2)
    while (x > step.x) {
      x -= 1
      y -= 1
      pairs.push([x, y])
    }
    if (step.isPutIn) y -= 1
    else x -= 1
  }
  return pairs.toReversed()
}

export function untouched(
  spans: readonly LineSpan[],
  changes: readonly LineChange[],
): readonly LineSpan[] {
  return spans.flatMap(span => {
    const left: LineSpan[] = []
    const end = endOf(span)
    let from = span.start
    let grown = 0
    for (const { from: old, to } of changes) {
      if (old.start >= end) break
      if (old.start > from) left.push({ start: from + grown, count: old.start - from })
      if (span.count === 0 && old.start < from && endOf(old) > from) return []
      from = Math.max(from, endOf(old))
      grown = endOf(to) - endOf(old)
    }
    if (from < end || span.count === 0) left.push({ start: from + grown, count: end - from })
    return left
  })
}

/** Where each span stands afterwards: a change within a span grows or shrinks it, and of one that reaches out of it the
 * new lines stand outside. The spans come in order, and a change goes to the first that has it. */
export function carried(
  spans: readonly LineSpan[],
  changes: readonly LineChange[],
): readonly LineSpan[] {
  const taken = new Set<LineChange>()
  return spans.map(span => {
    let [start, end] = [span.start, endOf(span)]
    for (const change of changes) {
      const [from, until] = [change.from.start, endOf(change.from)]
      if (from >= span.start && until <= endOf(span) && !taken.has(change)) {
        taken.add(change)
        end = endOf(change.to) + endOf(span) - until
      } else if (until <= span.start) {
        start = endOf(change.to) + span.start - until
        end = start + span.count
      } else if (from < span.start) {
        start = endOf(change.to)
        end = start + Math.max(0, endOf(span) - until)
      } else if (from < endOf(span)) {
        end = change.to.start
      }
    }
    return { start, count: end - start }
  })
}
