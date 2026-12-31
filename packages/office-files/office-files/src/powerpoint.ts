import { chartText } from './charts.ts'
import type { OfficePackage } from './package.ts'
import {
  linesWithin,
  oneLine,
  unreadCounts,
  type Line,
  type Reading,
  type Section,
} from './reading.ts'
import { rowLine } from './table-rows.ts'
import { attributeOf, readTags, type Tag, type TagReader } from './xml.ts'

type Shape = { at: string; described: string; paragraphs: string[]; isPageNumber: boolean }
type Table = { row: number; column: number; cells: { column: number; text: string }[] }
/** What the drawings of one presentation share. */
type Told = Readonly<{
  chartOf(id: string): string | undefined
  kept(line: Line): Line
  unread: ReturnType<typeof unreadCounts>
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
      text: (value, within) => {
        if (within.at(-1) === 't' && !this.isPageField) this.paragraph += value
      },
      closed: {
        fld: () => void (this.isPageField = false),
        p: () => {
          const said = oneLine(this.paragraph)
          if (said !== '') this.shapes.at(-1)?.paragraphs.push(said)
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
    const begin = () =>
      void this.shapes.push({ at: '', described: '', paragraphs: [], isPageNumber: false })
    return {
      sld: tag => void (this.isHidden = ['0', 'false'].includes(attributeOf(tag, 'show') ?? '')),
      sp: begin,
      graphicFrame: begin,
      pic: begin,
      cNvPr: (tag: Tag) => {
        const shape = this.shapes.at(-1)
        if (shape === undefined || shape.at !== '') return
        shape.at = this.placeOf(oneLine(attributeOf(tag, 'name') ?? ''))
        shape.described = oneLine(attributeOf(tag, 'descr') ?? '')
      },
      ph: tag => {
        const shape = this.shapes.at(-1)
        if (shape !== undefined) shape.isPageNumber = attributeOf(tag, 'type') === 'sldNum'
      },
      chart: tag => {
        const chart = this.told.chartOf(attributeOf(tag, 'r:id') ?? '')
        if (chart !== undefined) this.add(this.shapes.at(-1)?.at ?? this.at, chart)
      },
    }
  }

  private textTags(): TagReader['opened'] {
    return {
      p: () => void (this.paragraph = ''),
      br: () => void (this.paragraph += ' '),
      fld: tag => void (this.isPageField = attributeOf(tag, 'type') === 'slidenum'),
      tbl: () => void (this.table = { row: 0, column: 0, cells: [] }),
      tr: () => {
        if (this.table !== undefined) this.table = { row: this.table.row + 1, column: 0, cells: [] }
      },
      tc: () => {
        if (this.table !== undefined) this.table.column += 1
        this.shapes.at(-1)?.paragraphs.splice(0)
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
    const said = this.shapes.at(-1)?.paragraphs.splice(0) ?? []
    if (said.length > 0)
      this.table?.cells.push({ column: this.table.column, text: said.join(' / ') })
  }

  private endRow(): void {
    if (this.table === undefined) return
    const line = rowLine(this.shapes.at(-1)?.at ?? this.at, this.table.row, this.table.cells)
    if (line !== undefined) this.add(line.at, line.text)
  }

  private endShape(shape: Shape | undefined): void {
    if (shape === undefined || shape.isPageNumber) return
    for (const text of shape.paragraphs) this.add(shape.at, text)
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

function slidePaths(pack: OfficePackage): readonly string[] {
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

export function readPowerPoint(pack: OfficePackage, room: number): Reading {
  const unread = unreadCounts()
  const kept = linesWithin(room)
  function drawn(path: string, at: string): Drawing {
    const byId = new Map(pack.relationsOf(path).map(({ id, target }) => [id, target]))
    const chartOf = (id: string) => {
      const chart = byId.get(id)
      return chart === undefined ? undefined : chartText(pack, chart)
    }
    const drawing = new Drawing(at, { chartOf, kept, unread })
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
      return drawn(target, notes).lines.map(({ text }) => ({ at: notes, text }))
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
