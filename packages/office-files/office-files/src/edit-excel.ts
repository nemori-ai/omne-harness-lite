import type { OfficePackage } from './package.ts'
import { shifted } from './references.ts'
import { spliced, xmlWritten, type Splice } from './splice.ts'
import { columnLetters, columnNumber } from './table-rows.ts'
import { attributeOf, readXml, type Tag } from './xml.ts'

/** What a cell is to hold. Nothing: the cell stays, with its looks, and is empty. */
export type CellContent =
  | Readonly<{ value: string | number | boolean | null }>
  | Readonly<{ formula: string }>
export type CellEdit = Readonly<{ row: number; column: number; content: CellContent }>
/** Why a cell cannot be changed by itself. `part-of-more`: one formula fills it together with others. */
export type CellRefusal = 'part-of-more' | 'inside-merged' | 'table-header'

export type Formula = { type: string; shared: string; over: string; text: string }
export type Held = {
  row: number
  column: number
  tag: Tag
  end: number
  isEmpty: boolean
  formula: Formula | undefined
}
type Row = { number: number; tag: Tag; end: number; isEmpty: boolean; cells: Held[] }
export type Range = readonly [left: number, top: number, right: number, bottom: number]

const placeOf = (place: string): readonly [column: number, row: number] => {
  const [, letters, digits] = /^\$?([A-Z]{1,3})\$?(\d+)$/u.exec(place) ?? []
  return [columnNumber(letters ?? ''), Number(digits ?? 0)]
}
export function rangeOf(ref: string): Range {
  const [from, to] = ref.split(':')
  return [...placeOf(from ?? ''), ...placeOf(to ?? from ?? '')] as unknown as Range
}
export const isWithin = ([left, top, right, bottom]: Range, { column, row }: CellEdit | Held) =>
  column >= left && column <= right && row >= top && row <= bottom

export function sheetOf(source: string) {
  const rows: Row[] = []
  const merged: Range[] = []
  let data: Readonly<{ tag: Tag; isEmpty: boolean }> | undefined
  let dataEnd = 0
  let cell: Held | undefined
  let isFormula = false
  readXml(source, {
    open(tag, isEmpty) {
      const row = rows.at(-1)
      if (tag.name === 'sheetData') data = { tag, isEmpty }
      else if (tag.name === 'row') {
        const number = Number(attributeOf(tag, 'r') ?? (row?.number ?? 0) + 1)
        rows.push({ number, tag, end: tag.end, isEmpty, cells: [] })
      } else if (tag.name === 'c' && row !== undefined) {
        const [column, number] = placeOf(attributeOf(tag, 'r') ?? '')
        const next = (row.cells.at(-1)?.column ?? 0) + 1
        cell = {
          row: number || row.number,
          column: column || next,
          tag,
          end: tag.end,
          isEmpty,
          formula: undefined,
        }
        row.cells.push(cell)
      } else if (tag.name === 'f' && cell !== undefined) {
        isFormula = true
        cell.formula = {
          type: attributeOf(tag, 't') ?? 'normal',
          shared: attributeOf(tag, 'si') ?? '',
          over: attributeOf(tag, 'ref') ?? '',
          text: '',
        }
      } else if (tag.name === 'mergeCell') merged.push(rangeOf(attributeOf(tag, 'ref') ?? ''))
    },
    text(value) {
      if (isFormula && cell?.formula !== undefined) cell.formula.text += value
    },
    close(name, end) {
      if (name === 'f') isFormula = false
      else if (name === 'c') {
        if (cell !== undefined) cell.end = end
        cell = undefined
      } else if (name === 'row') rows.at(-1)!.end = end
      else if (name === 'sheetData') dataEnd = end
    },
  })
  return { rows, merged, data, dataEnd }
}

export const TAG_NAME = /^<([\w.-]+:)?/u
const closing = (source: string, end: number) => source.lastIndexOf('</', end - 1)

function cellWritten(
  prefix: string,
  place: string,
  style: string | undefined,
  content: CellContent,
) {
  const looks = style === undefined ? '' : ` s="${xmlWritten(style)}"`
  const cell = (type: string, inside: string) =>
    `<${prefix}c r="${place}"${looks}${type}>${inside}</${prefix}c>`
  if ('formula' in content)
    return cell('', `<${prefix}f>${xmlWritten(content.formula)}</${prefix}f>`)
  const { value } = content
  if (value === null) return `<${prefix}c r="${place}"${looks}/>`
  if (typeof value === 'string')
    return cell(
      ' t="inlineStr"',
      `<${prefix}is><${prefix}t xml:space="preserve">${xmlWritten(value)}</${prefix}t></${prefix}is>`,
    )
  if (typeof value === 'boolean')
    return cell(' t="b"', `<${prefix}v>${value ? '1' : '0'}</${prefix}v>`)
  return cell('', `<${prefix}v>${String(value)}</${prefix}v>`)
}

/** The ranges whose first row names the columns of a table: the table keeps those names a second time. */
function headersOf(pack: OfficePackage, path: string): readonly Range[] {
  const headers: Range[] = []
  for (const { type, target, isOutside } of pack.relationsOf(path)) {
    if (type !== 'table' || isOutside) continue
    readXml(pack.text(target) ?? '<none/>', {
      open(tag) {
        if (tag.name !== 'table' || attributeOf(tag, 'headerRowCount') === '0') return
        const [left, top, right] = rangeOf(attributeOf(tag, 'ref') ?? '')
        headers.push([left, top, right, top])
      },
    })
  }
  return headers
}

