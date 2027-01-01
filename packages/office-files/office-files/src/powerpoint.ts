import { chartText } from './charts.ts'
import { GAP, type Piece, type Traced } from './edit-text.ts'
import type { OfficePackage } from './package.ts'
import {
  linesWithin,
  oneLine,
  unreadCounts,
  type Line,
  type Reading,
  type Section,
} from './reading.ts'
import { columnLetters, rowLine } from './table-rows.ts'
import { attributeOf, readTags, type Tag, type TagReader } from './xml.ts'

type Shape = {
  at: string
  described: string
  paragraphs: string[]
  pieces: (readonly Piece[])[]
  start: number
  isPageNumber: boolean
}
type Table = { row: number; column: number; cells: { column: number; text: string }[] }
/** What the drawings of one presentation share. */
type Told = Readonly<{
  chartOf(id: string): Omit<Line, 'at'> | undefined
  kept(line: Line): Line
  unread: ReturnType<typeof unreadCounts>
  traced(at: string, pieces: readonly Piece[], start: number): void
}>

const NOTHING = '<none/>'
const UNNAMED = '无名的框'

/** One drawing, shape by shape: a slide, or the notes under one. */
class Drawing {
  readonly lines: Line[] = []
  isHidden = false
  private readonly at: string
  private readonly told: Told
  private readonly names = new Map<string, number>()
  private readonly shapes: Shape[] = []
  private paragraph = ''
  private pieces: Piece[] = []
  private isPageField = false
  private table: Table | undefined

  constructor(at: string, told: Told) {
    this.at = at
    this.told = told
  }

  reader(): TagReader {
    const end = () => this.endShape(this.shapes.pop())
    return {
      opened: { ...this.shapeTags(), ...this.textTags(), ...this.uncounted() },
      text: (value, within, start, end) => {
        if (within.at(-1) !== 't' || this.isPageField) return
        this.paragraph += value
        this.pieces.push({ text: value, start, end })
      },
      closed: {
        fld: () => void (this.isPageField = false),
        p: () => {
          const said = oneLine(this.paragraph)
          if (said === '') return
          this.shapes.at(-1)?.paragraphs.push(said)
          this.shapes.at(-1)?.pieces.push(this.pieces)
        },
        tc: () => this.endCell(),
        tr: () => this.endRow(),
        tbl: () => void (this.table = undefined),
        sp: end,
        graphicFrame: end,
        pic: () => {
          const shape = this.shapes.pop()
          this.told.unread.add('pictures')
          if (shape !== undefined && shape.described !== '')
            this.add(shape.at, `picture: ${shape.described}`)
        },
      },
    }
  }

  private add(at: string, text: string): void {
    this.lines.push(this.told.kept({ at, text }))
  }

  private placeOf(name: string): string {
    const times = (this.names.get(name) ?? 0) + 1
    this.names.set(name, times)
    const said = name === '' ? UNNAMED : name
    return `${this.at} › ${times === 1 ? said : `${said} (${String(times)})`}`
  }

  private shapeTags(): TagReader['opened'] {
    const begin = (tag: Tag) =>
      void this.shapes.push({
        at: '',
        described: '',
        paragraphs: [],
        pieces: [],
        start: tag.start,
        isPageNumber: false,
      })
    return {
      sld: tag => void (this.isHidden = ['0', 'false'].includes(attributeOf(tag, 'show') ?? '')),
      sp: begin,
      graphicFrame: begin,
      pic: begin,
      cNvPr: (tag: Tag) => {
        const shape = this.shapes.at(-1)
        if (shape === undefined || shape.at !== '') return
        shape.at = this.placeOf(oneLine(attributeOf(tag, 'name') ?? ''))
        this.told.traced(shape.at, [], shape.start)
        shape.described = oneLine(attributeOf(tag, 'descr') ?? '')
      },
      ph: tag => {
        const shape = this.shapes.at(-1)
        if (shape !== undefined) shape.isPageNumber = attributeOf(tag, 'type') === 'sldNum'
      },
      chart: tag => {
        const chart = this.told.chartOf(attributeOf(tag, 'r:id') ?? '')
        if (chart !== undefined)
          this.lines.push(this.told.kept({ at: this.shapes.at(-1)?.at ?? this.at, ...chart }))
      },
    }
  }

