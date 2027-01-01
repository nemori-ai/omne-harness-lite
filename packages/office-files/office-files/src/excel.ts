import { chartText } from './charts.ts'
import { numberKinds, shownNumber } from './excel-formats.ts'
import type { OfficePackage, Relation } from './package.ts'
import {
  linesWithin,
  oneLine,
  unreadCounts,
  type Line,
  type Reading,
  type Section,
} from './reading.ts'
import { columnLetters, columnNumber, rowLine } from './table-rows.ts'
import { attributeOf, readTags, type Tag, type TagReader } from './xml.ts'

type Sheet = Readonly<{ name: string; path: string; state: string; id: string }>
type Workbook = Readonly<{
  sheets: readonly Sheet[]
  names: readonly Line[]
  calendar: 1900 | 1904
}>

const isTrue = (value: string | undefined) => value === '1' || value === 'true'
export const partOf = (relations: readonly Relation[], type: string) =>
  relations.find(relation => relation.type === type && !relation.isOutside)?.target

export function workbookOf(pack: OfficePackage): Workbook {
  const relations = new Map(pack.relationsOf(pack.main).map(relation => [relation.id, relation]))
  const sheets: Sheet[] = []
  const names: Line[] = []
  let calendar: Workbook['calendar'] = 1900
  let formula = ''
  let named = ''
  readTags(pack.text(pack.main) ?? '', {
    opened: {
      workbookPr(tag) {
        if (isTrue(attributeOf(tag, 'date1904'))) calendar = 1904
      },
      sheet(tag) {
        const id = attributeOf(tag, 'r:id') ?? attributeOf(tag, 'relationships:id') ?? ''
        const path = relations.get(id)?.target ?? ''
        const state = attributeOf(tag, 'state') ?? 'visible'
        const sheetId = attributeOf(tag, 'sheetId') ?? ''
        sheets.push({ name: attributeOf(tag, 'name') ?? '', path, state, id: sheetId })
      },
      definedName(tag) {
        const name = attributeOf(tag, 'name') ?? ''
        named = name.startsWith('_xlnm.') || isTrue(attributeOf(tag, 'hidden')) ? '' : name
        formula = ''
      },
    },
    text: value => void (formula += value),
    closed: {
      definedName() {
        if (named !== '') names.push({ at: named, text: `name for ${oneLine(formula)}` })
      },
    },
  })
  return { sheets, names, calendar }
}

function sharedTexts(source: string): readonly string[] {
  const texts: string[] = []
  let text = ''
  readTags(source, {
    opened: { si: () => void (text = '') },
    text(value, within) {
      if (within.at(-1) === 't' && !within.includes('rPh')) text += value
    },
    closed: { si: () => void texts.push(text) },
  })
  return texts
}

const NOTHING = '<none/>'
/** The most characters a cell of a workbook holds. */
const CELL_MOST = 32_767

type Cell = {
  column: number
  row: number
  type: string
  style: string | undefined
  /** Undefined: the file keeps none. */
  value: string | undefined
  formula: string | undefined
  filled: string | undefined
}

/** Two lines are never made one: a row is a line, and each of its formulas is a line after it. */
function* rowLines(
  name: string,
  cells: readonly Cell[],
  shown: (cell: Cell) => string,
): Iterable<Line> {
  const held = cells.filter(cell => (cell.value ?? '') !== '' || cell.formula !== undefined)
  const [first] = held
  if (first === undefined) return
  const at = (cell: Cell) => `${columnLetters(cell.column)}${String(cell.row)}`
  const line = rowLine(
    name,
    first.row,
    held.map(cell => ({ column: cell.column, text: shown(cell) })),
  )
  if (line !== undefined) yield line
  for (const cell of held) {
    if (cell.formula === undefined) continue
    const filled = cell.filled === undefined ? '' : ` filled over ${cell.filled}`
    const value = cell.value === undefined ? 'no value is stored' : shown(cell) || '""'
    yield { at: `${name}!${at(cell)}`, text: `=${oneLine(cell.formula)}${filled} → ${value}` }
  }
}

function rangesOf(numbers: readonly number[]): readonly string[] {
  const ranges: [number, number][] = []
  for (const number of numbers) {
    const last = ranges.at(-1)
    if (last?.[1] === number - 1) last[1] = number
    else ranges.push([number, number])
  }
  return ranges.map(([from, to]) => (from === to ? String(from) : `${String(from)}:${String(to)}`))
}

const BESIDE_NAME_MOST = 200
const PRINT_CODES = /&(?:&|"[^"]*"|\d+|K[0-9A-F]{6}|[A-Z])/gu

type Told = Readonly<{
  shown(cell: Cell): string
  kept(line: Line): Line
  unread: ReturnType<typeof unreadCounts>
}>

