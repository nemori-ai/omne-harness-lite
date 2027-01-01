import { canonicals, type Canon } from './canonical.ts'
import { partOf, workbookOf } from './excel.ts'
import { numberKinds } from './excel-formats.ts'
import { looksOf } from './looks.ts'
import type { OfficePackage, Relation } from './package.ts'
import { rangeOf, type Range } from './edit-excel.ts'
import { shifted } from './references.ts'
import { oneLine } from './reading.ts'
import { columnLetters, columnNumber } from './table-rows.ts'
import { attributeOf, readTags, type Tag } from './xml.ts'
import { crcOf, unpacked } from './zip.ts'

export type CellFact = Readonly<{
  /** What was written into it: a value, or a formula with its blanks taken out. */
  content: string
  hasFormula: boolean
  /** The value the file keeps beside a formula. */
  stored: string | undefined
  looks: string
}>
/** Anything but a cell: what it is, where, and all it says in one way of writing it. */
export type Thing = Readonly<{ at: string; what: string; said: string }>
export type SheetFacts = Readonly<{ name: string; cells: ReadonlyMap<string, CellFact> }>
export type WorkbookFacts = Readonly<{ sheets: readonly SheetFacts[]; things: readonly Thing[] }>

const NOTHING = '<none/>'
const CACHED = new Set(['numCache', 'strCache', 'multiLvlStrCache', 'extLst', 'style'])
const isXml = (path: string) => /\.(?:xml|vml|rels)$/iu.test(path)

/** What a part says with all it hangs on, and not by which names they are kept. */
function saidOf(pack: OfficePackage, path: string, depth = 0): string {
  const entry = pack.entries.get(pack.nameOf(path) ?? '')
  if (entry === undefined) return 'missing'
  if (!isXml(path))
    return `${String(entry.expandedBytes)}:${String(crcOf(unpacked(entry) ?? new Uint8Array()))}`
  return canonicals(pack.text(path)!, (_, within) => within.length === 0, linked(pack, path, depth))
    .map(({ said }) => said)
    .join('')
}

function linked(pack: OfficePackage, path: string, depth: number): Canon {
  const byId = new Map(pack.relationsOf(path).map(relation => [relation.id, relation]))
  return {
    without: CACHED,
    attribute(_tag, name, value) {
      if (/^(?:id|uid)$/u.test(name) || name.endsWith(':uid')) return undefined
      if (!name.includes(':')) return value
      const to = byId.get(value)
      if (to === undefined) return value
      if (to.isOutside) return to.target
      return depth > 3 ? 'deeper' : saidOf(pack, to.target, depth + 1)
    },
  }
}

/** A sheet but for its cells, which are most of it and are read on their own. */
function withoutCells(source: string): string {
  const start = source.search(/<(?:[\w.-]+:)?sheetData\s*>/u)
  const last = source.lastIndexOf('sheetData>')
  return start < 0 ? source : source.slice(0, start) + source.slice(last + 'sheetData>'.length)
}

const withoutBlanks = (formula: string) =>
  formula.replace(/"(?:[^"]|"")*"|\s+/gu, piece => (piece.startsWith('"') ? piece : ''))

const inOrder = (ranges: string) => ranges.trim().split(/\s+/u).sort().join(' ')

type Shared = Readonly<{ text: string; row: number; column: number }>

