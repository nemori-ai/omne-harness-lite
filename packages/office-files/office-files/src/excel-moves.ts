import { rangeOf } from './edit-excel.ts'
import type { CellFact, SheetFacts, Thing, WorkbookFacts } from './facts.ts'
import { placeParts } from './excel-flow.ts'
import { relocated, skeletonOf } from './references.ts'
import { columnLetters } from './table-rows.ts'

/** Where each row, or column, of a sheet went. */
export type Line = Readonly<{
  /** Undefined: it was taken out. */
  to(at: number): number | undefined
  /** The nearest that is still there, from `at` on and back from it. */
  from(at: number): number
  until(at: number): number
  added: readonly (readonly [from: number, to: number])[]
  removed: readonly (readonly [from: number, to: number])[]
}>
export type Moves = Readonly<{ rows: Line; columns: Line }>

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

/** What stands in each row, or column, from the first to the last that holds something. */
function listed(
  sheet: SheetFacts,
  side: 0 | 1,
  withLooks: boolean,
  isIn: (other: number) => boolean = () => true,
) {
  const all: string[][] = []
  for (const [place, { content, hasFormula, looks }] of sheet.cells) {
    if (content === '' && !withLooks) continue
    const parts = placeParts(place)
    if (!isIn(parts[1 - side]!)) continue
    const at = parts[side]
    ;(all[at - 1] ??= []).push(
      (hasFormula ? skeletonOf(content) : content) + (withLooks ? looks : ''),
    )
  }
  return Array.from(all, each => each?.join('\n') ?? '')
}

const SAME: Line = { to: at => at, from: at => at, until: at => at, added: [], removed: [] }

/** Between two rows that are known, what was there before stands at the beginning, the end, or some of each. */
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
        if (was === is) score += 2
        else if (was !== '' && is !== '')
          score += was.split('\n').some(each => is.includes(each)) ? 1 : 0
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

function runs(numbers: readonly number[]): readonly (readonly [number, number])[] {
  const all: [number, number][] = []
  for (const each of numbers) {
    const last = all.at(-1)
    if (last !== undefined && last[1] === each - 1) last[1] = each
    else all.push([each, each])
  }
  return all
}

function lineOf(one: readonly string[], other: readonly string[]): Line {
  const length = Math.max(one.length, other.length)
  let apart = 0
  for (let at = 0; at < length; at += 1) if ((one[at] ?? '') !== (other[at] ?? '')) apart += 1
  if (apart < 2) return SAME
  const known = pairsOf(one, other)
  if (known === undefined) return SAME
  const to = settled(one, other, known)
  const taken = new Set(to)
  const removed = runs(to.flatMap((each, at) => (each === undefined ? [at + 1] : [])))
  const added = runs(other.flatMap((_, at) => (taken.has(at) ? [] : [at + 1])))
  const left = new Set(
    to.flatMap((each, at) => (each === undefined && one[at] !== '' ? [one[at]] : [])),
  )
  // A row that stands elsewhere now was put in another order: nothing that points there goes along.
  if (other.some((said, at) => !taken.has(at) && left.has(said))) return SAME
  const isMoved = to.some((each, at) => each !== undefined && each !== at)
  const unlike = to.filter((each, at) => each !== undefined && one[at] !== other[each]).length
  const count = (all: typeof removed) =>
    all.reduce((sum, [from, until]) => sum + until - from + 1, 0)
  if (!isMoved || unlike + count(removed) + count(added) >= apart) return SAME
  const after = (at: number) => at - one.length + other.length
  const find = (at: number, step: 1 | -1): number => {
    for (let each = at; each >= 1; each += step) {
      if (each > one.length) return after(each)
      const there = to[each - 1]
      if (there !== undefined) return there + 1
    }
    return 0
  }
  return {
    to: at =>
      at > one.length ? after(at) : to[at - 1] === undefined ? undefined : to[at - 1]! + 1,
    from: at => find(at, 1),
    until: at => find(at, -1),
    added,
    removed,
  }
}

/** In how many cells two states of a sheet differ, counted no further than it matters. */
function areApart(one: SheetFacts, other: SheetFacts): number {
  let apart = Math.abs(one.cells.size - other.cells.size)
  for (const [place, { content, looks }] of one.cells) {
    if (apart > 1) break
    const is = other.cells.get(place)
    if (is?.content !== content || is.looks !== looks) apart += 1
  }
  return apart
}

/** The rows and columns put in or taken out between two states of a sheet; undefined when there are none. */
export function movesOf(before: SheetFacts, after: SheetFacts): Moves | undefined {
  if (areApart(before, after) < 2) return undefined
  return found(before, after, false) ?? found(before, after, true)
}

function found(before: SheetFacts, after: SheetFacts, withLooks: boolean): Moves | undefined {
  const rows = lineOf(listed(before, 1, withLooks), listed(after, 1, withLooks))
  const isNew = (at: number) => rows.added.some(([from, until]) => at >= from && at <= until)
  const columns = lineOf(
    listed(before, 0, withLooks, at => rows.to(at) !== undefined),
    listed(after, 0, withLooks, at => !isNew(at)),
  )
  return rows === SAME && columns === SAME ? undefined : { rows, columns }
}