/** One sheet as it is read: its rows as lines, and what holds for all of it. */
class SheetReading {
  private readonly lines: Line[] = []
  private readonly choices: Line[] = []
  private readonly merged: string[] = []
  private readonly hiddenRows: number[] = []
  private readonly printed = new Map<string, string>()
  private readonly hiddenColumns: string[] = []
  private readonly sheet: Sheet
  private readonly told: Told
  private extent = ''
  private row: Cell[] = []
  private rowNumber = 0
  private cell: Cell | undefined
  private printing = ''
  private choice = { isList: false, at: '', formula: '' }

  constructor(sheet: Sheet, told: Told) {
    this.sheet = sheet
    this.told = told
  }

  reader(): TagReader {
    return {
      opened: { ...this.sheetTags(), ...this.cellTags() },
      text: (value, within) => this.text(value, within),
      closed: {
        ...this.printedEnds(),
        c: () => this.endCell(),
        dataValidation: () => {
          const { isList, at, formula } = this.choice
          if (!isList) return
          this.choices.push(
            this.told.kept({
              at: `${this.sheet.name}!${at}`,
              text: `choose one of ${oneLine(formula)}`,
            }),
          )
        },
        row: () => {
          for (const line of rowLines(this.sheet.name, this.row, this.told.shown))
            this.lines.push(this.told.kept(line))
        },
      },
    }
  }

  section(hung: readonly Line[]): Section {
    const { name, state } = this.sheet
    const facts = [this.extent, state === 'visible' ? '' : 'hidden sheet']
    const long: Line[] = []
    const add = (what: string, values: readonly string[]) => {
      if (values.length === 0) return
      const text = `${what} ${values.join(', ')}`
      if (text.length > BESIDE_NAME_MOST) long.push(this.told.kept({ at: name, text }))
      facts.push(
        text.length > BESIDE_NAME_MOST
          ? `${what} ${String(values.length)} ranges, listed below`
          : text,
      )
    }
    add('merged', this.merged)
    add('hidden rows', rangesOf(this.hiddenRows))
    add('hidden columns', this.hiddenColumns)
    const said = facts.filter(fact => fact !== '').join('; ')
    const about = { at: name, text: `sheet ${said}`.trim() }
    const printed = [...this.printed].map(([where, text]) => ({ at: `${name} › ${where}`, text }))
    return {
      at: name,
      lines: [about, ...this.lines, ...this.choices, ...hung, ...printed, ...long],
    }
  }

  /** What is printed above and below every page, without the codes for its place, its font and its numbers. */
  private printedEnds(): NonNullable<TagReader['closed']> {
    const end = (where: string) => () => {
      const said = oneLine(this.printing.replace(PRINT_CODES, code => (code === '&&' ? '&' : ' ')))
      this.printing = ''
      const before = this.printed.get(where)
      if (said === '' || before?.split(' / ').includes(said)) return
      this.printed.set(where, before === undefined ? said : `${before} / ${said}`)
    }
    const [above, below] = [end('页眉'), end('页脚')]
    return {
      oddHeader: above,
      evenHeader: above,
      firstHeader: above,
      oddFooter: below,
      evenFooter: below,
      firstFooter: below,
    }
  }

  private sheetTags(): TagReader['opened'] {
    return {
      dimension: tag => void (this.extent = attributeOf(tag, 'ref') ?? ''),
      col: tag => {
        if (!isTrue(attributeOf(tag, 'hidden'))) return
        const end = (name: string) => columnLetters(Number(attributeOf(tag, name)))
        this.hiddenColumns.push(`${end('min')}:${end('max')}`)
      },
      mergeCell: tag => void this.merged.push(attributeOf(tag, 'ref') ?? ''),
      conditionalFormatting: () => this.told.unread.add('conditional formats'),
      dataValidation: tag => {
        const isList = attributeOf(tag, 'type') === 'list'
        this.choice = { isList, at: attributeOf(tag, 'sqref') ?? '', formula: '' }
      },
    }
  }

  private cellTags(): TagReader['opened'] {
    return {
      row: tag => {
        this.row = []
        this.rowNumber = Number(attributeOf(tag, 'r') ?? this.rowNumber + 1)
        if (isTrue(attributeOf(tag, 'hidden'))) this.hiddenRows.push(this.rowNumber)
      },
      c: tag => {
        this.cell = this.cellOf(tag)
        this.row.push(this.cell)
      },
      v: () => {
        if (this.cell !== undefined) this.cell.value ??= ''
      },
      f: tag => {
        if (this.cell === undefined) return
        this.cell.formula = ''
        this.cell.filled = attributeOf(tag, 'ref')
      },
    }
  }

  private cellOf(tag: Tag): Cell {
    const [, letters, digits] = /^([A-Z]{1,3})(\d+)$/u.exec(attributeOf(tag, 'r') ?? '') ?? []
    return {
      column: letters === undefined ? (this.row.at(-1)?.column ?? 0) + 1 : columnNumber(letters),
      row: digits === undefined ? this.rowNumber : Number(digits),
      type: attributeOf(tag, 't') ?? 'n',
      style: attributeOf(tag, 's'),
      value: undefined,
      formula: undefined,
      filled: undefined,
    }
  }