type Refusal = Readonly<{ edit: CellEdit; why: CellRefusal }>
function refusedOf(
  edits: readonly CellEdit[],
  held: readonly Held[],
  { merged, headers }: Readonly<{ merged: readonly Range[]; headers: readonly Range[] }>,
): readonly Refusal[] {
  const filled = held.flatMap(({ formula }) =>
    formula !== undefined && ['array', 'dataTable'].includes(formula.type)
      ? [rangeOf(formula.over)]
      : [],
  )
  const whyNot = (edit: CellEdit): CellRefusal | undefined => {
    const isOn = (range: Range) => isWithin(range, edit)
    if (filled.some(isOn)) return 'part-of-more'
    if (headers.some(isOn)) return 'table-header'
    const isCovered = (range: Range) =>
      isOn(range) && (edit.column !== range[0] || edit.row !== range[1])
    return merged.some(isCovered) ? 'inside-merged' : undefined
  }
  return edits.flatMap(edit => {
    const why = whyNot(edit)
    return why === undefined ? [] : [{ edit, why }]
  })
}

type Edited = Readonly<{ source: string; unformed: readonly string[] }>

/** A sheet with some of its cells changed. `unformed`: the cells that held a formula and hold none now. */
export function editedSheet(
  pack: OfficePackage,
  path: string,
  edits: readonly CellEdit[],
): Edited | readonly Refusal[] {
  const source = pack.text(path)!
  const sheet = sheetOf(source)
  const { rows, merged, data } = sheet
  const held = rows.flatMap(({ cells }) => cells)
  const at = new Map(held.map(each => [`${String(each.row)}:${String(each.column)}`, each]))
  const refused = refusedOf(edits, held, { merged, headers: headersOf(pack, path) })
  if (refused.length > 0 || data === undefined) return refused

  const prefix = TAG_NAME.exec(source.slice(data.tag.start, data.tag.end))?.[1] ?? ''
  const splices: Splice[] = []
  const unformed: string[] = []
  const given = new Set<Held>()
  const added = new Map<number, Map<number, string>>()
  for (const { row, column, content } of edits) {
    const place = columnLetters(column) + String(row)
    const before = at.get(`${String(row)}:${String(column)}`)
    const text = cellWritten(prefix, place, before && attributeOf(before.tag, 's'), content)
    if (before === undefined) {
      const inRow = added.get(row) ?? new Map<number, string>()
      added.set(row, inRow.set(column, text))
      continue
    }
    given.add(before)
    if (before.formula !== undefined && !('formula' in content)) unformed.push(place)
    splices.push({ start: before.tag.start, end: before.end, text })
  }
  splices.push(...freed(source, held, given, prefix))

  splices.push(...addedCells(source, sheet, added, prefix))
  return { source: spliced(source, splices), unformed }
}

type Sheet = ReturnType<typeof sheetOf>
/** Cells where none stood: each in its row, between those beside it, and a row for those that have none. */
function addedCells(
  source: string,
  { rows, data, dataEnd }: Sheet,
  added: ReadonlyMap<number, ReadonlyMap<number, string>>,
  prefix: string,
): readonly Splice[] {
  const splices: Splice[] = []
  const rowsAdded: [number, string][] = []
  const inside = (start: number, text: string) => splices.push({ start, end: start, text })
  for (const [number, cells] of added) {
    const inOrder = [...cells].sort(([a], [b]) => a - b)
    const all = inOrder.map(([, text]) => text).join('')
    const row = rows.find(each => each.number === number)
    if (row === undefined)
      rowsAdded.push([number, `<${prefix}row r="${String(number)}">${all}</${prefix}row>`])
    else if (row.isEmpty) {
      const { start, end } = row.tag
      const opened = source.slice(start, end).replace(/\s*\/>$/u, '>')
      splices.push({ start, end, text: `${opened}${all}</${prefix}row>` })
    } else
      for (const [column, text] of inOrder)
        inside(
          row.cells.find(each => each.column > column)?.tag.start ?? closing(source, row.end),
          text,
        )
  }
  rowsAdded.sort(([a], [b]) => a - b)
  if (data!.isEmpty && rowsAdded.length > 0) {
    const all = rowsAdded.map(([, text]) => text).join('')
    const { start, end } = data!.tag
    return [...splices, { start, end, text: `<${prefix}sheetData>${all}</${prefix}sheetData>` }]
  }
  for (const [number, text] of rowsAdded)
    inside(rows.find(row => row.number > number)?.tag.start ?? closing(source, dataEnd), text)
  return splices
}

/** The cells that take their formula from one that is changed: each gets it written out. */
function freed(
  source: string,
  held: readonly Held[],
  given: ReadonlySet<Held>,
  prefix: string,
): readonly Splice[] {
  const lost = new Map<string, Held>()
  for (const cell of given)
    if (cell.formula?.type === 'shared' && cell.formula.text !== '')
      lost.set(cell.formula.shared, cell)
  if (lost.size === 0) return []
  return held.flatMap(cell => {
    const from = cell.formula?.type === 'shared' ? lost.get(cell.formula.shared) : undefined
    if (from === undefined || given.has(cell) || cell.formula!.text !== '') return []
    const formula = shifted(from.formula!.text, cell.row - from.row, cell.column - from.column)
    const whole = source.slice(cell.tag.start, cell.end)
    const text = whole.replace(
      /<(?:[\w.-]+:)?f\b[^>]*?(?:\/>|>\s*<\/(?:[\w.-]+:)?f>)/u,
      () => `<${prefix}f>${xmlWritten(formula)}</${prefix}f>`,
    )
    return [{ start: cell.tag.start, end: cell.end, text }]
  })
}
