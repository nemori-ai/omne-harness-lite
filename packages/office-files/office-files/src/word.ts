import { chartText } from './charts.ts'
import { GAP, type Piece, type Traced } from './edit-text.ts'
import type { OfficePackage, Relation } from './package.ts'
import { linesWithin, oneLine, unreadCounts, type Line, type Reading } from './reading.ts'
import { columnLetters, rowLine } from './table-rows.ts'
import { paragraphNumbers, type Numbered } from './word-numbers.ts'
import { isOutlined, paragraphStyles, type ParagraphStyle } from './word-styles.ts'
import { symbolOf } from './word-symbols.ts'
import { attributeOf, readTags, type Tag, type TagReader } from './xml.ts'

const IS_OFF = /^(0|false|off)$/u

function commentsOf(source: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>()
  let id = ''
  let author = ''
  let said = ''
  readTags(source, {
    opened: {
      comment(tag) {
        id = attributeOf(tag, 'w:id') ?? ''
        author = oneLine(attributeOf(tag, 'w:author') ?? '')
        said = ''
      },
      p: () => void (said += ' '),
    },
    text(value, within) {
      if (within.at(-1) === 't') said += value
    },
    closed: {
      comment: () => void found.set(id, `${author === '' ? '' : `${author}: `}${oneLine(said)}`),
    },
  })
  return found
}

function placesOf(start: string) {
  const met = new Map<string, number>()
  let heading = start
  let counts = new Map<string, number>()
  const next = (kind: string) => {
    const count = (counts.get(kind) ?? 0) + 1
    counts.set(kind, count)
    return count
  }
  const under = (what: string) => (heading === '' ? what : `${heading} › ${what}`)
  return {
    under,
    here: () => heading,
    enter(title: string): string {
      const times = (met.get(title) ?? 0) + 1
      met.set(title, times)
      heading = times === 1 ? title : `${title} (${String(times)})`
      counts = new Map()
      return heading
    },
    paragraph: () => under(`第 ${String(next('段'))} 段`),
    numbered: (kind: '表' | '图表' | '文本框') => under(`${kind} ${String(next(kind))}`),
  }
}

type Table = {
  at: string
  row: number
  column: number
  /** Where the next cell begins: past all the columns this one spans. */
  next: number
  cells: { column: number; text: string }[]
  said: string[]
}
type Paragraph = {
  text: string
  pieces: Piece[]
  start: number
  style: ParagraphStyle
  isHeading: boolean | undefined
  list: string | undefined
  level: number | undefined
}
type Section = { at: string; lines: Line[] }
type Document = Readonly<{
  styleOf(id: string): ParagraphStyle
  numberOf(numbered: Numbered): string
  /** The number a note is called by, the same wherever it is asked for. */
  noteOf(kind: string, id: string): string
  comments: ReadonlyMap<string, string>
  chartOf(id: string): Omit<Line, 'at'> | undefined
  kept(line: Line): Line
  unread: ReturnType<typeof unreadCounts>
}>

const HEADING_MOST = 60
/** What a paragraph, a run or a cell was before a change that is tracked. */
const BEFORE_CHANGES = new Set(['pPrChange', 'rPrChange', 'tcPrChange', 'trPrChange'])
const FORMULA: Readonly<Record<string, readonly [begin: string, end: string]>> = {
  num: ['(', ')'],
  den: ['/(', ')'],
  sup: ['^(', ')'],
  sub: ['_(', ')'],
  rad: ['√(', ')'],
}
const countOf = (tag: Tag, otherwise: number) => {
  const count = Number(attributeOf(tag, 'w:val') ?? otherwise)
  return Number.isSafeInteger(count) && count >= 0 && count < 1000 ? count : otherwise
}

