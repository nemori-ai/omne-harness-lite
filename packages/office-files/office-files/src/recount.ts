import { compareWorkbooks } from './compare-excel.ts'
import { dropPart, partOf, type Changed } from './edit.ts'
import { isWithin, rangeOf, sheetOf, TAG_NAME, type Held } from './edit-excel.ts'
import { workbookFacts } from './excel-facts.ts'
import { workbookOf } from './excel.ts'
import { isSameContent, type CellFact, type SheetFacts } from './facts.ts'
import { BadPart, openPackage, type OfficeKind, type OfficePackage } from './package.ts'
import { spliced, xmlWritten, type Splice } from './splice.ts'
import { columnLetters } from './table-rows.ts'
import { BadXml } from './xml.ts'
import { repacked, type PackageLimits, type Unreadable } from './zip.ts'

const WITH_MACROS = /application\/vnd\.ms-(?:word|excel|powerpoint)\.\w+\.macroEnabled\.main\+xml/iu
const PLAIN: Readonly<Record<OfficeKind, string>> = {
  word: 'wordprocessingml.document',
  excel: 'spreadsheetml.sheet',
  powerpoint: 'presentationml.presentation',
}

function copyWithout(pack: OfficePackage): Uint8Array {
  const types = '[Content_Types].xml'
  const changed: Changed = new Map()
  const macros = pack.relationsOf(pack.main).find(({ type }) => type === 'vbaProject')?.target
  if (macros !== undefined && pack.nameOf(macros) !== undefined) dropPart(pack, macros, changed)
  const held = changed.get(pack.nameOf(types)!)
  const source = held === undefined ? pack.text(types)! : new TextDecoder().decode(held)
  changed.set(
    pack.nameOf(types)!,
    partOf(
      source.replace(
        WITH_MACROS,
        `application/vnd.openxmlformats-officedocument.${PLAIN[pack.kind]}.main+xml`,
      ),
    ),
  )
  return repacked(pack.entries, changed)
}

const damagedOr = <T>(act: () => T): T | 'damaged' => {
  try {
    return act()
  } catch (error) {
    if (error instanceof BadXml || error instanceof BadPart) return 'damaged'
    throw error
  }
}

/** A file as another program is given it: without its macros. The copy is never given to anybody. */
export const withoutMacros = (
  bytes: Uint8Array,
  limits: PackageLimits,
): Readonly<{ kind: OfficeKind; bytes: Uint8Array }> | Unreadable =>
  damagedOr(() => {
    const pack = openPackage(bytes, limits)
    if (typeof pack === 'string') return pack
    const hasMacros = WITH_MACROS.test(pack.text('[Content_Types].xml') ?? '')
    return { kind: pack.kind, bytes: hasMacros ? copyWithout(pack) : bytes }
  })

export type CountInput = Readonly<{
  bytes: Uint8Array
  counted: Uint8Array
  /** What it was made from: then the values that hang on no change are left as they are. */
  base?: Uint8Array
}>
type Value = Readonly<{ at: string; value: string }>
export type Counted = Readonly<{
  bytes: Uint8Array
  written: readonly Value[]
  /** Counted as another value than the file keeps, though nothing they are made from changed: left as they were. */
  apart: readonly Readonly<{ at: string; kept: string; counted: string }>[]
  /** Not to be counted here, and why. */
  uncounted: readonly Readonly<{ at: string; why: 'unknown-name' | 'outside' | 'no-answer' }>[]
}>

const OUTSIDE = /(?<![\w\]])\[\d+\]/u
function whyNot(
  content: string,
  value: string | undefined,
): 'unknown-name' | 'outside' | undefined {
  if (OUTSIDE.test(content)) return 'outside'
  return value === 'e:#NAME?' ? 'unknown-name' : undefined
}

function reachedFrom(base: OfficePackage, now: OfficePackage): (at: string) => boolean {
  const { changed, beyond, followed, notices } = compareWorkbooks(base, now, [])
  const all = [...changed, ...beyond].filter(({ what, how }) => what === 'cell' && how !== 'looks')
  const reached = new Set([
    ...all.map(({ at }) => at),
    ...followed,
    ...notices.flatMap(({ what, at }) => (what === 'by-itself' ? [] : at)),
  ])
  return at => reached.has(at)
}

function valued(source: string, cell: Held, value: string, prefix: string): Splice {
  const [kind, text] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)]
  const type = kind === 's' ? 'str' : kind === 'n' || kind === 'd' ? undefined : kind
  const opened = source
    .slice(cell.tag.start, cell.tag.end)
    .replace(/\s+t\s*=\s*(?:"[^"]*"|'[^']*')/u, '')
    .replace(/\s*\/?>$/u, type === undefined ? '>' : ` t="${type}">`)
  const inside = cell.isEmpty
    ? ''
    : source.slice(cell.tag.end, source.lastIndexOf('</', cell.end - 1))
  const kept = inside.replace(
    /<(?:[\w.-]+:)?(v|is)\b[^>]*?(?:\/>|>[\s\S]*?<\/(?:[\w.-]+:)?\1>)/gu,
    '',
  )
  const written = `<${prefix}v>${xmlWritten(text)}</${prefix}v>`
  const mark = /<(?:[\w.-]+:)?extLst\b/u.exec(kept)?.index ?? kept.length
  return {
    start: cell.tag.start,
    end: cell.end,
    text: `${opened}${kept.slice(0, mark)}${written}${kept.slice(mark)}</${prefix}c>`,
  }
}

