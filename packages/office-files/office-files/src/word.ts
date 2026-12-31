import { chartText } from './charts.ts'
import type { OfficePackage, Relation } from './package.ts'
import { linesWithin, oneLine, unreadCounts, type Line, type Reading } from './reading.ts'
import { rowLine } from './table-rows.ts'
import { attributeOf, readTags, type Tag, type TagReader } from './xml.ts'

const HEADING_NAME = /^(heading \d|标题 ?\d|title)$/iu
const IS_OFF = /^(0|false|off)$/u
const isOutlined = (tag: Tag) => Number(attributeOf(tag, 'w:val') ?? 9) < 9

function headingStyles(source: string): ReadonlySet<string> {
  const headings = new Set<string>()
  let id = ''
  readTags(source, {
    opened: {
      style: tag => void (id = attributeOf(tag, 'w:styleId') ?? ''),
      name(tag) {
        if (HEADING_NAME.test(attributeOf(tag, 'w:val') ?? '')) headings.add(id)
      },
      outlineLvl(tag) {
        if (isOutlined(tag)) headings.add(id)
      },
    },
  })
  headings.delete('')
  return headings
}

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

/** Where things stand in one text: under which heading, and the how-manieth of its kind there. */
function placesOf(start: string) {
  const met = new Map<string, number>()
  let heading = start
  let paragraphs = 0
  let tables = 0
  const under = (what: string) => (heading === '' ? what : `${heading} › ${what}`)
  return {
    under,
    enter(title: string): string {
      const times = (met.get(title) ?? 0) + 1
      met.set(title, times)
      heading = times === 1 ? title : `${title} (${String(times)})`
      paragraphs = 0
      tables = 0
      return heading
    },
    paragraph: () => under(`第 ${String((paragraphs += 1))} 段`),
    table: () => under(`表 ${String((tables += 1))}`),
  }
}

type Table = {
  at: string
  row: number
  column: number
  cells: { column: number; text: string }[]
  /** The paragraphs so far of the cell that is read. */
  said: string[]
}
/** A paragraph that is read, and the text boxes that stand in it before it goes on. */
type Paragraph = { text: string; isHeading: boolean }
type Section = { at: string; lines: Line[] }
/** What the texts of one document share. */
type Document = Readonly<{
  headings: ReadonlySet<string>
  comments: ReadonlyMap<string, string>
  chartOf(id: string): string | undefined
  kept(line: Line): Line
  unread: ReturnType<typeof unreadCounts>
}>

const HEADING_MOST = 60

/** One text of a document: its body, or a header, a footer, the notes. Only the body is parted by its headings. */
class Story {
  readonly sections: Section[]
  private readonly document: Document
  private readonly isBody: boolean
  private readonly places: ReturnType<typeof placesOf>
  private readonly open: Paragraph[] = []
  private readonly tables: Table[] = []
  private isHidden = false

  constructor(document: Document, start: string) {
    this.document = document
    this.isBody = start === ''
    this.places = placesOf(start)
    this.sections = [{ at: start, lines: [] }]
  }

  reader(): TagReader {
    return {
      opened: { ...this.paragraphTags(), ...this.runTags(), ...this.tableTags(), ...this.drawn() },
      text: (value, within) => {
        const name = within.at(-1)
        if (name === 't' || name === 'delText')
          this.say(this.isHidden ? `[hidden ${value}]` : value)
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
      },
    }
  }

  private add(at: string, text: string): void {
    this.sections.at(-1)!.lines.push(this.document.kept({ at, text }))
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
    const heads = (does: boolean) => {
      const paragraph = this.open.at(-1)
      if (paragraph !== undefined && does) paragraph.isHeading = true
    }
    return {
      p: () => void this.open.push({ text: '', isHeading: false }),
      pStyle: tag => heads(this.document.headings.has(attributeOf(tag, 'w:val') ?? '')),
      outlineLvl: (tag, within) => heads(within.includes('pPr') && isOutlined(tag)),
    }
  }