function sheetFacts(
  pack: OfficePackage,
  sheet: Readonly<{ name: string; path: string; state: string }>,
  texts: readonly Readonly<{ text: string; runs: string }>[],
  looks: (style: string) => string,
  isDated: (style: string | undefined) => boolean,
) {
  const { name, path } = sheet
  const cells = new Map<string, CellFact>()
  const things: Thing[] = [{ at: name, what: 'sheet', said: sheet.state }]
  const add = (at: string, what: string, said: string) =>
    things.push({ at: `${name}!${at}`, what, said })
  const hang = (at: string, what: string, said: string) =>
    things.push({ at: `${name} › ${at}`, what, said })
  const source = (path === '' ? undefined : pack.text(path)) ?? NOTHING
  const beside = withoutCells(source)
  const hangs = path === '' ? [] : pack.relationsOf(path)
  const plain = looks('0')
  const shared = new Map<string, Shared>()
  const hiddenRows: [number, number][] = []
  const hiddenColumns: [number, number][] = []
  const merged: Range[] = []
  let [row, column] = [0, 0]
  let cell: Tag | undefined
  let formula: { tag: Tag; text: string } | undefined
  let value = ''
  const isHidden = (tag: Tag) => ['1', 'true'].includes(attributeOf(tag, 'hidden') ?? '')
  const number = (tag: Tag, what: string) => Number(attributeOf(tag, what) ?? 0)

  function formulaText({ tag, text }: NonNullable<typeof formula>): string {
    const kind = attributeOf(tag, 't')
    const index = attributeOf(tag, 'si') ?? ''
    if (kind === 'array') return `{${withoutBlanks(text)}} over ${attributeOf(tag, 'ref') ?? ''}`
    if (kind === 'shared' && text !== '') shared.set(index, { text, row, column })
    const from = kind === 'shared' ? shared.get(index) : undefined
    return withoutBlanks(
      from === undefined ? text : shifted(from.text, row - from.row, column - from.column),
    )
  }

  readTags(source, {
    opened: {
      col(tag) {
        if (isHidden(tag)) hiddenColumns.push([number(tag, 'min'), number(tag, 'max')])
      },
      row(tag) {
        row = number(tag, 'r') || row + 1
        column = 0
        if (isHidden(tag)) hiddenRows.push([row, row])
      },
      c(tag) {
        cell = tag
        value = ''
        formula = undefined
        const [, letters] = /^([A-Z]{1,3})\d+$/u.exec(attributeOf(tag, 'r') ?? '') ?? []
        column = letters === undefined ? column + 1 : columnNumber(letters)
      },
      f(tag) {
        if (cell !== undefined) formula = { tag, text: '' }
      },
      mergeCell(tag) {
        const ref = attributeOf(tag, 'ref') ?? ''
        add(ref, 'merged cells', '')
        merged.push(rangeOf(ref))
      },
      hyperlink(tag) {
        const to = hangs.find(({ id }) => id === attributeOf(tag, 'r:id'))?.target
        const place = attributeOf(tag, 'location')
        add(attributeOf(tag, 'ref') ?? '', 'link', [to, place].filter(Boolean).join('#'))
      },
    },
    text(said, within) {
      const inside = within.at(-1)
      if (cell === undefined) return
      if (inside === 'f' && formula !== undefined) formula.text += said
      else if (inside === 'v' || (inside === 't' && !within.includes('rPh'))) value += said
    },
    closed: {
      c() {
        if (cell === undefined) return
        const type = attributeOf(cell, 't') ?? 'n'
        const text = type === 's' ? texts[Number(value)] : undefined
        const kept = text?.text ?? value
        const said =
          kept === ''
            ? ''
            : type === 'n'
              ? `${isDated(attributeOf(cell, 's')) ? 'd' : 'n'}:${String(Number(kept))}`
              : `${/^(?:s|str|inlineStr)$/u.test(type) ? 's' : type}:${kept}`
        const own = formula === undefined ? '' : formulaText(formula)
        const fact: CellFact = {
          content: own === '' ? said : `=${own}`,
          hasFormula: own !== '',
          stored: own === '' || (said === '' && type !== 'str') ? undefined : said,
          looks: looks(attributeOf(cell, 's') ?? '0') + (text?.runs ?? ''),
        }
        if (fact.content !== '' || fact.looks !== plain)
          cells.set(`${columnLetters(column)}${String(row)}`, fact)
        cell = undefined
      },
    },
  })
  settleMerged(cells, merged)
  for (const [from, to] of joined(hiddenRows))
    add(`${String(from)}:${String(to)}`, 'hidden rows', '')
  for (const [from, to] of joined(hiddenColumns))
    add(`${columnLetters(from)}:${columnLetters(to)}`, 'hidden columns', '')

  const said = (at: string, what: string, wanted: string, canon: Canon) => {
    for (const each of canonicals(beside, tag => tag === wanted, canon)) hang(at, what, each.said)
  }
  const rules = new Map<string, string[]>()
  const ranged: Canon = {
    attribute: (_tag, attribute, given) => {
      if (['dxfId', 'priority', 'id', 'xr:uid'].includes(attribute)) return undefined
      if (attribute === 'sqref') return inOrder(given)
      return ['0', 'false'].includes(given) ? undefined : given
    },
  }
  for (const wanted of ['dataValidation', 'conditionalFormatting'])
    for (const each of canonicals(beside, tag => tag === wanted, ranged)) {
      const at = /sqref="([^"]*)"/u.exec(each.said)?.[1] ?? ''
      const key = `${wanted} ${at}`
      rules.set(key, [...(rules.get(key) ?? []), each.said])
    }
  for (const [key, all] of rules) {
    const [what, ...at] = key.split(' ')
    add(
      at.join(','),
      what === 'dataValidation' ? 'allowed values' : 'conditional format',
      all.sort().join(''),
    )
  }
  for (const each of canonicals(beside, (_, within) => within.at(-1) === 'headerFooter'))
    if (each.said !== `<${each.name}></>`)
      hang(
        each.name.endsWith('Header') ? '页眉' : '页脚',
        'header or footer',
        each.said.replace(/(?<=>[^<]*)\s+/gu, ''),
      )
  said('冻结的窗格', 'frozen panes', 'pane', {
    attribute: (_t, n, v) =>
      n === 'activePane' || n === 'topLeftCell' || v === 'split' ? undefined : v,
  })
  said('筛选', 'filter', 'autoFilter', ranged)
  for (const each of canonicals(beside, tag => tag === 'sheetProtection', {
    attribute: only('sheet'),
  }))
    if (each.said.includes('"1"')) hang('保护', 'protection', each.said)
  said('迷你图', 'sparklines', 'sparklineGroup', ranged)
  for (const relation of hangs) hanging(pack, name, relation, things)
  return { facts: { name, cells }, things }
}

