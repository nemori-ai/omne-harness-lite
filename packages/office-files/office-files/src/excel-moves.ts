import { rangeOf } from './edit-excel.ts'
import type { CellFact, SheetFacts, Thing, WorkbookFacts } from './facts.ts'
import { placeParts } from './excel-flow.ts'
import { relocated, skeletonOf } from './references.ts'
import { pairedUp } from './pairs.ts'
import { columnLetters } from './table-rows.ts'

export type Line = Readonly<{
  to(at: number): number | undefined
  /** The nearest that is still there, from `at` on and back from it. */
  from(at: number): number
  until(at: number): number
  added: readonly (readonly [from: number, to: number])[]
  removed: readonly (readonly [from: number, to: number])[]
}>
export type Moves = Readonly<{ rows: Line; columns: Line }>

/** Cells of a column that count its rows: the one above or below has the number before or after it. */
function numbering({ cells }: SheetFacts): (place: string) => boolean {
  const partsOf = (place: string) => {
    const { content = '', hasFormula = true } = cells.get(place) ?? {}
    return hasFormula ? null : /^(.*?)(\d+)$/su.exec(content)
  }
  return place => {
    const [, prefix, number] = partsOf(place) ?? []
    const [column, row] = placeParts(place)
    return [-1, 1].some(step => {
      const [, other, next] = partsOf(columnLetters(column) + String(row + step)) ?? []
      return number !== undefined && other === prefix && Number(next) === Number(number) + step
    })
  }
}

function listed(
  sheet: SheetFacts,
  side: 0 | 1,
  withLooks: boolean,
  isIn: (place: string, other: number) => boolean = () => true,
) {
  const all: string[][] = []
  for (const [place, { content, hasFormula, looks }] of sheet.cells) {
    if (content === '' && !withLooks) continue
    const parts = placeParts(place)
    if (!isIn(place, parts[1 - side]!)) continue
    const at = parts[side]
    ;(all[at - 1] ??= []).push(
      (hasFormula ? skeletonOf(content) : content) + (withLooks ? looks : ''),
    )
  }
  return Array.from(all, each => each?.join('\n') ?? '')
}

const SAME: Line = { to: at => at, from: at => at, until: at => at, added: [], removed: [] }

function runs(numbers: readonly number[]): readonly (readonly [number, number])[] {
  const all: [number, number][] = []
  for (const each of numbers) {
    const last = all.at(-1)
    if (last !== undefined && last[1] === each - 1) last[1] = each
    else all.push([each, each])
  }
  return all
}

type Said = readonly string[]
function shareOf(was: string, is: string): number {
  const [cells, now] = [was.split('\n'), new Set(is.split('\n'))]
  return cells.filter(each => now.has(each)).length / cells.length
}
/** How much is another when each becomes what it is paired with: a line counts as far as its cells differ. */
function costOf(one: Said, other: Said, to: readonly (number | undefined)[]): number {
  const taken = new Set(to)
  const apart = one.map((was, at) => {
    const is = to[at] === undefined ? undefined : other[to[at]]
    return is === was ? 0 : 1 - (is === undefined ? 0 : shareOf(was, is))
  })
  return apart.reduce((sum, each) => sum + each, 0) + other.filter((_, at) => !taken.has(at)).length
}

/** `bare` says of each line what can be told from it when its number is another. */
function lineOf(one: Said, other: Said, bare?: () => readonly [Said, Said]): Line {
  const length = Math.max(one.length, other.length)
  let apart = 0
  for (let at = 0; at < length; at += 1) if ((one[at] ?? '') !== (other[at] ?? '')) apart += 1
  if (apart < 2) return SAME
  const stays = one.map((_, at) => (at < other.length ? at : undefined))
  let [to, cost] = [stays as readonly (number | undefined)[], costOf(one, other, stays)]
  const tried = ([was, is]: readonly [Said, Said]) => {
    const found = pairedUp(was, is)
    const least = found === undefined ? cost : costOf(one, other, found)
    if (found !== undefined && least < cost) [to, cost] = [found, least]
  }
  tried([one, other])
  const unlike = to.filter((each, at) => each !== undefined && one[at] !== other[each]).length
  if (bare !== undefined && unlike > 1) tried(bare())
  if (!to.some((each, at) => each !== undefined && each !== at)) return SAME
  const taken = new Set(to)
  const removed = runs(to.flatMap((each, at) => (each === undefined ? [at + 1] : [])))
  const added = runs(other.flatMap((_, at) => (taken.has(at) ? [] : [at + 1])))
  const left = new Set(
    to.flatMap((each, at) => (each === undefined && one[at] !== '' ? [one[at]] : [])),
  )
  // A row that stands elsewhere now was put in another order: nothing that points there goes along.
  if (other.some((said, at) => !taken.has(at) && left.has(said))) return SAME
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
  const rows = lineOf(listed(before, 1, withLooks), listed(after, 1, withLooks), () => {
    const [numbersBefore, numbersAfter] = [numbering(before), numbering(after)]
    return [
      listed(before, 1, withLooks, place => !numbersBefore(place)),
      listed(after, 1, withLooks, place => !numbersAfter(place)),
    ]
  })
  const isNew = (at: number) => rows.added.some(([from, until]) => at >= from && at <= until)
  const columns = lineOf(
    listed(before, 0, withLooks, (_, at) => rows.to(at) !== undefined),
    listed(after, 0, withLooks, (_, at) => !isNew(at)),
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
  gone: readonly Thing[]
  before: ReadonlyMap<Thing, Thing>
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
