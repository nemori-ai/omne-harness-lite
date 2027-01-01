import { rangeOf } from './edit-excel.ts'
import { placeParts } from './excel-flow.ts'
import { verdicts, type Comparison, type Verdicts } from './difference.ts'
import type { Thing } from './facts.ts'
import { EVERYTHING } from './meant.ts'
import { pairedClosely, type Marks } from './pairs.ts'
import type { SlideFacts } from './slide-units.ts'
import type { Strand, Unit } from './units.ts'

export type TextFacts = Readonly<{ strands: readonly Strand[]; things: readonly Thing[] }>

const CELLS = /^(.*)!([A-Z]+\d+(?::[A-Z]+\d+)?)$/su
/** Whether a place stands in one that is written down: in itself, a part, a table, a slide or some cells of a table. */
function isIn(at: string, written: string): boolean {
  if (at === written || at.startsWith(`${written} › `) || at.startsWith(`${written}!`)) return true
  const [place, cells] = [CELLS.exec(at), CELLS.exec(written)]
  if (place === null || cells === null || place[1] !== cells[1]) return false
  const [left, top, right, bottom] = rangeOf(cells[2]!)
  const [column, row] = placeParts(place[2]!)
  return column >= left && column <= right && row >= top && row <= bottom
}

type Judge = Readonly<{
  to: Verdicts
  isMeant(strand: Strand, ...units: readonly (Unit | undefined)[]): boolean
  isNamed(...places: readonly string[]): boolean
}>

function judgeOf(written: readonly string[], to: Verdicts): Judge {
  const isNamed = (...places: readonly string[]) => places.some(place => written.includes(place))
  return {
    to,
    isNamed,
    isMeant: ({ isBeside }, ...units) =>
      units.some(
        unit =>
          unit !== undefined &&
          written.some(each => (each === EVERYTHING ? !isBeside : isIn(unit.at, each))),
      ),
  }
}