  private runTags(): TagReader['opened'] {
    const blank = (_: Tag, within: readonly string[]) => {
      if (within.includes('r')) this.say(' ')
    }
    const note = (tag: Tag) => this.say(`[note ${attributeOf(tag, 'w:id') ?? ''}]`)
    return {
      r: () => void (this.isHidden = false),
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
      footnoteReference: note,
      endnoteReference: note,
      commentReference: tag => {
        const comment = this.document.comments.get(attributeOf(tag, 'w:id') ?? '')
        if (comment !== undefined) this.say(` [comment ${comment}]`)
      },
    }
  }

  private tableTags(): TagReader['opened'] {
    return {
      tbl: () => {
        const around = this.tables.at(-1)
        const at = around === undefined ? this.places.table() : `${around.at} 内表`
        this.tables.push({ at, row: 0, column: 0, cells: [], said: [] })
      },
      tr: () => {
        const table = this.tables.at(-1)
        if (table !== undefined) [table.row, table.column] = [table.row + 1, 0]
      },
      tc: () => {
        const table = this.tables.at(-1)
        if (table !== undefined) table.column += 1
      },
      gridSpan: (tag, within) => {
        const table = this.tables.at(-1)
        if (table !== undefined && within.includes('tcPr'))
          table.column += Math.max(0, Number(attributeOf(tag, 'w:val') ?? 1) - 1)
      },
    }
  }

  private drawn(): TagReader['opened'] {
    const { unread, chartOf } = this.document
    return {
      blip: () => unread.add('pictures'),
      imagedata: () => unread.add('pictures'),
      OLEObject: () => unread.add('embedded objects'),
      relIds: () => unread.add('diagrams'),
      chart: tag => {
        const chart = chartOf(attributeOf(tag, 'r:id') ?? '')
        if (chart !== undefined) this.add(this.places.under('图表'), chart)
      },
    }
  }

  private endParagraph(paragraph: Paragraph | undefined): void {
    const said = oneLine(paragraph?.text ?? '')
    const isHeading = paragraph?.isHeading === true
    const table = this.tables.at(-1)
    if (this.open.length > 0) {
      if (said !== '') this.add(this.places.under('文本框'), said)
    } else if (table !== undefined) {
      if (said !== '') table.said.push(said)
    } else if (isHeading && this.isBody) {
      if (said !== '') this.enter(said)
    } else {
      const at = this.places.paragraph()
      if (said !== '') this.add(at, said)
    }
  }

  private enter(title: string): void {
    const isLong = title.length > HEADING_MOST
    const at = this.places.enter(isLong ? `${title.slice(0, HEADING_MOST)}…` : title)
    this.sections.push({ at, lines: [] })
    this.add(at, `heading: ${title}`)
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

export function readWord(pack: OfficePackage, room: number): Reading {
  const unread = unreadCounts()
  const relations = pack.relationsOf(pack.main).filter(({ isOutside }) => !isOutside)
  const byId = new Map(relations.map(relation => [relation.id, relation.target]))
  const sourceOf = (type: string) => {
    const path = relations.find(relation => relation.type === type)?.target
    return (path === undefined ? undefined : pack.text(path)) ?? NOTHING
  }
  const document: Document = {
    headings: headingStyles(sourceOf('styles')),
    comments: commentsOf(sourceOf('comments')),
    chartOf(id) {
      const path = byId.get(id)
      return path === undefined ? undefined : chartText(pack, path)
    },
    kept: linesWithin(room),
    unread,
  }
  const told = (path: string, start: string): readonly Section[] => {
    const story = new Story(document, start)
    readTags(pack.text(path) ?? NOTHING, story.reader())
    return story.sections
  }
  const beside = BESIDE.flatMap(([type, name]) => {
    const parts = relations.filter((relation: Relation) => relation.type === type)
    return parts.flatMap(({ target }, index) =>
      told(target, parts.length === 1 ? name : `${name} ${String(index + 1)}`),
    )
  })
  const sections = [...told(pack.main, ''), ...beside].filter(({ lines }) => lines.length > 0)
  if (pack.hasMacros) unread.add('macro projects')
  return { kind: 'word', hasMacros: pack.hasMacros, sections, unread: unread.all() }
}
