import type { Numbered } from './word-numbers.ts'
import { attributeOf, readTags, type Tag } from './xml.ts'

const HEADING_NAME = /^(heading \d|标题 ?\d|title)$/iu
export const isOutlined = (tag: Tag) => Number(attributeOf(tag, 'w:val') ?? 9) < 9

type Style = {
  from: string | undefined
  isHeading: boolean | undefined
  list: string | undefined
  level: number | undefined
}
export type ParagraphStyle = Readonly<{ isHeading: boolean; numbered: Numbered | undefined }>

/** What each paragraph style says, of itself or by the one it is made from. */
export function paragraphStyles(source: string): (id: string) => ParagraphStyle {
  const styles = new Map<string, Style>()
  let style: Style | undefined
  readTags(source, {
    opened: {
      style(tag) {
        style = { from: undefined, isHeading: undefined, list: undefined, level: undefined }
        styles.set(attributeOf(tag, 'w:styleId') ?? '', style)
      },
      name(tag) {
        if (style !== undefined && HEADING_NAME.test(attributeOf(tag, 'w:val') ?? ''))
          style.isHeading = true
      },
      basedOn(tag) {
        if (style !== undefined) style.from = attributeOf(tag, 'w:val')
      },
      outlineLvl(tag) {
        if (style !== undefined) style.isHeading = isOutlined(tag)
      },
      numId(tag) {
        if (style !== undefined) style.list = attributeOf(tag, 'w:val')
      },
      ilvl(tag) {
        if (style !== undefined) style.level = Number(attributeOf(tag, 'w:val') ?? 0)
      },
    },
    closed: { style: () => void (style = undefined) },
  })
  const known = new Map<string, ParagraphStyle>()
  return id => {
    const held = known.get(id)
    if (held !== undefined) return held
    const chain = madeFrom(styles, id)
    const list = firstSaid(chain, 'list')
    const level = firstSaid(chain, 'level') ?? 0
    const said = {
      isHeading: firstSaid(chain, 'isHeading') === true,
      numbered: list === undefined || list === '0' ? undefined : { list, level },
    }
    known.set(id, said)
    return said
  }
}

/** A style and those it is made from, the nearest first. Each once: a file may make two from each other. */
function madeFrom(styles: ReadonlyMap<string, Style>, id: string): readonly Style[] {
  const chain = new Set<Style>()
  for (let at: string | undefined = id; at !== undefined;) {
    const style = styles.get(at)
    if (style === undefined || chain.has(style)) break
    chain.add(style)
    at = style.from
  }
  return [...chain]
}

const firstSaid = <K extends keyof Style>(chain: readonly Style[], what: K): Style[K] | undefined =>
  chain.find(style => style[what] !== undefined)?.[what]