  private textTags(): TagReader['opened'] {
    return {
      p: () => {
        this.paragraph = ''
        this.pieces = []
      },
      br: () => {
        this.paragraph += ' '
        this.pieces.push(GAP)
      },
      fld: tag => void (this.isPageField = attributeOf(tag, 'type') === 'slidenum'),
      tbl: () => void (this.table = { row: 0, column: 0, cells: [] }),
      tr: () => {
        if (this.table !== undefined) this.table = { row: this.table.row + 1, column: 0, cells: [] }
      },
      tc: () => {
        if (this.table !== undefined) this.table.column += 1
        this.shapes.at(-1)?.paragraphs.splice(0)
        this.shapes.at(-1)?.pieces.splice(0)
      },
    }
  }

  private uncounted(): TagReader['opened'] {
    const { unread } = this.told
    return {
      oleObj: () => unread.add('embedded objects'),
      relIds: () => unread.add('diagrams'),
      videoFile: () => unread.add('recordings'),
      audioFile: () => unread.add('recordings'),
      timing: () => unread.add('animations'),
    }
  }

  private endCell(): void {
    const shape = this.shapes.at(-1)
    const { table } = this
    if (shape === undefined || table === undefined || shape.paragraphs.length === 0) return
    table.cells.push({ column: table.column, text: shape.paragraphs.splice(0).join(' / ') })
    const at = `${shape.at}!${columnLetters(table.column)}${String(table.row)}`
    for (const pieces of shape.pieces.splice(0)) this.told.traced(at, pieces, shape.start)
  }

  private endRow(): void {
    if (this.table === undefined) return
    const line = rowLine(this.shapes.at(-1)?.at ?? this.at, this.table.row, this.table.cells)
    if (line !== undefined) this.add(line.at, line.text)
  }

  private endShape(shape: Shape | undefined): void {
    if (shape === undefined || shape.isPageNumber) return
    for (const text of shape.paragraphs) this.add(shape.at, text)
    for (const pieces of shape.pieces) this.told.traced(shape.at, pieces, shape.start)
  }
}

function commentTexts(source: string): readonly string[] {
  const texts: string[] = []
  let said = ''
  readTags(source, {
    opened: { cm: () => void (said = '') },
    text(value, within) {
      if (within.at(-1) === 'text' || within.at(-1) === 't') said += value
    },
    closed: { cm: () => void texts.push(oneLine(said)) },
  })
  return texts
}

export function slidePaths(pack: OfficePackage): readonly string[] {
  const byId = new Map(pack.relationsOf(pack.main).map(({ id, target }) => [id, target]))
  const paths: string[] = []
  readTags(pack.text(pack.main) ?? NOTHING, {
    passed: new Set(['sectionLst']),
    opened: {
      sldId: tag => void paths.push(byId.get(attributeOf(tag, 'r:id') ?? '') ?? ''),
    },
  })
  return paths
}

export function readPowerPoint(
  pack: OfficePackage,
  room: number,
  traced: Traced = () => {},
): Reading {
  const unread = unreadCounts()
  const kept = linesWithin(room)
  function drawn(path: string, at: string, isNotes = false): Drawing {
    const byId = new Map(pack.relationsOf(path).map(({ id, target }) => [id, target]))
    const chartOf = (id: string) => {
      const chart = byId.get(id)
      return chart === undefined ? undefined : { text: chartText(pack, chart), chartPart: chart }
    }
    const drawing = new Drawing(at, {
      chartOf,
      kept,
      unread,
      traced: (place, pieces, start) => traced(path, isNotes ? at : place, pieces, start),
    })
    readTags(pack.text(path) ?? NOTHING, drawing.reader())
    return drawing
  }

  const sections = slidePaths(pack).map((path, index): Section => {
    const at = `第 ${String(index + 1)} 张`
    const { lines, isHidden } = drawn(path, at)
    const beside = pack.relationsOf(path).flatMap(({ type, target, isOutside }) => {
      if (isOutside) return []
      if (type === 'comments')
        return commentTexts(pack.text(target) ?? NOTHING).map(text =>
          kept({ at: `${at} › 批注`, text }),
        )
      if (type !== 'notesSlide') return []
      const notes = `${at} › 备注`
      return drawn(target, notes, true).lines.map(({ text }) => ({ at: notes, text }))
    })
    return { at, lines: [{ at, text: isHidden ? 'slide, hidden' : 'slide' }, ...lines, ...beside] }
  })
  if (pack.hasMacros) unread.add('macro projects')
  return {
    kind: 'powerpoint',
    hasMacros: pack.hasMacros,
    isSigned: pack.isSigned,
    isSilent: sections.every(({ lines }) => lines.length === 1),
    sections,
    unread: unread.all(),
  }
}