/** One text of a document: its body, or a header, a footer, the notes. Only the body is parted by its headings. */
class Story {
  readonly sections: Section[]
  private readonly document: Document
  private readonly isBody: boolean
  private places: ReturnType<typeof placesOf>
  private readonly open: Paragraph[] = []
  private readonly tables: Table[] = []
  private readonly boxes: string[] = []
  private isHidden = false
  private raised = ''
  private readonly traced: (at: string, pieces: readonly Piece[], start: number) => void

  constructor(document: Document, start: string, traced: Story['traced']) {
    this.document = document
    this.traced = traced
    this.isBody = start === ''
    this.places = placesOf(start)
    this.sections = [{ at: start, lines: [] }]
  }

  reader(): TagReader {
    return {
      passed: BEFORE_CHANGES,
      opened: {
        ...this.paragraphTags(),
        ...this.runTags(),
        ...this.formulaTags(),
        ...this.tableTags(),
        ...this.drawn(),
      },
      text: (value, within, start, end) => {
        const name = within.at(-1)
        if (name !== 't' && name !== 'delText') return
        this.open.at(-1)?.pieces.push(name === 't' ? { text: value, start, end } : GAP)
        this.say(this.raised + (this.isHidden ? `[hidden ${value}]` : value))
        this.raised = ''
      },
      closed: {
        ins: within => this.mark(within, '+]'),
        moveTo: within => this.mark(within, '+]'),
        del: within => this.mark(within, '-]'),
        moveFrom: within => this.mark(within, '-]'),
        p: () => this.endParagraph(this.open.pop()),
        tc: () => this.endCell(this.tables.at(-1)),
        tr: () => this.endRow(this.tables.at(-1)),
        tbl: () => void this.tables.pop(),
        txbxContent: () => void this.boxes.pop(),
        ...Object.fromEntries(
          Object.entries(FORMULA).map(([name, [, end]]) => [name, () => this.say(end)]),
        ),
      },
    }
  }

  private add(at: string, text: string): void {
    this.put({ at, text })
  }

  private put(line: Line): void {
    this.sections.at(-1)!.lines.push(this.document.kept(line))
  }

  private say(text: string): void {
    const paragraph = this.open.at(-1)
    if (paragraph !== undefined) paragraph.text += text
  }

  /** Beside a run it marks what was put in or taken out; among the properties of one, only its end of line. */
  private mark(within: readonly string[], sign: string): void {
    if (!within.includes('rPr')) this.say(sign)
  }

  private paragraphTags(): TagReader['opened'] {
    const { styleOf, noteOf } = this.document
    const now = (does: (paragraph: Paragraph) => void) => {
      const paragraph = this.open.at(-1)
      if (paragraph !== undefined) does(paragraph)
    }
    const note = (kind: string) => (tag: Tag) => {
      const isDivider = (attributeOf(tag, 'w:type') ?? 'normal') !== 'normal'
      this.places = placesOf(isDivider ? kind : noteOf(kind, attributeOf(tag, 'w:id') ?? ''))
    }
    return {
      footnote: note('脚注'),
      endnote: note('尾注'),
      p: tag =>
        void this.open.push({
          start: tag.start,
          text: '',
          pieces: [],
          style: styleOf(''),
          isHeading: undefined,
          list: undefined,
          level: undefined,
        }),
      pStyle: tag => now(each => (each.style = styleOf(attributeOf(tag, 'w:val') ?? ''))),
      outlineLvl: (tag, within) =>
        now(each => {
          if (within.includes('pPr')) each.isHeading = isOutlined(tag)
        }),
      numId: tag => now(each => (each.list = attributeOf(tag, 'w:val'))),
      ilvl: tag => now(each => (each.level = Number(attributeOf(tag, 'w:val') ?? 0))),
    }
  }