function compareHung(
  strand: Strand,
  one: Unit | undefined,
  other: Unit | undefined,
  judge: Judge,
): void {
  const left = [...(one?.hung ?? [])]
  const added = (other?.hung ?? []).filter(({ what, said }) => {
    const at = left.findIndex(each => each.what === what && each.said === said)
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
  const at = (other ?? one)!.at
  for (const { what } of left) {
    const changed = added.findIndex(each => each.what === what)
    if (changed >= 0) added.splice(changed, 1)
    const places = [one!.at, at].map(place => `${place} › ${what}`)
    judge.to.put(judge.isNamed(...places), {
      at: places[1]!,
      what,
      how: changed >= 0 ? 'content' : 'gone',
    })
  }
  for (const { what } of added)
    judge.to.put(judge.isMeant(strand, one, other) || judge.isNamed(`${at} › ${what}`), {
      at: `${at} › ${what}`,
      what,
      how: 'new',
    })
}

const isBlank = ({ words, hung }: Unit) => words === '' && hung.length === 0

export function compareStrands(
  one: Strand,
  other: Strand,
  judge: Judge,
  nameOf?: (unit: Unit) => string,
): void {
  const keysOf = (unit: Unit): Marks => {
    const { words, looks, hung } = unit
    const main = `${words}\n${hung.map(({ said }) => said).join('\n')}`
    return {
      main,
      all: `${main}\n${looks}`,
      ...(nameOf !== undefined && { name: nameOf(unit) }),
    }
  }
  const [was, is] = [one.units, other.units]
  const to = pairedClosely(was.map(keysOf), is.map(keysOf))
  const from = new Map(to.flatMap((each, at) => (each === undefined ? [] : [[each, at] as const])))
  const put = (unit: Unit, how: 'gone' | 'new', near: readonly (Unit | undefined)[]) =>
    judge.to.put(judge.isMeant(other, unit, ...(isBlank(unit) ? near : [])), {
      at: unit.at,
      what: 'text',
      how,
    })
  was.forEach((unit, at) => {
    if (to[at] !== undefined) return
    put(unit, 'gone', [was[at - 1], was[at + 1]])
    compareHung(other, unit, undefined, judge)
  })
  is.forEach((unit, at) => {
    const before = from.get(at)
    if (before === undefined) {
      put(unit, 'new', [is[at - 1], is[at + 1]])
      compareHung(other, undefined, unit, judge)
      return
    }
    const origin = was[before]!
    const isSame = origin.words === unit.words
    if (!isSame)
      judge.to.put(judge.isMeant(other, origin, unit), {
        at: unit.at,
        what: 'text',
        how: 'content',
      })
    if (isSame ? origin.looks !== unit.looks : origin.manner !== unit.manner)
      judge.to.put(judge.isMeant(other, origin, unit), { at: unit.at, what: 'text', how: 'looks' })
    compareHung(other, origin, unit, judge)
  })
}

function compareThings(
  one: readonly Thing[],
  other: readonly Thing[],
  { to, isNamed }: Judge,
): void {
  const keyOf = ({ what, at }: Thing) => `${what}\n${at}`
  const [was, is] = [
    new Map(one.map(each => [keyOf(each), each])),
    new Map(other.map(each => [keyOf(each), each])),
  ]
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const [before, after] = [was.get(key), is.get(key)]
    if (before?.said === after?.said) continue
    const { at, what } = (before ?? after)!
    const how = after === undefined ? 'gone' : before === undefined ? 'new' : 'content'
    // A style or a list that is used now and was not changes nothing that was there; one no longer used neither.
    if (how !== 'content' && (what === 'style' || what === 'numbering')) continue
    to.put(what !== 'macros' && isNamed(at), { at, what, how })
  }
}

function answered(
  to: Verdicts,
  written: readonly string[],
  ...both: readonly TextFacts[]
): Comparison {
  const places = both.flatMap(({ strands, things }) => [
    ...strands.flatMap(({ units }) =>
      units.flatMap(({ at, hung }) => [at, ...hung.map(({ what }) => `${at} › ${what}`)]),
    ),
    ...things.map(({ at }) => at),
  ])
  return {
    changed: to.changed,
    followed: [],
    notices: [],
    beyond: to.beyond,
    unknown: written.filter(each => each !== EVERYTHING && !places.some(at => isIn(at, each))),
  }
}

const withoutUnits = (strand: Strand): Strand => ({ ...strand, units: [] })

/** What is another in the second of two texts, and whether it was meant. */
export function compareTexts(
  held: TextFacts,
  after: TextFacts,
  written: readonly string[],
): Comparison {
  const to = verdicts()
  const judge = judgeOf(written, to)
  const other = new Map(after.strands.map(each => [each.name, each]))
  for (const strand of held.strands)
    compareStrands(strand, other.get(strand.name) ?? withoutUnits(strand), judge)
  const names = new Set(held.strands.map(({ name }) => name))
  for (const strand of after.strands)
    if (!names.has(strand.name)) compareStrands(withoutUnits(strand), strand, judge)
  compareThings(held.things, after.things, judge)
  return answered(to, written, held, after)
}

/** The same of two presentations: slides are found again by what stands on them, wherever they went. */
export function compareSlides(
  held: SlideFacts,
  after: SlideFacts,
  written: readonly string[],
): Comparison {
  const to = verdicts()
  const judge = judgeOf(written, to)
  const keysOf = ({ units }: Strand) => {
    const main = units.map(({ words, hung }) => [words, ...hung.map(({ said }) => said)].join('\n'))
    return {
      main: main.join('\n'),
      all: units.map(({ looks }, at) => `${main[at]!}\n${looks}`).join('\n'),
    }
  }
  const [was, is] = [held.slides, after.slides]
  const pairs = pairedClosely(was.map(keysOf), is.map(keysOf))
  const wholly = (strand: Strand, how: 'gone' | 'new') => {
    const [slide] = strand.units
    to.put(judge.isMeant(strand, slide), { at: slide!.at, what: 'slide', how })
  }
  was.forEach((slide, at) => {
    const there = pairs[at]
    if (there === undefined) wholly(slide, 'gone')
    else
      compareStrands(slide, is[there]!, judge, ({ at: place }) => place.replace(/^第 \d+ 张/u, ''))
  })
  const found = new Set(pairs)
  is.forEach((slide, at) => {
    if (!found.has(at)) wholly(slide, 'new')
  })
  compareThings(held.things, after.things, judge)
  return answered(
    to,
    written,
    { strands: was, things: held.things },
    { strands: is, things: after.things },
  )
}