/** Cells that one formula fills together with its own: they hold a value and no formula. */
function filledIn(cells: readonly Held[]): (cell: Held) => Held | undefined {
  const arrays = cells.filter(({ formula }) => formula?.type === 'array' && formula.over !== '')
  const ranges = arrays.map(cell => [cell, rangeOf(cell.formula!.over)] as const)
  return cell => ranges.find(([from, range]) => from !== cell && isWithin(range, cell))?.[0]
}

function valueOf(fact: CellFact | undefined): string | undefined {
  if (fact?.hasFormula !== true) return fact?.content || undefined
  return fact.stored === '' ? 's:' : fact.stored
}

type Judged = Omit<Counted, 'bytes'>
type Judging = Readonly<{
  held: SheetFacts
  counted: SheetFacts | undefined
  isReached: ((at: string) => boolean) | undefined
  into: {
    written: Value[]
    apart: Judged['apart'][number][]
    uncounted: Judged['uncounted'][number][]
  }
}>

const saidOf = (value: string) => value.slice(value.indexOf(':') + 1)

function newValue(
  at: string,
  [content, kept, counted]: readonly [string, string | undefined, string | undefined],
  { isReached, into }: Judging,
): string | undefined {
  const why = whyNot(content, counted)
  const isSame =
    kept !== undefined && (counted === undefined ? kept === 's:' : isSameContent(kept, counted))
  if (isSame || (why !== undefined && kept === counted)) return undefined
  if (why !== undefined || counted === undefined) {
    into.uncounted.push({ at, why: why ?? 'no-answer' })
    return undefined
  }
  if (kept !== undefined && isReached?.(at) !== true) {
    into.apart.push({ at, kept: saidOf(kept), counted: saidOf(counted) })
    return undefined
  }
  into.written.push({ at, value: saidOf(counted) })
  return counted
}

function countedSheet(source: string, judging: Judging): string {
  const { rows } = sheetOf(source)
  const cells = rows.flatMap(row => row.cells)
  const filledBy = filledIn(cells)
  const { held, counted } = judging
  const factOf = (facts: SheetFacts | undefined, place: string): CellFact | undefined =>
    facts?.cells.get(place)
  const splices: Splice[] = []
  for (const cell of cells) {
    const place = `${columnLetters(cell.column)}${String(cell.row)}`
    const from = cell.formula === undefined ? filledBy(cell) : cell
    if (from === undefined) continue
    const [was, is] = [factOf(held, place), factOf(counted, place)]
    const formula = factOf(held, `${columnLetters(from.column)}${String(from.row)}`)?.content ?? ''
    const value = newValue(`${held.name}!${place}`, [formula, valueOf(was), valueOf(is)], judging)
    if (value === undefined) continue
    const prefix = TAG_NAME.exec(source.slice(cell.tag.start, cell.tag.end))?.[1] ?? ''
    splices.push(valued(source, cell, value, prefix))
  }
  return spliced(source, splices)
}

/** A workbook with the values that were counted in the cells of its formulas, and nothing else of it another. */
export const withCounted = (
  { bytes, counted, base }: CountInput,
  limits: PackageLimits,
): Counted | Unreadable =>
  damagedOr(() => {
    const now = openPackage(bytes, limits)
    const by = openPackage(counted, limits)
    const from = base === undefined ? undefined : openPackage(base, limits)
    if (typeof now === 'string') return now
    if (typeof by === 'string') return by
    if (typeof from === 'string') return from
    const [facts, other] = [workbookFacts(now), workbookFacts(by)]
    const bySheet = new Map(other.sheets.map(sheet => [sheet.name, sheet]))
    const isReached = from === undefined ? undefined : reachedFrom(from, now)
    const into: Judging['into'] = { written: [], apart: [], uncounted: [] }
    const changed: Changed = new Map()
    workbookOf(now).sheets.forEach(({ name, path }, index) => {
      const source = path === '' ? undefined : now.text(path)
      if (source === undefined) return
      const judging = { held: facts.sheets[index]!, counted: bySheet.get(name), isReached, into }
      const before = into.written.length
      const text = countedSheet(source, judging)
      if (into.written.length > before) changed.set(now.nameOf(path)!, partOf(text))
    })
    return { bytes: changed.size === 0 ? bytes : repacked(now.entries, changed), ...into }
  })
