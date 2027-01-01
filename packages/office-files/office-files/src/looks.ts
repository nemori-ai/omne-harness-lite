import { canonicals, type Canon } from './canonical.ts'
import { BUILT_IN_CODES } from './excel-formats.ts'
import type { OfficePackage } from './package.ts'
import { attributeOf, readXml } from './xml.ts'

const OFF = new Set(['0', 'false', 'none', 'baseline'])
const ON = new Set(['1', 'true', 'single'])
const SWITCHES = new Set(['b', 'i', 'strike', 'outline', 'shadow', 'condense', 'extend'])
/** A switch that is off and a switch that is not there are the same look. */
const LOOKS: Canon = {
  isSorted: true,
  without: new Set(['extLst', 'family', 'charset', 'scheme']),
  attribute: (_tag, name, value) => ((name === 'val' ? ON : OFF).has(value) ? undefined : value),
}
const nothingIn = (said: string) =>
  said
    .replace(/<\w+ val="(?:0|false|none|baseline)"><\/>/gu, '')
    .replace(/<(\w+)><\/>/gu, (whole, name: string) =>
      SWITCHES.has(name) || name === 'u' ? whole : '',
    )

/** How each style of a workbook looks, by the index a cell names it with. */
export function looksOf(
  pack: OfficePackage,
  path: string | undefined,
): Readonly<{ cell(style: string): string; rule(id: string): string }> {
  const source = path === undefined ? undefined : pack.text(path)
  if (source === undefined) return { cell: () => '', rule: () => '' }
  const under = (parent: string) =>
    canonicals(source, (_, within) => within.at(-1) === parent && within.length === 2, LOOKS).map(
      ({ said }) => nothingIn(said),
    )
  const [fonts, fills, borders] = [under('fonts'), under('fills'), under('borders')]
  const codes = new Map<number, string>()
  const looks: string[] = []
  let isInCells = false
  let aligned = ''
  readXml(source, {
    open(tag) {
      const of = (name: string) => Number(attributeOf(tag, name) ?? 0)
      if (tag.name === 'numFmt') codes.set(of('numFmtId'), attributeOf(tag, 'formatCode') ?? '')
      if (tag.name === 'cellXfs') isInCells = true
      if (!isInCells) return
      if (tag.name === 'xf') {
        const code = codes.get(of('numFmtId')) ?? BUILT_IN_CODES.get(of('numFmtId'))
        const format = code ?? `#${String(of('numFmtId'))}`
        aligned = [format, fonts[of('fontId')], fills[of('fillId')], borders[of('borderId')]].join(
          ' ',
        )
      } else if (tag.name === 'alignment' || tag.name === 'protection')
        aligned += ` ${
          tag.attributes
            .match(/[\w]+\s*=\s*"[^"]*"/gu)
            ?.filter(
              said =>
                !/^(?!locked).*="(?:0|false|general|bottom)"|^locked="(?:1|true)"/u.test(said),
            )
            .sort()
            .join(' ') ?? ''
        }`
    },
    close(name) {
      if (name === 'cellXfs') isInCells = false
      if (name === 'xf' && isInCells) looks.push(aligned.trim().replace(/\s+/gu, ' '))
    },
  })
  const rules = under('dxfs')
  return {
    cell: style => looks[Number(style)] ?? '',
    rule: id => rules[Number(id)] ?? '',
  }
}
