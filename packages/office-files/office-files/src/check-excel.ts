import type { Finding } from './check.ts'
import { workbookFacts } from './excel-facts.ts'
import type { CellFact, SheetFacts, Thing } from './facts.ts'
import type { OfficePackage } from './package.ts'
import { shifted } from './references.ts'
import { columnLetters, columnNumber } from './table-rows.ts'
import type { Said } from './check-words.ts'

type Spot = readonly [column: number, row: number]
const spotOf = (place: string): Spot => {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/u.exec(place)!
  return [columnNumber(letters!), Number(digits)]
}
const nameOf = ([column, row]: Spot) => `${columnLetters(column)}${String(row)}`

/** Cells that stand together, as one range: first down a column, then across columns of the same height. */
export function areasOf(sheet: string, spots: readonly Spot[]): readonly string[] {
  type Area = { left: number; right: number; top: number; bottom: number }
  const columns: Area[] = []
  for (const [column, row] of [...spots].sort(([a, b], [c, d]) => a - c || b - d)) {
    const last = columns.at(-1)
    if (last?.left === column && last.bottom === row - 1) last.bottom = row
    else columns.push({ left: column, right: column, top: row, bottom: row })
  }
  const open = new Map<string, Area>()
  const areas: Area[] = []
  for (const each of columns) {
    const height = `${String(each.top)}:${String(each.bottom)}`
    const beside = open.get(height)
    if (beside?.right === each.left - 1) beside.right = each.right
    else {
      open.set(height, each)
      areas.push(each)
    }
  }
  return areas
    .sort((a, b) => a.top - b.top || a.left - b.left)
    .map(({ left, right, top, bottom }) => {
      const [from, to] = [nameOf([left, top]), nameOf([right, bottom])]
      return `${sheet}!${from === to ? from : `${from}:${to}`}`
    })
}

/** More numbers than this between two formulas are a part of the table of their own. */
const AMONG_MOST = 3
const isNumber = ({ content }: CellFact) => content.startsWith('n:')
/** Numbers in a column where the cells above and below hold one formula, filled down. */
function numbersAmong({ cells }: SheetFacts): readonly Spot[] {
  const found: Spot[] = []
  for (const [place, fact] of cells) {
    if (!fact.hasFormula || fact.content.startsWith('={')) continue
    const [column, row] = spotOf(place)
    const between: Spot[] = []
    for (let next = row + 1; next <= row + AMONG_MOST + 1; next += 1) {
      const below = cells.get(nameOf([column, next]))
      if (below === undefined) break
      if (below.hasFormula) {
        if (below.content === shifted(fact.content, next - row, 0)) found.push(...between)
        break
      }
      if (!isNumber(below)) break
      between.push([column, next])
    }
  }
  return found
}

const ERRORS: Readonly<Record<string, string>> = {
  '#REF!': 'points at cells that are gone',
  '#DIV/0!': 'divides by nothing',
  '#NAME?': 'holds a name or a function that is not known',
  '#VALUE!': 'holds a value of the wrong kind',
  '#NUM!': 'holds a number that cannot be',
  '#N/A': 'finds nothing',
  '#NULL!': 'takes cells that do not meet',
}
const OUTSIDE = /\[\d+\]/u
const NEWER = /_xlfn\.(?:_xlws\.)?([A-Z][A-Z0-9.]*)\(/gu

/** What is found in the cells of one sheet, by what was looked for. */
function checkedSheet(sheet: SheetFacts) {
  const { name } = sheet
  const said: Said[] = []
  const errors = new Map<string, Spot[]>()
  const uncounted: Spot[] = []
  const outside: Spot[] = []
  const functions: [called: string, at: string][] = []
  for (const [place, { content, hasFormula, stored }] of sheet.cells) {
    const at = `${name}!${place}`
    if (content.startsWith('s:')) said.push({ at, text: content.slice(2) })
    const value = hasFormula ? stored : content
    if (value?.startsWith('e:')) {
      const error = value.slice(2)
      errors.set(error, [...(errors.get(error) ?? []), spotOf(place)])
    }
    if (!hasFormula) continue
    if (stored === undefined) uncounted.push(spotOf(place))
    if (OUTSIDE.test(content)) outside.push(spotOf(place))
    for (const [, called] of content.matchAll(NEWER)) functions.push([called!, at])
  }
  const areas = (spots: readonly Spot[], says: string) =>
    areasOf(name, spots).map((at): Finding => ({ at, says }))
  return {
    said,
    functions,
    errors: [...errors].flatMap(([error, spots]) =>
      areas(spots, `${error}: it ${ERRORS[error] ?? 'went wrong'}`),
    ),
    uncounted: areas(uncounted, 'no value is stored'),
    outside: areas(outside, 'takes from another workbook'),
    among: areas(
      numbersAmong(sheet),
      'a number between cells of one formula: right if it was given, wrong if it was written over',
    ),
  }
}

const hiddenOf = ({ at, what, said }: Thing): readonly Finding[] => {
  if (what === 'hidden rows' || what === 'hidden columns') return [{ at, says: what }]
  return what === 'sheet' && /hidden/iu.test(said) ? [{ at, says: 'hidden sheet' }] : []
}

export function checkedCells(pack: OfficePackage) {
  const { sheets, things } = workbookFacts(pack)
  const all = sheets.map(checkedSheet)
  const links = pack
    .relationsOf(pack.main)
    .filter(({ type, isOutside }) => type === 'externalLink' && !isOutside)
    .flatMap(({ target }) => pack.relationsOf(target))
    .map(({ target }): Finding => ({ at: '', says: `linked with ${target}` }))
  return {
    sheets,
    said: all.flatMap(({ said }) => said),
    errors: all.flatMap(({ errors }) => errors),
    uncounted: all.flatMap(({ uncounted }) => uncounted),
    among: all.flatMap(({ among }) => among),
    hidden: things.flatMap(hiddenOf),
    outside: [...links, ...all.flatMap(({ outside }) => outside)],
    /** Each newer function with the first place that uses it. */
    functions: new Map(all.flatMap(({ functions }) => functions).reverse()),
  }
}
