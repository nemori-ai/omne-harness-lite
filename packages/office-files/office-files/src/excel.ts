import { chartText } from './charts.ts'
import { numberKinds, shownNumber } from './excel-formats.ts'
import type { OfficePackage, Relation } from './package.ts'
import {
  columnLetters,
  columnNumber,
  linesWithin,
  oneLine,
  rowLine,
  unreadCounts,
  type Line,
  type Reading,
  type Section,
} from './reading.ts'
import { attributeOf, readXml, type Tag } from './xml.ts'

type Sheet = Readonly<{ name: string; path: string; state: string }>
type Workbook = Readonly<{
  sheets: readonly Sheet[]
  names: readonly Line[]
  calendar: 1900 | 1904
}>

const isTrue = (value: string | undefined) => value === '1' || value === 'true'
const partOf = (relations: readonly Relation[], type: string) =>
  relations.find(relation => relation.type === type && !relation.isOutside)?.target

function workbookOf(pack: OfficePackage): Workbook {
  const relations = new Map(pack.relationsOf(pack.main).map(relation => [relation.id, relation]))
  const sheets: Sheet[] = []
  const names: Line[] = []
  let calendar: Workbook['calendar'] = 1900
  let named: string | undefined
  readXml(pack.text(pack.main) ?? '', {
    open(tag) {
      if (tag.name === 'workbookPr' && isTrue(attributeOf(tag, 'date1904'))) calendar = 1904
      if (tag.name === 'sheet') {
        const relation = relations.get(
          attributeOf(tag, 'r:id') ?? attributeOf(tag, 'relationships:id') ?? '',
        )
        const state = attributeOf(tag, 'state') ?? 'visible'
        sheets.push({ name: attributeOf(tag, 'name') ?? '', path: relation?.target ?? '', state })
      }
      if (tag.name === 'definedName') {
        const name = attributeOf(tag, 'name') ?? ''
        named = name.startsWith('_xlnm.') || isTrue(attributeOf(tag, 'hidden')) ? undefined : name
        if (named !== undefined) names.push({ at: named, text: '' })
      }
    },
    text(value) {
      const last = names.at(-1)
      if (named !== undefined && last !== undefined)
        names[names.length - 1] = { at: named, text: last.text + value }
    },
    close(name) {
      if (name === 'definedName') named = undefined
    },
  })
  return { sheets, names, calendar }
}

function sharedTexts(pack: OfficePackage, path: string | undefined): readonly string[] {
  const texts: string[] = []
  const source = path === undefined ? undefined : pack.text(path)
  if (source === undefined) return texts
  let text = ''
  let isText = false
  let isSound = false
  readXml(source, {
    open({ name }) {
      if (name === 'si') text = ''
      if (name === 'rPh') isSound = true
      isText = name === 't' && !isSound
    },
    text(value) {
      if (isText) text += value
    },
    close(name) {
      if (name === 't') isText = false
      if (name === 'rPh') isSound = false
      if (name === 'si') texts.push(text)
    },
  })
  return texts
}

/** The most characters a cell of a workbook holds. */
const CELL_MOST = 32_767

type Cell = {
  column: number
  row: number
  type: string
  style: string | undefined
  value: string
  formula: string | undefined
  filled: string | undefined
}

/** Two lines are never made one: a row is a line, and each of its formulas is a line after it. */
function* rowLines(
  name: string,
  cells: readonly Cell[],
  shown: (cell: Cell) => string,
): Iterable<Line> {
  const held = cells.filter(cell => cell.value !== '' || cell.formula !== undefined)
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
    const value = cell.value === '' ? 'no value is stored' : shown(cell)
    yield { at: `${name}!${at(cell)}`, text: `=${oneLine(cell.formula)}${filled} → ${value}` }
  }
}

const list = (values: readonly string[], most = 20) =>
  values.length <= most
    ? values.join(', ')
    : `${values.slice(0, most).join(', ')} and ${String(values.length - most)} more`

