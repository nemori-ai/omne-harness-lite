import { rangeOf } from './edit-excel.ts'
import type { CellFact } from './facts.ts'
import { shifted } from './references.ts'
import { columnLetters, columnNumber } from './table-rows.ts'
import { attributeOf, readTags, type Tag } from './xml.ts'

export type CellReading = Readonly<{
  texts: readonly Readonly<{ text: string; runs: string }>[]
  looks(style: string): string
  isDated(style: string | undefined): boolean
}>
type Shared = Readonly<{ text: string; row: number; column: number }>

export const withoutBlanks = (formula: string) =>
  formula.replace(/"(?:[^"]|"")*"|\s+/gu, piece => (piece.startsWith('"') ? piece : ''))

/** The cells of a sheet, and what its rows, columns and cells are set to besides. */
export function readCells(
  source: string,
  { texts, looks, isDated }: CellReading,
  linkOf: (id: string) => string | undefined,
) {
  const plain = looks('0')
  const shared = new Map<string, Shared>()
  const hiddenRows: [number, number][] = []
  const hiddenColumns: [number, number][] = []
  const merged: string[] = []
  const links: [at: string, to: string][] = []
  const cells = new Map<string, CellFact>()
  let [row, column] = [0, 0]
  let cell: Tag | undefined
  let formula: { tag: Tag; text: string } | undefined
  let value = ''
  const isHidden = (tag: Tag) => ['1', 'true'].includes(attributeOf(tag, 'hidden') ?? '')
  const number = (tag: Tag, what: string) => Number(attributeOf(tag, what) ?? 0)

  function formulaText({ tag, text }: NonNullable<typeof formula>): string {
    const kind = attributeOf(tag, 't')
    const index = attributeOf(tag, 'si') ?? ''
    if (kind === 'array') return `{${withoutBlanks(text)}} over ${attributeOf(tag, 'ref') ?? ''}`
    if (kind === 'shared' && text !== '') shared.set(index, { text, row, column })
    const from = kind === 'shared' ? shared.get(index) : undefined
    return withoutBlanks(
      from === undefined ? text : shifted(from.text, row - from.row, column - from.column),
    )
  }

  readTags(source, {
    opened: {
      col(tag) {
        if (isHidden(tag)) hiddenColumns.push([number(tag, 'min'), number(tag, 'max')])
      },
      row(tag) {
        row = number(tag, 'r') || row + 1
        column = 0
        if (isHidden(tag)) hiddenRows.push([row, row])
      },
      c(tag) {
        cell = tag
        value = ''
        formula = undefined
        const [, letters] = /^([A-Z]{1,3})\d+$/u.exec(attributeOf(tag, 'r') ?? '') ?? []
        column = letters === undefined ? column + 1 : columnNumber(letters)
      },
      f(tag) {
        if (cell !== undefined) formula = { tag, text: '' }
      },
      mergeCell(tag) {
        merged.push(attributeOf(tag, 'ref') ?? '')
      },
      hyperlink(tag) {
        const to = [linkOf(attributeOf(tag, 'r:id') ?? ''), attributeOf(tag, 'location')]
        links.push([attributeOf(tag, 'ref') ?? '', to.filter(Boolean).join('#')])
      },
    },
    text(said, within) {
      const inside = within.at(-1)
      if (cell === undefined) return
      if (inside === 'f' && formula !== undefined) formula.text += said
      else if (inside === 'v' || (inside === 't' && !within.includes('rPh'))) value += said
    },
    closed: {
      c() {
        if (cell === undefined) return
        const fact = factOf(cell, value, formula === undefined ? '' : formulaText(formula))
        if (fact.content !== '' || fact.looks !== plain)
          cells.set(`${columnLetters(column)}${String(row)}`, fact)
        cell = undefined
      },
    },
  })

  function factOf(tag: Tag, held: string, own: string): CellFact {
    const type = attributeOf(tag, 't') ?? 'n'
    const text = type === 's' ? texts[Number(held)] : undefined
    const kept = text?.text ?? held
    const numbered = isDated(attributeOf(tag, 's')) ? 'd' : 'n'
    const worded = /^(?:s|str|inlineStr)$/u.test(type) ? 's' : type
    const as = type === 'n' ? `${numbered}:${String(Number(kept))}` : `${worded}:${kept}`
    const said = kept === '' ? '' : as
    return {
      content: own === '' ? said : `=${own}`,
      hasFormula: own !== '',
      stored: own === '' || (said === '' && type !== 'str') ? undefined : said,
      looks: looks(attributeOf(tag, 's') ?? '0') + (text?.runs ?? ''),
    }
  }

  settleMerged(cells, merged)
  return {
    cells,
    merged,
    links,
    hiddenRows: joined(hiddenRows),
    hiddenColumns: joined(hiddenColumns),
  }
}

/** Of merged cells only the first is seen. Their frame is kept by all of them, and programs part it as they like. */
function settleMerged(cells: Map<string, CellFact>, merged: readonly string[]): void {
  for (const ref of merged) {
    const [left, top, right, bottom] = rangeOf(ref)
    if ((right - left + 1) * (bottom - top + 1) > MERGED_MOST) continue
    for (let row = top; row <= bottom; row += 1)
      for (let column = left; column <= right; column += 1) {
        const place = `${columnLetters(column)}${String(row)}`
        const fact = cells.get(place)
        if (fact === undefined) continue
        const isFirst = row === top && column === left
        if (isFirst || fact.content !== '')
          cells.set(place, { ...fact, looks: isFirst ? unframed(fact.looks) : '' })
        else cells.delete(place)
      }
  }
}
const MERGED_MOST = 100_000
const unframed = (looks: string) => looks.replace(/<border>.*?<\/>(?= |$)/u, '')

function joined(ranges: [number, number][]): readonly (readonly [number, number])[] {
  const all: [number, number][] = []
  for (const [from, to] of ranges.sort(([a], [b]) => a - b)) {
    const last = all.at(-1)
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to)
    else all.push([from, to])
  }
  return all
}
