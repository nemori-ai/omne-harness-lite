import type { Finding } from './check.ts'
import { workbookFacts } from './excel-facts.ts'
import type { CellFact, SheetFacts } from './facts.ts'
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

export function checkedCells(pack: OfficePackage) {
  const { sheets, things } = workbookFacts(pack)
  const said: Said[] = []
  const errors: Finding[] = []
  const uncounted: Finding[] = []
  const among: Finding[] = []
  const outside: Finding[] = []
  const functions = new Map<string, string>()
  for (const sheet of sheets) {
    const { name } = sheet
    const groups = new Map<string, Spot[]>()
    const put = (group: string, place: string) =>
      void groups.set(group, [...(groups.get(group) ?? []), spotOf(place)])
    for (const [place, { content, hasFormula, stored }] of sheet.cells) {
      if (content.startsWith('s:')) said.push({ at: `${name}!${place}`, text: content.slice(2) })
      const value = hasFormula ? stored : content
      if (value?.startsWith('e:')) put(value, place)
      if (!hasFormula) continue
      if (stored === undefined) put('uncounted', place)
      if (OUTSIDE.test(content)) put('outside', place)
      for (const [, called] of content.matchAll(/_xlfn\.(?:_xlws\.)?([A-Z][A-Z0-9.]*)\(/gu))
        if (!functions.has(called!)) functions.set(called!, `${name}!${place}`)
    }
    const areas = (spots: readonly Spot[], says: string) =>
      areasOf(name, spots).map((at): Finding => ({ at, says }))
    for (const [group, spots] of groups) {
      if (group === 'uncounted') uncounted.push(...areas(spots, 'no value is stored'))
      else if (group === 'outside') outside.push(...areas(spots, 'takes from another workbook'))
      else {
        const error = group.slice(2)
        errors.push(...areas(spots, `${error}: it ${ERRORS[error] ?? 'went wrong'}`))
      }
    }
    among.push(...areas(numbersAmong(sheet), 'a number written over, between cells of one formula'))
  }
  const hidden = things.flatMap(({ at, what, said: state }): readonly Finding[] => {
    if (what === 'hidden rows' || what === 'hidden columns') return [{ at, says: what }]
    return what === 'sheet' && /hidden/iu.test(state) ? [{ at, says: 'hidden sheet' }] : []
  })
  const links = pack
    .relationsOf(pack.main)
    .filter(({ type, isOutside }) => type === 'externalLink' && !isOutside)
    .flatMap(({ target }) => pack.relationsOf(target))
    .map(({ target }): Finding => ({ at: '', says: `linked with ${target}` }))
  return { said, errors, uncounted, among, hidden, outside: [...links, ...outside], functions }
}