/** Of merged cells only the first is seen. Their frame is kept by all of them, and programs part it as they like. */
function settleMerged(cells: Map<string, CellFact>, merged: readonly Range[]): void {
  for (const [left, top, right, bottom] of merged) {
    if ((right - left + 1) * (bottom - top + 1) > MERGED_MOST) continue
    for (let row = top; row <= bottom; row += 1)
      for (let column = left; column <= right; column += 1) {
        const place = `${columnLetters(column)}${String(row)}`
        const fact = cells.get(place)
        if (fact === undefined) continue
        const isFirst = row === top && column === left
        if (isFirst || fact.content !== '')
          cells.set(place, { ...fact, looks: isFirst ? unframed(fact.looks) : '' })
        else cells.delete(place)
      }
  }
}
const MERGED_MOST = 100_000
const unframed = (looks: string) => looks.replace(/<border>.*?<\/>(?= |$)/u, '')

function joined(ranges: [number, number][]): readonly (readonly [number, number])[] {
  const all: [number, number][] = []
  for (const [from, to] of ranges.sort(([a], [b]) => a - b)) {
    const last = all.at(-1)
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to)
    else all.push([from, to])
  }
  return all
}

const only =
  (...kept: readonly string[]): NonNullable<Canon['attribute']> =>
  (_tag, name, value) =>
    kept.includes(name) && !(name === 'headerRowCount' && value === '1') ? value : undefined
/** Of these a program writes much that is its own: what is compared is what a person set up. */
const TOLD_OF: Readonly<Record<string, Canon>> = {
  table: {
    without: new Set(['extLst', 'tableStyleInfo', 'autoFilter', 'sortState']),
    attribute: only('displayName', 'ref', 'name', 'headerRowCount', 'totalsRowCount'),
  },
  pivotTable: {
    without: new Set(['extLst', 'items', 'rowItems', 'colItems', 'formats', 'pivotTableStyleInfo']),
    attribute: (tag, name, value) =>
      value === 'sum'
        ? undefined
        : only('name', 'ref', 'axis', 'fld', 'x', 'subtotal')(tag, name, value),
  },
  externalLink: {
    without: new Set(['extLst', 'sheetDataSet', 'definedNames', 'alternateUrls']),
    attribute: only('val'),
  },
}
function ofKind(pack: OfficePackage, type: string, path: string): string {
  const canon = TOLD_OF[type]
  if (canon === undefined) return saidOf(pack, path)
  const to = type === 'externalLink' ? pack.relationsOf(path).map(({ target }) => target) : []
  const all = canonicals(pack.text(path) ?? NOTHING, (_, within) => within.length === 0, canon)
  return [...to, ...all.map(({ said }) => said)].join(' ')
}

/** Where a drawing stands and what it is, without what a program adds by itself. */
function drawnSaid(what: string, said: string): string {
  if (what === '图表')
    return said.slice(0, said.indexOf('<graphicFrame')) + said.slice(said.indexOf('<chart '))
  return said.replace(
    /<ln><prstDash val="solid"><\/><\/>| macro=""|<clientData[^>]*><\/>|<cNvPr [^>]*><\/>/gu,
    '',
  )
}

const ANCHORS = new Set(['twoCellAnchor', 'oneCellAnchor', 'absoluteAnchor'])
const DRAWN: readonly (readonly [RegExp, string])[] = [
  [/<chart /u, '图表'],
  [/<pic>/u, '图片'],
  [/<(?:sp|cxnSp|grpSp)[ >]/u, '形状'],
]

