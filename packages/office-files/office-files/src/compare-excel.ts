import { verdicts, type Comparison, type Notice, type Verdicts } from './difference.ts'
import { COLUMNS, ROWS } from './references.ts'
import type { Range } from './edit-excel.ts'
import { flowFrom } from './excel-flow.ts'
import { workbookFacts } from './excel-facts.ts'
import {
  isSameContent,
  type CellFact,
  type SheetFacts,
  type Thing,
  type WorkbookFacts,
} from './facts.ts'
import { afterMoves, movesOf, type Moved, type Moves } from './excel-moves.ts'
import { EVERYTHING, isKnown, meantBy, type Meant } from './meant.ts'
import type { OfficePackage } from './package.ts'
import { columnLetters } from './table-rows.ts'

type Cell = Readonly<{ sheet: string; place: string }>
/** What became of the cells: those that hold something else, and how the values of the formulas among the others stand. */
type Values = Readonly<{ moved: string[]; revalued: Cell[]; kept: Cell[]; uncounted: string[] }>
type Judged = Readonly<{ meant: Meant; to: Verdicts; expected: Moved }>

const EMPTY: CellFact = { content: '', hasFormula: false, stored: undefined, looks: '' }

function compareCells(
  one: SheetFacts,
  other: SheetFacts,
  { meant, to, expected }: Judged,
  values: Values,
): void {
  const sheet = one.name
  for (const place of new Set([...one.cells.keys(), ...other.cells.keys()])) {
    const [was, is] = [one.cells.get(place) ?? EMPTY, other.cells.get(place) ?? EMPTY]
    const at = `${sheet}!${place}`
    const origin = expected.was.get(at)
    const isMeant = () =>
      meant.cell(sheet, place) || (origin !== undefined && meant.cell(sheet, origin.place))
    if (was.looks !== is.looks) to.put(isMeant(), { at, what: 'cell', how: 'looks' })
    if (!isSameContent(was.content, is.content)) {
      const how = is.content === '' ? 'gone' : was.content === '' ? 'new' : 'content'
      if (is.hasFormula && origin?.fact.content === is.content)
        to.put(false, { at, what: 'cell', how: 'left-behind' })
      else to.put(isMeant(), { at, what: 'cell', how })
      values.moved.push(at)
    } else if (is.hasFormula && was.stored !== undefined) {
      if (is.stored === undefined) values.uncounted.push(at)
      else
        (isSameContent(was.stored, is.stored) ? values.kept : values.revalued).push({
          sheet,
          place,
        })
    }
  }
}

function compareLines(moves: ReadonlyMap<string, Moves>, { meant, to, expected }: Judged): void {
  for (const [name, { rows, columns }] of moves) {
    const put = (
      what: 'rows' | 'columns',
      how: 'gone' | 'new',
      [from, until]: readonly [number, number],
    ) => {
      const range: Range = what === 'rows' ? [1, from, COLUMNS, until] : [from, 1, until, ROWS]
      const called = what === 'rows' ? String : columnLetters
      to.put(meant.lines(name, range), {
        at: `${name}!${called(from)}:${called(until)}`,
        what,
        how,
      })
    }
    for (const run of rows.removed) put('rows', 'gone', run)
    for (const run of rows.added) put('rows', 'new', run)
    for (const run of columns.removed) put('columns', 'gone', run)
    for (const run of columns.added) put('columns', 'new', run)
  }
  for (const thing of expected.gone) {
    const mark = thing.at.lastIndexOf('!')
    const isMeant =
      thing.what === 'cell'
        ? meant.cell(thing.at.slice(0, mark), thing.at.slice(mark + 1))
        : meant.thing(thing, false)
    to.put(isMeant, { at: thing.at, what: thing.what, how: 'gone' })
  }
}

const keyOf = ({ what, at }: Thing) => `${what}\n${at}`
const wholeOf = (thing: Thing) => `${keyOf(thing)}\n${thing.said}`
const grouped = (things: readonly Thing[]) => Map.groupBy(things, keyOf)
const saidBy = (things: readonly Thing[]) => things.map(wholeOf).sort().join('\n')

/** What points at cells that moved and did not go along, as it still stands. */
function leftBehind(after: readonly Thing[], { to, expected }: Judged): ReadonlySet<string> {
  const standing = new Set(after.map(wholeOf))
  const behind = new Set<string>()
  for (const [thing, origin] of expected.before) {
    if (standing.has(wholeOf(thing)) || !standing.has(wholeOf(origin))) continue
    behind.add(wholeOf(thing)).add(wholeOf(origin))
    to.put(false, { at: origin.at, what: origin.what, how: 'left-behind' })
  }
  return behind
}

