import { rangeOf, type Range } from './edit-excel.ts'
import { flowFrom, placeParts } from './excel-flow.ts'
import {
  isSameContent,
  workbookFacts,
  type CellFact,
  type SheetFacts,
  type Thing,
  type WorkbookFacts,
} from './excel-facts.ts'
import type { OfficePackage } from './package.ts'

/** `gone`, `new`: it was there, or is there now, and not in the other. `content`, `looks`: what of it is another. */
export type Difference = Readonly<{
  at: string
  what: string
  how: 'gone' | 'new' | 'content' | 'looks'
}>
export type Notice = Readonly<{
  /** `not-calculated`: formulas without a value. `maybe-old`: what they take from changed, they did not. `by-itself`: a value changed and nothing it takes from did. */
  what: 'not-calculated' | 'maybe-old' | 'by-itself' | 'signature-lost'
  at: readonly string[]
}>
export type Comparison = Readonly<{
  /** What was meant to change, and did. */
  changed: readonly Difference[]
  /** Values that changed because what they take from did. */
  followed: readonly string[]
  notices: readonly Notice[]
  /** What nobody said would change. */
  beyond: readonly Difference[]
  /** What was written down and is in neither of the files. */
  unknown: readonly string[]
}>

export const EVERYTHING = '全部内容'
/** These are lost without a word when a program does not know them: each has to be named to be changed. */
const IN_PLACE = new Set(['merged cells', 'link', 'allowed values', 'conditional format'])
const OF_THE_SHEET = new Set(['hidden rows', 'hidden columns', 'frozen panes', 'filter', 'sheet'])

type Meant = Readonly<{
  cell(sheet: string, place: string): boolean
  sheet(name: string): boolean
  thing(thing: Thing, isNew: boolean): boolean
}>

function meantBy(written: readonly string[]): Meant {
  const named = new Set(written)
  const isAll = named.has(EVERYTHING)
  const ranges = new Map<string, Range[]>()
  for (const each of written) {
    const mark = each.lastIndexOf('!')
    const ref = each.slice(mark + 1)
    if (mark < 0 || !/^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/u.test(ref)) continue
    const sheet = each.slice(0, mark)
    ranges.set(sheet, [...(ranges.get(sheet) ?? []), rangeOf(ref)])
  }
  const sheet = (name: string) => isAll || named.has(name)
  const covers = (name: string, [left, top, right, bottom]: Range) =>
    sheet(name) ||
    (ranges.get(name) ?? []).some(
      range => left >= range[0] && top >= range[1] && right <= range[2] && bottom <= range[3],
    )
  return {
    sheet,
    cell(name, place) {
      const [column, row] = placeParts(place)
      return covers(name, [column, row, column, row])
    },
    thing({ at, what }, isNew) {
      if (what === 'macros') return false
      if (named.has(at) && at !== EVERYTHING) return true
      const mark = at.search(/!(?=[^!]*$)| › /u)
      const name = mark < 0 ? at : at.slice(0, mark)
      if (OF_THE_SHEET.has(what)) return sheet(name)
      const refs = at.slice(mark + 1).split(',')
      const isPlace =
        mark >= 0 && at[mark] === '!' && refs.every(ref => /^[A-Z]+\d+(?::[A-Z]+\d+)?$/u.test(ref))
      if (isPlace && (IN_PLACE.has(what) || isNew))
        return refs.every(ref => covers(name, rangeOf(ref)))
      return isNew && (isAll || sheet(name))
    },
  }
}

function thingsOf({ things }: WorkbookFacts): ReadonlyMap<string, readonly Thing[]> {
  const all = new Map<string, Thing[]>()
  for (const thing of things) {
    const key = `${thing.what}\n${thing.at}`
    all.set(key, [...(all.get(key) ?? []), thing])
  }
  return all
}

const EMPTY: CellFact = { content: '', hasFormula: false, stored: undefined, looks: '' }