export function readExcel(pack: OfficePackage, room: number): Reading {
  const kept = linesWithin(room)
  const unread = unreadCounts()
  const book = workbookOf(pack)
  const relations = pack.relationsOf(pack.main)
  const texts = sharedTexts(pack, partOf(relations, 'sharedStrings'))
  const kindOf = numberKinds(pack, partOf(relations, 'styles'))
  const shown = ({ type, value, style }: Cell): string => {
    if (type === 's') return oneLine((texts[Number(value)] ?? '').slice(0, CELL_MOST))
    if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE'
    return type === 'n' ? shownNumber(value, kindOf(style), book.calendar) : oneLine(value)
  }

  function sheetSection({ name, path, state }: Sheet): Section {
    const source = path === '' ? undefined : pack.text(path)
    const lines: Line[] = []
    const merged: string[] = []
    const hiddenRows: string[] = []
    const hiddenColumns: string[] = []
    const choices: Line[] = []
    const within: string[] = []
    let extent = ''
    let row: Cell[] = []
    let rowNumber = 0
    let cell: Cell | undefined
    let choice: { at: string; formula: string } | undefined
    const openCell = (tag: Tag) => {
      const [, letters, digits] = /^([A-Z]+)(\d+)$/u.exec(attributeOf(tag, 'r') ?? '') ?? []
      cell = {
        column: letters === undefined ? (row.at(-1)?.column ?? 0) + 1 : columnNumber(letters),
        row: digits === undefined ? rowNumber : Number(digits),
        type: attributeOf(tag, 't') ?? 'n',
        style: attributeOf(tag, 's'),
        value: '',
        formula: undefined,
        filled: undefined,
      }
      row.push(cell)
    }
    if (source === undefined)
      return { at: name, lines: [{ at: name, text: 'sheet without cells' }] }
    readXml(source, {
      open(tag) {
        within.push(tag.name)
        switch (tag.name) {
          case 'dimension':
            extent = attributeOf(tag, 'ref') ?? ''
            return
          case 'col':
            if (isTrue(attributeOf(tag, 'hidden')))
              hiddenColumns.push(
                `${columnLetters(Number(attributeOf(tag, 'min')))}:${columnLetters(Number(attributeOf(tag, 'max')))}`,
              )
            return
          case 'row':
            row = []
            rowNumber = Number(attributeOf(tag, 'r') ?? rowNumber + 1)
            if (isTrue(attributeOf(tag, 'hidden'))) hiddenRows.push(String(rowNumber))
            return
          case 'c':
            openCell(tag)
            return
          case 'f':
            if (cell === undefined || within.at(-2) !== 'c') return
            cell.formula = ''
            cell.filled = attributeOf(tag, 'ref')
            return
          case 'mergeCell':
            merged.push(attributeOf(tag, 'ref') ?? '')
            return
          case 'dataValidation':
            if (attributeOf(tag, 'type') === 'list')
              choice = { at: attributeOf(tag, 'sqref') ?? '', formula: '' }
            return
          case 'conditionalFormatting':
            unread.add('conditional formats')
        }
      },
      text(value) {
        const name = within.at(-1)
        if (cell !== undefined) {
          if (name === 'v' || (name === 't' && !within.includes('rPh'))) cell.value += value
          else if (name === 'f') cell.formula = (cell.formula ?? '') + value
        } else if (choice !== undefined && name === 'formula1') choice.formula += value
      },
      close(closed) {
        within.pop()
        if (closed === 'c') {
          // A cell filled from another holds no formula of its own: the line of that one says over which cells.
          if (cell?.formula === '') cell.formula = undefined
          cell = undefined
        } else if (closed === 'row')
          for (const line of rowLines(name, row, shown)) lines.push(kept(line))
        else if (closed === 'dataValidation' && choice !== undefined) {
          choices.push({ at: `${name}!${choice.at}`, text: `choose one of ${choice.formula}` })
          choice = undefined
        }
      },
    })
    const hung = pack.relationsOf(path).flatMap(relation => hanging(name, relation))
    const facts = [
      extent,
      state === 'visible' ? '' : 'hidden sheet',
      merged.length === 0 ? '' : `merged ${list(merged)}`,
      hiddenRows.length === 0 ? '' : `hidden rows ${list(hiddenRows)}`,
      hiddenColumns.length === 0 ? '' : `hidden columns ${list(hiddenColumns)}`,
    ].filter(fact => fact !== '')
    return {
      at: name,
      lines: [
        { at: name, text: `sheet ${facts.join('; ')}`.trim() },
        ...lines,
        ...choices,
        ...hung,
      ],
    }
  }

  function hanging(name: string, { type, target, isOutside }: Relation): readonly Line[] {
    if (isOutside) return []
    if (type === 'comments') return commentLines(name, target)
    if (type === 'pivotTable') unread.add('pivot tables')
    if (type !== 'drawing') return []
    return pack.relationsOf(target).flatMap(drawn => {
      if (drawn.type === 'chart') return [{ at: name, text: chartText(pack, drawn.target) }]
      unread.add(drawn.type === 'image' ? 'pictures' : 'drawings')
      return []
    })
  }

  function commentLines(name: string, path: string): readonly Line[] {
    const lines: Line[] = []
    let at = ''
    let text = ''
    let isText = false
    readXml(pack.text(path) ?? '<none/>', {
      open(tag) {
        if (tag.name === 'comment') [at, text] = [attributeOf(tag, 'ref') ?? '', '']
        isText = tag.name === 't'
      },
      text(value) {
        if (isText) text += value
      },
      close(closed) {
        isText = false
        if (closed === 'comment')
          lines.push({ at: `${name}!${at}`, text: `comment: ${oneLine(text)}` })
      },
    })
    return lines
  }

  const sections = book.sheets.map(sheetSection)
  const outside = relations.filter(({ type }) => type === 'externalLink').length
  unread.add('links to other workbooks', outside)
  if (pack.hasMacros) unread.add('macro projects')
  const named = book.names.map(({ at, text }) => ({ at, text: `name for ${text}` }))
  return {
    kind: 'excel',
    hasMacros: pack.hasMacros,
    sections: named.length === 0 ? sections : [...sections, { at: 'names', lines: named }],
    unread: unread.all(),
  }
}