function compareThings(after: readonly Thing[], apart: ReadonlySet<string>, judged: Judged): void {
  const { meant, to, expected } = judged
  const behind = leftBehind(after, judged)
  const isOnSheetApart = ({ at }: Thing) =>
    [...apart].some(name => at === name || at.startsWith(`${name}!`) || at.startsWith(`${name} › `))
  const counted = (things: readonly Thing[]) =>
    grouped(things.filter(thing => !behind.has(wholeOf(thing)) && !isOnSheetApart(thing)))
  const [was, is] = [counted(expected.facts.things), counted(after)]
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const [ones, others] = [was.get(key) ?? [], is.get(key) ?? []]
    if (ones.length === others.length && saidBy(ones) === saidBy(others)) continue
    const thing = (ones[0] ?? others[0])!
    const how = others.length === 0 ? 'gone' : ones.length === 0 ? 'new' : 'content'
    const origin = ones.map(each => expected.before.get(each)).find(each => each !== undefined)
    const isMeant =
      meant.thing(thing, how === 'new') || (origin !== undefined && meant.thing(origin, false))
    to.put(isMeant, { at: thing.at, what: thing.what, how })
  }
}

function compareSheets(
  held: WorkbookFacts,
  after: WorkbookFacts,
  { meant, to }: Judged,
): ReadonlySet<string> {
  const [was, is] = [held, after].map(({ sheets }) => sheets.map(({ name }) => name)) as [
    string[],
    string[],
  ]
  const gone = was.filter(name => !is.includes(name))
  const added = is.filter(name => !was.includes(name))
  for (const at of gone) to.put(meant.sheet(at), { at, what: 'sheet', how: 'gone' })
  for (const at of added) to.put(meant.sheet(at), { at, what: 'sheet', how: 'new' })
  const inOrder = (names: readonly string[], other: readonly string[]) =>
    names.filter(name => other.includes(name)).join('\n')
  if (inOrder(was, is) !== inOrder(is, was))
    to.put(meant.sheet(EVERYTHING), { at: EVERYTHING, what: 'order of the sheets', how: 'content' })
  return new Set([...gone, ...added])
}

function settledValues(held: WorkbookFacts, after: WorkbookFacts, expected: Moved, values: Values) {
  const fromNow = flowFrom(after, values.moved)
  const taken = expected.gone.flatMap(({ at, what }) => (what === 'cell' ? [at] : []))
  const fromBefore = taken.length === 0 ? () => false : flowFrom(held, taken)
  const isReached = ({ sheet, place }: Cell) =>
    fromNow(sheet, place) ||
    fromBefore(sheet, expected.was.get(`${sheet}!${place}`)?.place ?? place)
  const called = (cells: readonly Cell[]) => cells.map(({ sheet, place }) => `${sheet}!${place}`)
  const notices: Notice[] = [
    { what: 'not-calculated', at: values.uncounted },
    { what: 'maybe-old', at: called(values.kept.filter(isReached)) },
    { what: 'by-itself', at: called(values.revalued.filter(cell => !isReached(cell))) },
  ]
  return {
    followed: called(values.revalued.filter(isReached)),
    notices: notices.filter(({ at }) => at.length > 0),
  }
}

/** What is another in the second of two workbooks, and whether it was meant. */
export function compareWorkbooks(
  base: OfficePackage,
  now: OfficePackage,
  written: readonly string[],
): Comparison {
  const [held, after] = [workbookFacts(base), workbookFacts(now)]
  const sheets = new Map(after.sheets.map(sheet => [sheet.name, sheet]))
  const moves = new Map<string, Moves>()
  for (const sheet of held.sheets) {
    const other = sheets.get(sheet.name)
    const found = other === undefined ? undefined : movesOf(sheet, other)
    if (found !== undefined) moves.set(sheet.name, found)
  }
  const expected = afterMoves(held, moves)
  const to = verdicts()
  const judged = { meant: meantBy(written), to, expected }
  const values: Values = { moved: [], revalued: [], kept: [], uncounted: [] }
  const apart = compareSheets(held, after, judged)
  for (const sheet of expected.facts.sheets) {
    const other = sheets.get(sheet.name)
    if (other !== undefined) compareCells(sheet, other, judged, values)
  }
  compareLines(moves, judged)
  compareThings(after.things, apart, judged)
  return {
    changed: to.changed,
    beyond: to.beyond,
    ...settledValues(held, after, expected, values),
    unknown: written.filter(each => !isKnown(each, held, after)),
  }
}
