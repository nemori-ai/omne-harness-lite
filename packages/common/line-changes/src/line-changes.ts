import { diffArrays } from 'diff'

/** `start` counts the lines before it. No line of its own marks a place between two lines. */
export type Lines = Readonly<{ start: number; count: number }>

/** One place where lines gave way to others. `text` is null where only the place is told. */
export type LineChange = Readonly<{
  before: Lines
  after: Lines
  text: Readonly<{ removed: readonly string[]; added: readonly string[] }> | null
}>

/** The first places in the order of the lines, and how many more there are. */
export type LineChanges = Readonly<{ places: readonly LineChange[]; more: number }>

export const LINE_CHANGE_BOUNDS = Object.freeze({ textLines: 40, lineLength: 400, places: 200 })

/** What finding the least change may take, some 30 ms in all; once used up, all between is one place. */
export type LineChangeEffort = { left: number }

export const lineChangeEffort = (): LineChangeEffort => ({ left: 250_000 })

const CHARACTERS_FOR_ONE = 32

/** Each with its end, so that a last line without one is another line. */
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/gu) ?? []

type Place = Readonly<{ before: Lines; after: Lines }>

function leastChange(before: string[], after: string[], effort: LineChangeEffort) {
  const most = Math.floor(Math.sqrt(Math.max(0, effort.left)))
  if (Math.abs(before.length - after.length) > most) return undefined
  const parts = diffArrays(before, after, { maxEditLength: most })
  const changed = parts?.reduce(
    (sum, { added, removed, value }) => sum + (added || removed ? value.length : 0),
    0,
  )
  effort.left -= (changed ?? most) ** 2
  return parts
}

function placesBetween(
  before: string[],
  after: string[],
  { offset, effort }: Readonly<{ offset: number; effort: LineChangeEffort }>,
): readonly Place[] {
  const whole = {
    before: { start: offset, count: before.length },
    after: { start: offset, count: after.length },
  }
  if (before.length === 0 || after.length === 0)
    return before.length === after.length ? [] : [whole]
  const parts = leastChange(before, after, effort)
  if (parts === undefined) return [whole]
  const places: Place[] = []
  let [old, now] = [offset, offset]
  let open: { removed: number; added: number } | undefined
  const close = () => {
    if (open !== undefined)
      places.push({
        before: { start: old - open.removed, count: open.removed },
        after: { start: now - open.added, count: open.added },
      })
    open = undefined
  }
  for (const { added, removed, value } of parts) {
    if (!added && !removed) close()
    else {
      open ??= { removed: 0, added: 0 }
      if (removed) open.removed += value.length
      if (added) open.added += value.length
    }
    if (!added) old += value.length
    if (!removed) now += value.length
  }
  close()
  return places
}

function sharedStart(left: readonly string[], right: readonly string[]): number {
  let same = 0
  while (same < left.length && same < right.length && left[same] === right[same]) same++
  return same
}

function sharedEnd(left: readonly string[], right: readonly string[], start: number): number {
  let same = 0
  const most = Math.min(left.length, right.length) - start
  while (same < most && left.at(-1 - same) === right.at(-1 - same)) same++
  return same
}

const shown = (line: string): string => {
  const text = line.endsWith('\n') ? line.slice(0, -1) : line
  return text.length > LINE_CHANGE_BOUNDS.lineLength
    ? `${text.slice(0, LINE_CHANGE_BOUNDS.lineLength).toWellFormed()}…`
    : text
}

export function lineChanges(
  before: string,
  after: string,
  effort: LineChangeEffort = lineChangeEffort(),
): LineChanges {
  effort.left -= Math.floor((before.length + after.length) / CHARACTERS_FOR_ONE)
  const [old, now] = [linesOf(before), linesOf(after)]
  const start = sharedStart(old, now)
  const end = sharedEnd(old, now, start)
  const places = placesBetween(
    old.slice(start, old.length - end),
    now.slice(start, now.length - end),
    { offset: start, effort },
  )
  let room: number = LINE_CHANGE_BOUNDS.textLines
  const told = places.slice(0, LINE_CHANGE_BOUNDS.places).map((place): LineChange => {
    const size = place.before.count + place.after.count
    if (size > room) {
      room = 0
      return { ...place, text: null }
    }
    room -= size
    const textOf = (lines: readonly string[], { start: from, count }: Lines) =>
      lines.slice(from, from + count).map(shown)
    return {
      ...place,
      text: { removed: textOf(old, place.before), added: textOf(now, place.after) },
    }
  })
  return { places: told, more: places.length - told.length }
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const fieldsOf = (value: unknown, names: readonly string[]): readonly unknown[] | null =>
  typeof value === 'object' &&
  value !== null &&
  Object.keys(value).length === names.length &&
  names.every(name => Object.hasOwn(value, name))
    ? names.map(name => Reflect.get(value, name) as unknown)
    : null

const isLines = (value: unknown) => fieldsOf(value, ['start', 'count'])?.every(isCount) === true

const areTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(line => typeof line === 'string')

function isPlace(value: unknown): boolean {
  const [before, after, text] = fieldsOf(value, ['before', 'after', 'text']) ?? []
  if (!isLines(before) || !isLines(after)) return false
  return text === null || fieldsOf(text, ['removed', 'added'])?.every(areTexts) === true
}

/** Whether data from elsewhere has the shape of changes within the bounds. */
export function isLineChanges(value: unknown): value is LineChanges {
  const [places, more] = fieldsOf(value, ['places', 'more']) ?? []
  return (
    isCount(more) &&
    Array.isArray(places) &&
    places.length <= LINE_CHANGE_BOUNDS.places &&
    places.every(isPlace)
  )
}