  private runTags(): TagReader['opened'] {
    const blank = (_: Tag, within: readonly string[]) => {
      if (!within.includes('r')) return
      this.say(' ')
      this.open.at(-1)?.pieces.push(GAP)
    }
    const note = (kind: string) => (tag: Tag) =>
      this.say(`[${this.document.noteOf(kind, attributeOf(tag, 'w:id') ?? '')}]`)
    return {
      r: () => {
        this.isHidden = false
        this.raised = ''
      },
      vanish: (tag, within) =>
        void (this.isHidden =
          within.includes('r') && !IS_OFF.test(attributeOf(tag, 'w:val') ?? '')),
      tab: blank,
      br: blank,
      cr: blank,
      ins: (_, within) => this.mark(within, '[+'),
      moveTo: (_, within) => this.mark(within, '[+'),
      del: (_, within) => this.mark(within, '[-'),
      moveFrom: (_, within) => this.mark(within, '[-'),
      footnoteReference: note('脚注'),
      endnoteReference: note('尾注'),
      noBreakHyphen: () => this.say('-'),
      sym: tag => {
        const symbol = symbolOf(attributeOf(tag, 'w:font') ?? '', attributeOf(tag, 'w:char') ?? '')
        if (symbol === undefined) this.document.unread.add('symbols')
        this.say(symbol ?? '[symbol]')
      },
      vertAlign: (tag, within) => {
        const sign = { superscript: '^', subscript: '_' }[attributeOf(tag, 'w:val') ?? '']
        if (sign !== undefined && within.includes('r')) this.raised = sign
      },
      commentReference: tag => {
        const comment = this.document.comments.get(attributeOf(tag, 'w:id') ?? '')
        if (comment !== undefined) this.say(` [comment ${comment}]`)
      },
    }
  }

  private formulaTags(): TagReader['opened'] {
    return Object.fromEntries(
      Object.entries(FORMULA).map(([name, [begin]]) => [name, () => this.say(begin)]),
    )
  }

  private tableTags(): TagReader['opened'] {
    const now = (does: (table: Table) => void) => {
      const table = this.tables.at(-1)
      if (table !== undefined) does(table)
    }
    return {
      tbl: () => {
        const around = this.tables.at(-1)
        const at = around === undefined ? this.places.numbered('表') : `${around.at} 内表`
        this.tables.push({ at, row: 0, column: 0, next: 1, cells: [], said: [] })
      },
      tr: () => now(table => Object.assign(table, { row: table.row + 1, column: 0, next: 1 })),
      gridBefore: tag => now(table => (table.next += countOf(tag, 0))),
      tc: () => now(table => Object.assign(table, { column: table.next, next: table.next + 1 })),
      gridSpan: (tag, within) =>
        now(table => {
          if (within.includes('tcPr')) table.next = table.column + Math.max(1, countOf(tag, 1))
        }),
    }
  }

  private drawn(): TagReader['opened'] {
    const { unread, chartOf } = this.document
    return {
      blip: () => unread.add('pictures'),
      imagedata: () => unread.add('pictures'),
      OLEObject: () => unread.add('embedded objects'),
      relIds: () => unread.add('diagrams'),
      altChunk: () => unread.add('inserted documents'),
      txbxContent: () => void this.boxes.push(this.places.numbered('文本框')),
      chart: tag => {
        const chart = chartOf(attributeOf(tag, 'r:id') ?? '')
        if (chart !== undefined) this.put({ at: this.places.numbered('图表'), ...chart })
      },
    }
  }

  private numbered(text: string, { style, list, level }: Paragraph): string {
    const { numbered } = style
    const of = list ?? numbered?.list
    if (of === undefined) return text
    const number = this.document.numberOf({ list: of, level: level ?? numbered?.level ?? 0 })
    return oneLine(`${number} ${text}`)
  }

