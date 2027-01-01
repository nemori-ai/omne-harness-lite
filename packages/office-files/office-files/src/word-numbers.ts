import { attributeOf, readTags, type Tag } from './xml.ts'

type Level = { start: number; format: string; says: string; isLegal: boolean }
type List = Readonly<{ abstract: string; starts: Map<number, number> }>
export type Numbered = Readonly<{ list: string; level: number }>

const DIGITS = '零一二三四五六七八九'
const FORMAL = '零壹贰叁肆伍陆柒捌玖'

function counted(value: number, digits: string, units: readonly string[]): string {
  if (value <= 0 || value > 9999) return String(value)
  const places = [...String(value)].map(Number)
  const said = places
    .map((digit, at) => (digit === 0 ? '0' : digits[digit]! + units[places.length - 1 - at]!))
    .join('')
    .replace(/0+$/u, '')
    .replace(/0+/gu, digits[0]!)
  return value >= 10 && value < 20 && digits === DIGITS ? said.slice(1) : said
}

const ROMAN: readonly (readonly [number, string])[] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
]
function roman(value: number): string {
  if (value > 9999) return String(value)
  let rest = value
  return ROMAN.map(([worth, sign]) => {
    const times = Math.floor(rest / worth)
    rest -= times * worth
    return sign.repeat(times)
  }).join('')
}
const lettered = (value: number): string =>
  value > 780
    ? String(value)
    : String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.ceil(value / 26))
const chinese = (value: number) => counted(value, DIGITS, ['', '十', '百', '千'])
const formal = (value: number) => counted(value, FORMAL, ['', '拾', '佰', '仟'])
const circled = (value: number) =>
  value >= 1 && value <= 20 ? String.fromCodePoint(0x245f + value) : String(value)

const FORMATS: Readonly<Record<string, (value: number) => string>> = {
  chineseCounting: chinese,
  chineseCountingThousand: chinese,
  japaneseCounting: chinese,
  taiwaneseCounting: chinese,
  taiwaneseCountingThousand: chinese,
  ideographDigital: value => [...String(value)].map(digit => DIGITS[Number(digit)]).join(''),
  chineseLegalSimplified: formal,
  ideographLegalTraditional: formal,
  lowerLetter: lettered,
  upperLetter: value => lettered(value).toUpperCase(),
  lowerRoman: roman,
  upperRoman: value => roman(value).toUpperCase(),
  decimalZero: value => String(value).padStart(2, '0'),
  decimalEnclosedCircle: circled,
  decimalEnclosedCircleChinese: circled,
}
const SILENT = new Set(['bullet', 'none'])

const numberOf = (tag: Tag, name = 'w:val') => Number(attributeOf(tag, name) ?? 0)

type Numbering = Readonly<{
  levels: ReadonlyMap<string, ReadonlyMap<number, Level>>
  lists: ReadonlyMap<string, List>
}>
function numberingOf(source: string): Numbering {
  const levels = new Map<string, Map<number, Level>>()
  const lists = new Map<string, List>()
  let abstract = new Map<number, Level>()
  let level: Level | undefined
  let list: { id: string; abstract: string; starts: Map<number, number> } | undefined
  let overridden = 0
  readTags(source, {
    opened: {
      abstractNum(tag) {
        abstract = new Map()
        levels.set(attributeOf(tag, 'w:abstractNumId') ?? '', abstract)
      },
      lvl(tag) {
        level = { start: 1, format: 'decimal', says: '', isLegal: false }
        if (list === undefined) abstract.set(numberOf(tag, 'w:ilvl'), level)
      },
      start(tag) {
        if (level !== undefined) level.start = numberOf(tag)
      },
      numFmt(tag) {
        if (level !== undefined) level.format = attributeOf(tag, 'w:val') ?? 'decimal'
      },
      lvlText(tag) {
        if (level !== undefined) level.says = attributeOf(tag, 'w:val') ?? ''
      },
      isLgl() {
        if (level !== undefined) level.isLegal = true
      },
      num: tag =>
        void (list = { id: attributeOf(tag, 'w:numId') ?? '', abstract: '', starts: new Map() }),
      abstractNumId(tag) {
        if (list !== undefined) list.abstract = attributeOf(tag, 'w:val') ?? ''
      },
      lvlOverride: tag => void (overridden = numberOf(tag, 'w:ilvl')),
      startOverride: tag => void list?.starts.set(overridden, numberOf(tag)),
    },
    closed: {
      lvl: () => void (level = undefined),
      num() {
        if (list !== undefined) lists.set(list.id, list)
        list = undefined
      },
    },
  })
  return { levels, lists }
}

/** What a level writes: its words, with the number of each level they name. */
function numberAt(now: readonly number[], at: number, levels: ReadonlyMap<number, Level>): string {
  const { format, says, isLegal } = levels.get(at)!
  if (SILENT.has(format)) return ''
  return says.replace(/%([1-9])/gu, (_, digit: string) => {
    const level = levels.get(Number(digit) - 1)
    const value = now[Number(digit) - 1] ?? level?.start ?? 1
    return ((isLegal ? undefined : FORMATS[level?.format ?? '']) ?? String)(value)
  })
}

/** The numbers Word writes before paragraphs and does not keep in their text. Asked for each paragraph in order. */
export function paragraphNumbers(source: string): (numbered: Numbered) => string {
  const { levels, lists } = numberingOf(source)
  const counts = new Map<string, number[]>()
  const begun = new Set<string>()
  return ({ list: id, level: at }) => {
    const found = lists.get(id)
    const own = found === undefined ? undefined : levels.get(found.abstract)
    const here = own?.get(at)
    if (found === undefined || own === undefined || here === undefined) return ''
    // Lists made of one definition count on together, unless one says where it starts.
    const now = counts.get(found.abstract) ?? []
    counts.set(found.abstract, now)
    const restarts = !begun.has(id) && found.starts.has(at)
    begun.add(id)
    now[at] = restarts || now[at] === undefined ? (found.starts.get(at) ?? here.start) : now[at] + 1
    now.length = at + 1
    return numberAt(now, at, own)
  }
}