  private text(value: string, within: readonly string[]): void {
    const { cell } = this
    const name = within.at(-1)
    if (cell === undefined) this.textBeside(value, within)
    else if (name === 'f') cell.formula = (cell.formula ?? '') + value
    else if (name === 'v' || (name === 't' && !within.includes('rPh')))
      cell.value = (cell.value ?? '') + value
  }

  private textBeside(value: string, within: readonly string[]): void {
    if (within.slice(-2).includes('formula1')) this.choice.formula += value
    else if (within.at(-1) === 'sqref') this.choice.at += value
    else if (within.includes('headerFooter')) this.printing += value
  }

  /** A cell filled from another holds no formula of its own: the line of that one says over which cells. */
  private endCell(): void {
    if (this.cell?.formula === '') this.cell.formula = undefined
    if (this.cell?.value === '' && this.cell.type !== 'str') this.cell.value = undefined
    this.cell = undefined
  }
}

function drawnLines(pack: OfficePackage, path: string, name: string, told: Told): readonly Line[] {
  const byId = new Map(pack.relationsOf(path).map(({ id, target }) => [id, target]))
  const lines: Line[] = []
  let boxes = 0
  let charts = 0
  let said = ''
  readTags(pack.text(path) ?? NOTHING, {
    opened: {
      sp: () => void (said = ''),
      p: () => void (said += ' '),
      pic: () => told.unread.add('pictures'),
      relIds: () => told.unread.add('diagrams'),
      chart(tag) {
        const chart = byId.get(attributeOf(tag, 'r:id') ?? '')
        if (chart === undefined) return
        charts += 1
        lines.push(
          told.kept({
            at: `${name} › 图表 ${String(charts)}`,
            text: chartText(pack, chart),
            chartPart: chart,
          }),
        )
      },
    },
    text(value, within) {
      if (within.at(-1) === 't') said += value
    },
    closed: {
      sp() {
        if (oneLine(said) === '') return
        boxes += 1
        lines.push(told.kept({ at: `${name} › 文本框 ${String(boxes)}`, text: oneLine(said) }))
      },
    },
  })
  return lines
}

function commentLines(source: string, name: string, kept: Told['kept']): readonly Line[] {
  const lines: Line[] = []
  let at = ''
  let said = ''
  readTags(source, {
    opened: {
      comment(tag) {
        at = attributeOf(tag, 'ref') ?? ''
        said = ''
      },
    },
    text(value, within) {
      if (within.at(-1) === 't') said += value
    },
    closed: {
      comment: () =>
        void lines.push(kept({ at: `${name}!${at}`, text: `comment: ${oneLine(said)}` })),
    },
  })
  return lines
}

export function readExcel(pack: OfficePackage, room: number): Reading {
  const unread = unreadCounts()
  const book = workbookOf(pack)
  const relations = pack.relationsOf(pack.main)
  const stylesPath = partOf(relations, 'styles')
  const textsPath = partOf(relations, 'sharedStrings')
  const texts = sharedTexts((textsPath === undefined ? undefined : pack.text(textsPath)) ?? NOTHING)
  const kindOf = numberKinds(pack, stylesPath)
  const shown = ({ type, value, style }: Cell): string => {
    if (value === undefined) return ''
    if (type === 's') return oneLine((texts[Number(value)] ?? '').slice(0, CELL_MOST))
    if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE'
    return type === 'n' ? shownNumber(value, kindOf(style), book.calendar) : oneLine(value)
  }
  const told: Told = { shown, kept: linesWithin(room), unread }

  function hanging(name: string, { type, target, isOutside }: Relation): readonly Line[] {
    if (isOutside) return []
    if (type === 'comments') return commentLines(pack.text(target) ?? NOTHING, name, told.kept)
    if (type === 'pivotTable') unread.add('pivot tables')
    if (type === 'oleObject' || type === 'package') unread.add('embedded objects')
    if (type !== 'drawing') return []
    return drawnLines(pack, target, name, told)
  }

  const sections = book.sheets.map((sheet): Section => {
    const { name, path } = sheet
    const source = path === '' ? undefined : pack.text(path)
    if (source === undefined)
      return { at: name, lines: [{ at: name, text: 'sheet without cells' }] }
    const reading = new SheetReading(sheet, told)
    readTags(source, reading.reader())
    return reading.section(pack.relationsOf(path).flatMap(relation => hanging(name, relation)))
  })
  unread.add(
    'links to other workbooks',
    relations.filter(({ type }) => type === 'externalLink').length,
  )
  if (pack.hasMacros) unread.add('macro projects')
  return {
    kind: 'excel',
    hasMacros: pack.hasMacros,
    isSigned: pack.isSigned,
    isSilent: book.names.length === 0 && sections.every(({ lines }) => lines.length === 1),
    sections:
      book.names.length === 0 ? sections : [...sections, { at: 'names', lines: book.names }],
    unread: unread.all(),
  }
}