/** What is another in the second of two workbooks, and whether it was meant. */
export function compareWorkbooks(
  base: OfficePackage,
  now: OfficePackage,
  written: readonly string[],
): Comparison {
  const [before, after] = [workbookFacts(base), workbookFacts(now)]
  const meant = meantBy(written)
  const changed: Difference[] = []
  const beyond: Difference[] = []
  const put = (isMeant: boolean, difference: Difference) =>
    void (isMeant ? changed : beyond).push(difference)

  const sheets = new Map(after.sheets.map(sheet => [sheet.name, sheet]))
  const moved: string[] = []
  const revalued: { sheet: string; place: string; was: string; is: string | undefined }[] = []
  const kept: { sheet: string; place: string }[] = []
  const uncounted: string[] = []
  const gone = new Set<string>()

  function compareSheet(one: SheetFacts, other: SheetFacts): void {
    const { name } = one
    const places = new Set([...one.cells.keys(), ...other.cells.keys()])
    for (const place of places) {
      const [was, is] = [one.cells.get(place) ?? EMPTY, other.cells.get(place) ?? EMPTY]
      const at = `${name}!${place}`
      if (!isSameContent(was.content, is.content)) {
        const how = is.content === '' ? 'gone' : was.content === '' ? 'new' : 'content'
        put(meant.cell(name, place), { at, what: 'cell', how })
        moved.push(at)
      } else if (is.hasFormula && was.stored !== undefined) {
        if (is.stored === undefined) uncounted.push(at)
        else if (isSameContent(was.stored, is.stored)) kept.push({ sheet: name, place })
        else revalued.push({ sheet: name, place, was: was.stored, is: is.stored })
      }
      if (
        was.looks !== is.looks &&
        (was.content !== '' || is.content !== '' || was !== EMPTY || is !== EMPTY)
      )
        put(meant.cell(name, place), { at, what: 'cell', how: 'looks' })
    }
  }

  for (const sheet of before.sheets) {
    const other = sheets.get(sheet.name)
    if (other !== undefined) compareSheet(sheet, other)
    else {
      gone.add(sheet.name)
      put(meant.sheet(sheet.name), { at: sheet.name, what: 'sheet', how: 'gone' })
    }
  }
  const held = new Set(before.sheets.map(({ name }) => name))
  for (const { name } of after.sheets)
    if (!held.has(name)) {
      gone.add(name)
      put(meant.sheet(name), { at: name, what: 'sheet', how: 'new' })
    }

  const isOnGone = (at: string) =>
    [...gone].some(name => at === name || at.startsWith(`${name}!`) || at.startsWith(`${name} › `))
  const [was, is] = [thingsOf(before), thingsOf(after)]
  const saidBy = (all: readonly Thing[]) =>
    all
      .map(({ said }) => said)
      .sort()
      .join('\n')
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const [ones, others] = [was.get(key) ?? [], is.get(key) ?? []]
    const thing = (ones[0] ?? others[0])!
    const { at, what } = thing
    if (gone.size > 0 && isOnGone(at)) continue
    if (what === 'order of the sheets') {
      const order = (all: readonly Thing[]) =>
        all[0]!.said
          .split('\n')
          .filter(name => !gone.has(name))
          .join('\n')
      if (order(ones) !== order(others)) put(meant.sheet(EVERYTHING), { at, what, how: 'content' })
      continue
    }
    if (ones.length === others.length && saidBy(ones) === saidBy(others)) continue
    const how = others.length === 0 ? 'gone' : ones.length === 0 ? 'new' : 'content'
    put(meant.thing(thing, how === 'new'), { at, what, how })
  }

  const isReached = flowFrom(after, moved)
  const followed: string[] = []
  const byItself: string[] = []
  for (const { sheet, place } of revalued)
    (isReached(sheet, place) ? followed : byItself).push(`${sheet}!${place}`)
  const old = kept.filter(({ sheet, place }) => isReached(sheet, place))
  const notices: Notice[] = [
    { what: 'not-calculated', at: uncounted },
    { what: 'maybe-old', at: old.map(({ sheet, place }) => `${sheet}!${place}`) },
    { what: 'by-itself', at: byItself },
  ]
  return {
    changed,
    followed,
    notices: notices.filter(({ at }) => at.length > 0),
    beyond,
    unknown: written.filter(each => !isKnown(each, before, after)),
  }
}

function isKnown(written: string, ...both: readonly WorkbookFacts[]): boolean {
  if (written === EVERYTHING) return true
  return both.some(({ sheets, things }) => {
    if (things.some(({ at }) => at === written)) return true
    const mark = written.lastIndexOf('!')
    const isPlace = /^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/u.test(written.slice(mark + 1))
    return mark > 0 && isPlace && sheets.some(({ name }) => name === written.slice(0, mark))
  })
}
