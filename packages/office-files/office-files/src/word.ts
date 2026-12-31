import { chartText } from './charts.ts'
import type { OfficePackage, Relation } from './package.ts'
import { linesWithin, oneLine, rowLine, unreadCounts, type Line, type Reading } from './reading.ts'
import { attributeOf, readXml, type Tag } from './xml.ts'

/** The outline level of each style that makes a heading, by the name a paragraph calls it. */
function headingStyles(pack: OfficePackage, path: string | undefined): ReadonlySet<string> {
  const headings = new Set<string>()
  const source = path === undefined ? undefined : pack.text(path)
  if (source === undefined) return headings
  let id = ''
  readXml(source, {
    open(tag) {
      if (tag.name === 'style') id = attributeOf(tag, 'w:styleId') ?? ''
      const isNamed =
        tag.name === 'name' &&
        /^(heading \d|标题 ?\d|title)$/iu.test(attributeOf(tag, 'w:val') ?? '')
      const isLevel = tag.name === 'outlineLvl' && Number(attributeOf(tag, 'w:val') ?? 9) < 9
      if ((isNamed || isLevel) && id !== '') headings.add(id)
    },
    close(name) {
      if (name === 'style') id = ''
    },
  })
  return headings
}

type Table = { row: number; column: number; at: string; cells: { column: number; text: string }[] }
/** A paragraph being read, and the text boxes that stand in it before it goes on. */
type Paragraph = { text: string; isHeading: boolean }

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
    here: () => heading,
    paragraph: () => under(`第 ${String((paragraphs += 1))} 段`),
    table: () => under(`表 ${String((tables += 1))}`),
  }
}

const HEADING_MOST = 60