function hanging(pack: OfficePackage, name: string, relation: Relation, things: Thing[]): void {
  const { type, target, isOutside } = relation
  if (isOutside) return
  const source = () => pack.text(target) ?? NOTHING
  if (type === 'drawing') {
    const counts = new Map<string, number>()
    for (const { said } of canonicals(source(), tag => ANCHORS.has(tag), linked(pack, target, 0))) {
      const what = DRAWN.find(([says]) => says.test(said))?.[1] ?? '形状'
      const count = (counts.get(what) ?? 0) + 1
      counts.set(what, count)
      things.push({
        at: `${name} › ${what} ${String(count)}`,
        what,
        said: drawnSaid(what, said),
      })
    }
  } else if (type === 'comments') {
    let at = ''
    let said = ''
    readTags(source(), {
      opened: {
        comment(tag) {
          at = attributeOf(tag, 'ref') ?? ''
          said = ''
        },
      },
      text(value, within) {
        if (within.at(-1) === 't') said += value
      },
      closed: {
        comment: () =>
          void things.push({ at: `${name}!${at}`, what: 'comment', said: oneLine(said) }),
      },
    })
  } else if (type === 'vmlDrawing') {
    const controls = source().match(/ObjectType="(?!Note")\w+"/gu) ?? []
    controls.forEach((said, index) =>
      things.push({ at: `${name} › 控件 ${String(index + 1)}`, what: 'control', said }),
    )
  } else if (!['printerSettings', 'ctrlProp', 'control'].includes(type))
    things.push({
      at: `${name} › ${calledBy(pack, type, target)}`,
      what: type,
      said: ofKind(pack, type, target),
    })
}

const CALLED: Readonly<Record<string, string>> = { table: '表格', pivotTable: '透视表' }
function calledBy(pack: OfficePackage, type: string, path: string): string {
  const called = CALLED[type]
  if (called === undefined) return type
  let name = ''
  readTags(pack.text(path) ?? NOTHING, {
    opened: {
      table: tag => void (name = attributeOf(tag, 'displayName') ?? ''),
      pivotTableDefinition: tag => void (name = attributeOf(tag, 'name') ?? ''),
    },
  })
  return `${called} ${name}`.trim()
}

function textsOf(source: string) {
  const texts: { text: string; runs: string }[] = []
  let text = ''
  let hasRuns = false
  const runs = canonicals(source, tag => tag === 'si', { without: new Set(['rPh', 'phoneticPr']) })
  readTags(source, {
    opened: {
      si() {
        text = ''
        hasRuns = false
      },
      rPr: () => void (hasRuns = true),
    },
    text(value, within) {
      if (within.at(-1) === 't' && !within.includes('rPh')) text += value
    },
    closed: {
      si: () => void texts.push({ text, runs: hasRuns ? runs[texts.length]!.said : '' }),
    },
  })
  return texts
}

/** Parts of a workbook that say nothing to who reads it, or that are told of where they are used. */
const KNOWN = new Set([
  'worksheet',
  'chartsheet',
  'styles',
  'sharedStrings',
  'theme',
  'calcChain',
  'vbaProject',
  'person',
  'sheetMetadata',
  'customXml',
  'usernames',
  'revisionHeaders',
  'workbookmetadata',
  'docMetadata',
  'pivotCacheDefinition',
  'externalLinkPath',
])

export function workbookFacts(pack: OfficePackage): WorkbookFacts {
  const { sheets, names } = workbookOf(pack)
  const relations = pack.relationsOf(pack.main)
  const textsPath = partOf(relations, 'sharedStrings')
  const texts = textsOf((textsPath === undefined ? undefined : pack.text(textsPath)) ?? NOTHING)
  const looks = looksOf(pack, partOf(relations, 'styles'))
  const kindOf = numberKinds(pack, partOf(relations, 'styles'))
  const isDated = (style: string | undefined) => !['plain', 'percent'].includes(kindOf(style))
  const all = sheets.map(sheet => sheetFacts(pack, sheet, texts, looks, isDated))
  const things: Thing[] = [
    { at: '', what: 'order of the sheets', said: sheets.map(({ name }) => name).join('\n') },
    ...names.map(({ at, text }) => ({ at, what: 'name', said: withoutBlanks(text) })),
  ]
  for (const { type, target, isOutside } of relations)
    if (!isOutside && !KNOWN.has(type))
      things.push({ at: target, what: type, said: ofKind(pack, type, target) })
  const macros = partOf(relations, 'vbaProject')
  if (macros !== undefined && pack.nameOf(macros) !== undefined)
    things.push({ at: '宏', what: 'macros', said: saidOf(pack, macros) })
  return {
    sheets: all.map(({ facts }) => facts),
    things: [...things, ...all.flatMap(each => each.things)],
  }
}

const TIMES_APART = 2e-8
/** Whether two cells hold the same: a number as it counts, a time to the thousandth of a second. */
export function isSameContent(one: string, other: string): boolean {
  if (one === other) return true
  const [kind, otherKind] = [one.slice(0, 2), other.slice(0, 2)]
  if (!['n:', 'd:'].includes(kind) || !['n:', 'd:'].includes(otherKind)) return false
  const [a, b] = [Number(one.slice(2)), Number(other.slice(2))]
  const apart = Math.max(Math.abs(a) * 1e-14, kind === 'd:' ? TIMES_APART : 0)
  return Math.abs(a - b) <= apart
}
