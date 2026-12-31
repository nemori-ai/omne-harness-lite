import { chartText } from './charts.ts'
import type { OfficePackage } from './package.ts'
import {
  linesWithin,
  oneLine,
  rowLine,
  unreadCounts,
  type Line,
  type Reading,
  type Section,
} from './reading.ts'
import { attributeOf, readXml } from './xml.ts'

type Shape = { name: string; paragraphs: string[]; described: string }

export function readPowerPoint(pack: OfficePackage, room: number): Reading {
  const kept = linesWithin(room)
  const unread = unreadCounts()
  const slidesById = new Map(
    pack.relationsOf(pack.main).map(relation => [relation.id, relation.target]),
  )
  const paths: string[] = []
  readXml(pack.text(pack.main) ?? '', {
    open(tag) {
      if (tag.name === 'sldId') paths.push(slidesById.get(attributeOf(tag, 'r:id') ?? '') ?? '')
    },
  })

  /** What one drawing says, shape by shape. */
  function shapesOf(
    path: string,
    at: string,
  ): Readonly<{ lines: readonly Line[]; isHidden: boolean }> {
    const relations = new Map(
      pack.relationsOf(path).map(relation => [relation.id, relation.target]),
    )
    const lines: Line[] = []
    const names = new Map<string, number>()
    const shapes: Shape[] = []
    const within: string[] = []
    let isHidden = false
    let paragraph = ''
    let table:
      | { row: number; column: number; cells: { column: number; text: string }[] }
      | undefined
    const add = (where: string, text: string) => void lines.push(kept({ at: where, text }))
    const placeOf = (name: string) => {
      const times = (names.get(name) ?? 0) + 1
      names.set(name, times)
      const said = name === '' ? '无名的框' : name
      return `${at} › ${times === 1 ? said : `${said} (${String(times)})`}`
    }
    let place = at
    let skipped = 0
    readXml(pack.text(path) ?? '<none/>', {
      open(tag) {
        within.push(tag.name)
        if (skipped > 0 || tag.name === 'Fallback') {
          skipped += 1
          return
        }
        switch (tag.name) {
          case 'sld':
            isHidden = attributeOf(tag, 'show') === '0'
            return
          case 'sp':
          case 'graphicFrame':
          case 'pic':
            shapes.push({ name: '', paragraphs: [], described: '' })
            return
          case 'cNvPr': {
            const shape = shapes.at(-1)
            if (shape === undefined || shape.name !== '') return
            shape.name = oneLine(attributeOf(tag, 'name') ?? '')
            shape.described = oneLine(attributeOf(tag, 'descr') ?? '')
            place = placeOf(shape.name)
            return
          }
          case 'p':
            paragraph = ''
            return
          case 'br':
            paragraph += ' '
            return
          case 'tbl':
            table = { row: 0, column: 0, cells: [] }
            return
          case 'tr':
            if (table !== undefined) table = { row: table.row + 1, column: 0, cells: [] }
            return
          case 'tc':
            if (table !== undefined) table = { ...table, column: table.column + 1 }
            shapes.at(-1)?.paragraphs.splice(0)
            return
          case 'chart': {
            const target = relations.get(attributeOf(tag, 'r:id') ?? '')
            if (target !== undefined) add(place, chartText(pack, target))
            return
          }
          case 'oleObj':
            unread.add('embedded objects')
            return
          case 'relIds':
            unread.add('diagrams')
            return
          case 'videoFile':
          case 'audioFile':
            unread.add('recordings')
            return
          case 'timing':
            unread.add('animations')
        }
      },
      text(value) {
        if (skipped === 0 && within.at(-1) === 't') paragraph += value
      },
      close(name) {
        within.pop()
        if (skipped > 0) {
          skipped -= 1
          return
        }
        const shape = shapes.at(-1)
        if (name === 'p' && oneLine(paragraph) !== '') shape?.paragraphs.push(oneLine(paragraph))
        if (name === 'tc' && table !== undefined && shape !== undefined) {
          if (shape.paragraphs.length > 0)
            table.cells.push({ column: table.column, text: shape.paragraphs.join(' / ') })
          shape.paragraphs.splice(0)
        }
        if (name === 'tr' && table !== undefined) {
          const line = rowLine(place, table.row, table.cells)
          if (line !== undefined) lines.push(kept(line))
        }
        if (name === 'tbl') table = undefined
        if (name !== 'sp' && name !== 'graphicFrame' && name !== 'pic') return
        shapes.pop()
        if (shape === undefined) return
        if (name === 'pic') {
          unread.add('pictures')
          if (shape.described !== '') add(place, `picture: ${shape.described}`)
        } else for (const text of shape.paragraphs) add(place, text)
      },
    })
    return { lines, isHidden }
  }

  const sections = paths.map((path, index): Section => {
    const at = `第 ${String(index + 1)} 张`
    const { lines, isHidden } = shapesOf(path, at)
    const beside = pack.relationsOf(path).flatMap(relation => {
      if (relation.isOutside) return []
      if (relation.type === 'notesSlide')
        return shapesOf(relation.target, `${at} › 备注`)
          .lines.filter(({ text }) => !/^\d+$/u.test(text))
          .map(({ text }) => ({ at: `${at} › 备注`, text }))
      return relation.type === 'comments' ? commentLines(relation.target, at) : []
    })
    return { at, lines: [{ at, text: isHidden ? 'slide, hidden' : 'slide' }, ...lines, ...beside] }
  })

  function commentLines(path: string, at: string): readonly Line[] {
    const lines: Line[] = []
    let text = ''
    let isText = false
    readXml(pack.text(path) ?? '<none/>', {
      open({ name }) {
        if (name === 'cm') text = ''
        isText = name === 'text' || name === 't'
      },
      text(value) {
        if (isText) text += value
      },
      close(name) {
        isText = false
        if (name === 'cm') lines.push(kept({ at: `${at} › 批注`, text: oneLine(text) }))
      },
    })
    return lines
  }

  if (pack.hasMacros) unread.add('macro projects')
  return { kind: 'powerpoint', hasMacros: pack.hasMacros, sections, unread: unread.all() }
}