export function readWord(pack: OfficePackage, room: number): Reading {
  const kept = linesWithin(room)
  const unread = unreadCounts()
  const relations = pack.relationsOf(pack.main)
  const byId = new Map(relations.map(relation => [relation.id, relation]))
  const targetOf = (type: string) =>
    relations.find(relation => relation.type === type && !relation.isOutside)?.target
  const headings = headingStyles(pack, targetOf('styles'))
  const comments = commentsOf(targetOf('comments'))
  const sections: { at: string; lines: Line[] }[] = []

  function commentsOf(path: string | undefined): ReadonlyMap<string, string> {
    const found = new Map<string, string>()
    let id = ''
    let author = ''
    let text = ''
    let isText = false
    readXml((path === undefined ? undefined : pack.text(path)) ?? '<none/>', {
      open(tag) {
        if (tag.name === 'comment')
          [id, author, text] = [
            attributeOf(tag, 'w:id') ?? '',
            attributeOf(tag, 'w:author') ?? '',
            '',
          ]
        if (tag.name === 'p' && text !== '') text += ' '
        isText = tag.name === 't'
      },
      text(value) {
        if (isText) text += value
      },
      close(name) {
        isText = false
        if (name === 'comment')
          found.set(id, `${author === '' ? '' : `${oneLine(author)}: `}${oneLine(text)}`)
      },
    })
    return found
  }

  function readStory(path: string, start: string): void {
    const source = pack.text(path)
    if (source === undefined) return
    const places = placesOf(start)
    let section = { at: start, lines: [] as Line[] }
    sections.push(section)
    const add = (at: string, text: string) => void section.lines.push(kept({ at, text }))
    const open: Paragraph[] = []
    const tables: Table[] = []
    const cell: string[] = []
    const within: string[] = []
    let skipped = 0
    let isHidden = false
    const say = (text: string) => {
      const paragraph = open.at(-1)
      if (paragraph !== undefined) paragraph.text += text
    }
    const endParagraph = ({ text, isHeading }: Paragraph) => {
      const said = oneLine(text)
      const table = tables.at(-1)
      if (table !== undefined && open.length === 0) {
        if (said !== '') cell.push(said)
        return
      }
      if (said === '') {
        if (table === undefined && open.length === 0 && !isHeading) places.paragraph()
        return
      }
      if (isHeading && table === undefined && start === '') {
        const at = places.enter(
          said.length > HEADING_MOST ? `${said.slice(0, HEADING_MOST)}…` : said,
        )
        section = { at, lines: [] }
        sections.push(section)
        add(at, `heading: ${said}`)
      } else add(open.length > 0 ? places.under('文本框') : places.paragraph(), said)
    }
    const opened = (tag: Tag) => {
      switch (tag.name) {
        case 'p':
          open.push({ text: '', isHeading: false })
          return
        case 'pStyle': {
          const paragraph = open.at(-1)
          if (paragraph !== undefined && headings.has(attributeOf(tag, 'w:val') ?? ''))
            paragraph.isHeading = true
          return
        }
        case 'outlineLvl': {
          const paragraph = open.at(-1)
          if (
            paragraph !== undefined &&
            within.includes('pPr') &&
            Number(attributeOf(tag, 'w:val') ?? 9) < 9
          )
            paragraph.isHeading = true
          return
        }
        case 'tab':
        case 'br':
        case 'cr':
          if (within.includes('r')) say(' ')
          return
        case 'ins':
        case 'moveTo':
          if (!within.includes('rPr')) say('[+')
          return
        case 'del':
        case 'moveFrom':
          if (!within.includes('rPr')) say('[-')
          return
        case 'vanish':
          isHidden = (attributeOf(tag, 'w:val') ?? 'true') !== 'false' && within.includes('r')
          return
        case 'commentReference': {
          const comment = comments.get(attributeOf(tag, 'w:id') ?? '')
          if (comment !== undefined) say(` [comment ${comment}]`)
          return
        }
        case 'footnoteReference':
        case 'endnoteReference':
          say(`[note ${attributeOf(tag, 'w:id') ?? ''}]`)
          return
        case 'tbl': {
          const at = tables.length === 0 ? places.table() : `${tables.at(-1)!.at} 内表`
          tables.push({ row: 0, column: 0, at, cells: [] })
          return
        }
        case 'tr': {
          const table = tables.at(-1)
          if (table !== undefined) [table.row, table.column] = [table.row + 1, 0]
          return
        }
        case 'tc': {
          const table = tables.at(-1)
          if (table !== undefined) table.column += 1
          cell.length = 0
          return
        }
        case 'gridSpan': {
          const table = tables.at(-1)
          if (table !== undefined && within.includes('tcPr'))
            table.column += Math.max(0, Number(attributeOf(tag, 'w:val') ?? 1) - 1)
          return
        }
        case 'blip':
          unread.add('pictures')
          return
        case 'imagedata':
          unread.add('pictures')
          return
        case 'OLEObject':
          unread.add('embedded objects')
          return
        case 'relIds':
          unread.add('diagrams')
          return
        case 'chart': {
          const relation = byId.get(attributeOf(tag, 'r:id') ?? '')
          if (relation !== undefined) add(places.under('图表'), chartText(pack, relation.target))
        }
      }
    }
    readXml(source, {
      open(tag) {
        within.push(tag.name)
        // The same picture or box, drawn once more for programs that do not know the first form.
        if (skipped > 0 || tag.name === 'Fallback') {
          skipped += 1
          return
        }
        if (tag.name === 'r') isHidden = false
        opened(tag)
      },
      text(value) {
        const name = within.at(-1)
        if (skipped > 0 || (name !== 't' && name !== 'delText')) return
        say(isHidden ? `[hidden ${value}]` : value)
      },
      close(name) {
        within.pop()
        if (skipped > 0) {
          skipped -= 1
          return
        }
        if ((name === 'ins' || name === 'moveTo') && !within.includes('rPr')) say('+]')
        else if ((name === 'del' || name === 'moveFrom') && !within.includes('rPr')) say('-]')
        else if (name === 'p') {
          const paragraph = open.pop()
          if (paragraph !== undefined) endParagraph(paragraph)
        } else if (name === 'tc') {
          const table = tables.at(-1)
          if (table !== undefined && cell.length > 0)
            table.cells.push({ column: table.column, text: cell.join(' ') })
          cell.length = 0
        } else if (name === 'tr') {
          const table = tables.at(-1)
          const line = table === undefined ? undefined : rowLine(table.at, table.row, table.cells)
          if (line !== undefined) section.lines.push(kept(line))
          table?.cells.splice(0)
        } else if (name === 'tbl') tables.pop()
      },
    })
  }

  readStory(pack.main, '')
  const stories: readonly (readonly [string, string])[] = [
    ['header', '页眉'],
    ['footer', '页脚'],
    ['footnotes', '脚注'],
    ['endnotes', '尾注'],
  ]
  for (const [type, name] of stories) {
    const parts = relations.filter(
      (relation: Relation) => relation.type === type && !relation.isOutside,
    )
    parts.forEach((relation, index) =>
      readStory(relation.target, parts.length === 1 ? name : `${name} ${String(index + 1)}`),
    )
  }
  if (pack.hasMacros) unread.add('macro projects')
  return {
    kind: 'word',
    hasMacros: pack.hasMacros,
    sections: sections.filter(({ lines }) => lines.length > 0),
    unread: unread.all(),
  }
}
