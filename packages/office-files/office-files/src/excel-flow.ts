import { takenBy } from './references.ts'
import { columnNumber } from './table-rows.ts'
import type { WorkbookFacts } from './facts.ts'

/** Ranges of more cells than this are looked through, not written out cell by cell. */
const SMALL = 64
/** So many looks at wide ranges and no more: past it everything is taken to hang together. */
const LOOKS_MOST = 50_000_000

export const placeParts = (place: string): readonly [column: number, row: number] => {
  const letters = /^[A-Z]+/u.exec(place)![0]
  return [columnNumber(letters), Number(place.slice(letters.length))]
}

/** What each name and each table stands for, as a formula would say it. */
const namesIn = ({ things }: WorkbookFacts): ReadonlyMap<string, string> =>
  new Map(
    things.flatMap(({ at, what, said }): [string, string][] => {
      if (what === 'name') return [[at.toLowerCase(), said]]
      const ref = what === 'table' ? /displayName="([^"]*)".*? ref="([^"]*)"/u.exec(said) : null
      if (ref === null) return []
      const sheet = at.slice(0, at.lastIndexOf(' › ')).replaceAll("'", "''")
      return [[ref[1]!.toLowerCase(), `'${sheet}'!${ref[2]!}`]]
    }),
  )

/** Tells of a cell whether its value can come from one of the cells that changed. */
export function flowFrom(
  facts: WorkbookFacts,
  changed: readonly string[],
): (sheet: string, place: string) => boolean {
  const named = namesIn(facts)
  const near = new Map<string, string[]>()
  const wide = new Map<
    string,
    { range: readonly [number, number, number, number]; to: string[] }[]
  >()
  const reached = new Set<string>()
  const next: string[] = []
  const reach = (cell: string) => {
    if (reached.has(cell)) return
    reached.add(cell)
    next.push(cell)
  }

  function takes(to: string, sheet: string, formula: string, depth = 0): void {
    const { cells, names, isOpen } = takenBy(formula)
    if (isOpen && changed.length > 0) reach(to)
    for (const name of names) {
      const means = named.get(name.toLowerCase())
      if (means !== undefined && depth < 8) takes(to, sheet, means, depth + 1)
    }
    for (const { sheet: other, range } of cells) {
      const from = other ?? sheet
      const [left, top, right, bottom] = range
      if ((right - left + 1) * (bottom - top + 1) <= SMALL) {
        for (let row = top; row <= bottom; row += 1)
          for (let column = left; column <= right; column += 1) {
            const key = `${from}!${String(column)},${String(row)}`
            const all = near.get(key)
            if (all === undefined) near.set(key, [to])
            else all.push(to)
          }
        continue
      }
      const all = wide.get(from) ?? []
      wide.set(from, all)
      const same = all.find(each => each.range.every((side, index) => side === range[index]))
      if (same === undefined) all.push({ range, to: [to] })
      else same.to.push(to)
    }
  }

  for (const { name, cells } of facts.sheets)
    for (const [place, { content, hasFormula }] of cells)
      if (hasFormula) takes(`${name}!${place}`, name, content.slice(1))
  for (const cell of changed) reach(cell)
  let looks = 0
  while (next.length > 0) {
    const cell = next.pop()!
    const mark = cell.lastIndexOf('!')
    const [sheet, [column, row]] = [cell.slice(0, mark), placeParts(cell.slice(mark + 1))]
    for (const to of near.get(`${sheet}!${String(column)},${String(row)}`) ?? []) reach(to)
    for (const each of wide.get(sheet) ?? []) {
      looks += 1
      const [left, top, right, bottom] = each.range
      if (column < left || column > right || row < top || row > bottom) continue
      for (const to of each.to.splice(0)) reach(to)
    }
    if (looks > LOOKS_MOST) return () => true
  }
  return (sheet, place) => reached.has(`${sheet}!${place}`)
}