const REFERENCE = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/u
/** A place as it is called after the moves; undefined when nothing of it is left. */
export function movedPlace(place: string, { rows, columns }: Moves): string | undefined {
  const lines = /^(\d+):(\d+)$/u.exec(place)
  if (lines !== null)
    return between(rows.from(Number(lines[1])), rows.until(Number(lines[2])), String)
  const wide = /^([A-Z]+):([A-Z]+)$/u.exec(place)
  if (wide !== null) {
    const [from, until] = [placeParts(`${wide[1]!}1`)[0], placeParts(`${wide[2]!}1`)[0]]
    return between(columns.from(from), columns.until(until), columnLetters)
  }
  if (!REFERENCE.test(place)) return place
  const [left, top, right, bottom] = rangeOf(place)
  if (!place.includes(':')) {
    const [column, row] = [columns.to(left), rows.to(top)]
    return column === undefined || row === undefined
      ? undefined
      : columnLetters(column) + String(row)
  }
  const [c1, c2, r1, r2] = [
    columns.from(left),
    columns.until(right),
    rows.from(top),
    rows.until(bottom),
  ]
  if (c1 > c2 || r1 > r2) return undefined
  return `${columnLetters(c1)}${String(r1)}:${columnLetters(c2)}${String(r2)}`
}
const between = (from: number, until: number, written: (at: number) => string) =>
  from > until ? undefined : `${written(from)}:${written(until)}`

const placesIn = (places: string, moves: Moves, mark: string) => {
  const all = places.split(mark).flatMap(place => movedPlace(place, moves) ?? [])
  return all.length === 0 ? undefined : all.sort().join(mark)
}

function movedThing(thing: Thing, all: ReadonlyMap<string, Moves>): Thing | undefined {
  const mark = thing.at.search(/!(?=[^!]*$)| › /u)
  const sheet = mark < 0 ? thing.at : thing.at.slice(0, mark)
  const moves = all.get(sheet)
  let said = thing.said.replace(
    /(<(?:f|formula\d?)>)(.*?)(?=<\/>)/gsu,
    (_, tag: string, formula: string) => tag + relocated(formula, sheet, all),
  )
  if (thing.what === 'name') said = relocated(said, '', all)
  if (moves === undefined) return { ...thing, said }
  said = said
    .replace(
      / (ref|sqref)="([^"]*)"/gu,
      (_, name: string, places: string) => ` ${name}="${placesIn(places, moves, ' ') ?? ''}"`,
    )
    .replace(/<(col|row)>(\d+)<\/>/gu, (_, side: string, at: string) => {
      const line = side === 'row' ? moves.rows : moves.columns
      return `<${side}>${String(line.from(Number(at) + 1) - 1)}</>`
    })
  if (thing.at[mark] !== '!') return { ...thing, said }
  const at = placesIn(thing.at.slice(mark + 1), moves, ',')
  return at === undefined ? undefined : { ...thing, said, at: `${sheet}!${at}` }
}

export type Moved = Readonly<{
  facts: WorkbookFacts
  /** Cells and things in what was taken out, where they were. */
  gone: readonly Thing[]
  /** Of each thing that reads another way now, how it read before. */
  before: ReadonlyMap<Thing, Thing>
  /** Of each cell that is elsewhere or reads another way, where and how it was. */
  was: ReadonlyMap<string, Readonly<{ place: string; fact: CellFact }>>
}>

/** A workbook as it would be after its rows and columns moved and all that points at them went along. */
export function afterMoves(facts: WorkbookFacts, all: ReadonlyMap<string, Moves>): Moved {
  if (all.size === 0) return { facts, gone: [], before: new Map(), was: new Map() }
  const gone: Thing[] = []
  const was = new Map<string, { place: string; fact: CellFact }>()
  const before = new Map<Thing, Thing>()
  const sheets = facts.sheets.map(({ name, cells }) => {
    const moves = all.get(name)
    const now = new Map<string, CellFact>()
    for (const [place, fact] of cells) {
      const to = moves === undefined ? place : movedPlace(place, moves)
      if (to === undefined) {
        if (fact.content !== '')
          gone.push({ at: `${name}!${place}`, what: 'cell', said: fact.content })
        continue
      }
      const content = fact.hasFormula
        ? `=${relocated(fact.content.slice(1), name, all)}`
        : fact.content
      now.set(to, content === fact.content ? fact : { ...fact, content })
      if (to !== place || content !== fact.content) was.set(`${name}!${to}`, { place, fact })
    }
    return { name, cells: now }
  })
  const things = facts.things.flatMap(thing => {
    const moved = movedThing(thing, all)
    if (moved === undefined) gone.push(thing)
    else if (moved.at !== thing.at || moved.said !== thing.said) before.set(moved, thing)
    return moved ?? []
  })
  return { facts: { sheets, things }, gone, before, was }
}