  /** A paragraph of the body keeps its place in the count when nothing stands in it. */
  private endParagraph(paragraph: Paragraph | undefined): void {
    if (paragraph === undefined) return
    const text = oneLine(paragraph.text)
    const table = this.tables.at(-1)
    const isOwn = this.open.length === 0 && table === undefined
    const isHeading = this.isBody && (paragraph.isHeading ?? paragraph.style.isHeading)
    const place = isOwn && !isHeading ? this.places.paragraph() : undefined
    const at = this.placeOf(text, place, isHeading)
    if (at !== undefined) this.traced(at, paragraph.pieces, paragraph.start)
    if (text === '') return
    const said = this.numbered(text, paragraph)
    if (table !== undefined && this.open.length === 0) table.said.push(said)
    else if (isOwn && isHeading) {
      this.sections.push({ at: at!, lines: [] })
      this.add(at!, `heading: ${said}`)
    } else this.add(at!, said)
  }

  private placeOf(text: string, place: string | undefined, isHeading: boolean): string | undefined {
    if (place !== undefined) return place
    const table = this.tables.at(-1)
    if (this.open.length > 0) {
      const box = this.boxes.at(-1)
      return box ?? (text === '' ? undefined : this.places.numbered('文本框'))
    }
    if (table !== undefined) return `${table.at}!${columnLetters(table.column)}${String(table.row)}`
    if (!isHeading || text === '') return this.places.here()
    const isLong = text.length > HEADING_MOST
    return this.places.enter(isLong ? `${text.slice(0, HEADING_MOST)}…` : text)
  }

  private endCell(table: Table | undefined): void {
    const said = table?.said.splice(0) ?? []
    if (said.length > 0) table?.cells.push({ column: table.column, text: said.join(' ') })
  }

  private endRow(table: Table | undefined): void {
    if (table === undefined) return
    const line = rowLine(table.at, table.row, table.cells.splice(0))
    if (line !== undefined) this.add(line.at, line.text)
  }
}

const BESIDE: readonly (readonly [type: string, name: string])[] = [
  ['header', '页眉'],
  ['footer', '页脚'],
  ['footnotes', '脚注'],
  ['endnotes', '尾注'],
]
const NOTHING = '<none/>'

export function readWord(pack: OfficePackage, room: number, traced: Traced = () => {}): Reading {
  const unread = unreadCounts()
  const relations = pack.relationsOf(pack.main).filter(({ isOutside }) => !isOutside)
  const byId = new Map(relations.map(relation => [relation.id, relation.target]))
  const sourceOf = (type: string) => {
    const path = relations.find(relation => relation.type === type)?.target
    return (path === undefined ? undefined : pack.text(path)) ?? NOTHING
  }
  const notes = new Map<string, Map<string, number>>()
  const document: Document = {
    styleOf: paragraphStyles(sourceOf('styles')),
    numberOf: paragraphNumbers(sourceOf('numbering')),
    noteOf(kind, id) {
      const known = notes.get(kind) ?? new Map<string, number>()
      notes.set(kind, known)
      const number = known.get(id) ?? known.size + 1
      known.set(id, number)
      return `${kind} ${String(number)}`
    },
    comments: commentsOf(sourceOf('comments')),
    chartOf(id) {
      const path = byId.get(id)
      return path === undefined ? undefined : { text: chartText(pack, path), chartPart: path }
    },
    kept: linesWithin(room),
    unread,
  }
  const told = (path: string, start: string): readonly Section[] => {
    const story = new Story(document, start, (at, pieces, from) => traced(path, at, pieces, from))
    readTags(pack.text(path) ?? NOTHING, story.reader())
    return story.sections
  }
  const body = told(pack.main, '')
  const beside = BESIDE.flatMap(([type, name]) => {
    const parts = relations.filter((relation: Relation) => relation.type === type)
    return parts.flatMap(({ target }, index) =>
      told(target, parts.length === 1 ? name : `${name} ${String(index + 1)}`),
    )
  })
  const sections = [...body, ...beside].filter(({ lines }) => lines.length > 0)
  if (pack.hasMacros) unread.add('macro projects')
  return {
    kind: 'word',
    hasMacros: pack.hasMacros,
    isSigned: pack.isSigned,
    isSilent: sections.length === 0,
    sections,
    unread: unread.all(),
  }
}
