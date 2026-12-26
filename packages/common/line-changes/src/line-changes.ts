import { diffArrays } from 'diff'

/** So many lines, after the first `start` of them; none is a place between two lines. A last line without an end counts. */
export type LineSpan = Readonly<{ start: number; count: number }>

export type ChangedPlace = Readonly<{ before: LineSpan; after: LineSpan }>

/** One place where lines gave way to others. `text` is null where only the place is told. */
export type LineChange = ChangedPlace &
  Readonly<{ text: Readonly<{ removed: readonly string[]; added: readonly string[] }> | null }>

export type LineChanges = Readonly<{ places: readonly LineChange[]; more: number }>

export const LINE_CHANGE_BOUNDS = Object.freeze({ textLines: 40, lineLength: 400, places: 200 })

/** So many lines taken out and put in are found one by one, in 40 ms at most; past that all between is one place. */
const MOST_EDITS = 1_000

/** What finding them took, for who has many texts to compare: the square of how many there were. */
export type LineChangeSteps = { steps: number }

/** Each with its end, so that a last line without one is another line. An expression that matches a line runs out of stack on a long one. */
export function linesOf(text: string): string[] {
  const lines: string[] = []
  for (let from = 0; from < text.length;) {
    const at = text.indexOf('\n', from)
    const to = at === -1 ? text.length : at + 1
    lines.push(text.slice(from, to))
    from = to
  }
  return lines
}

function leastChange(before: string[], after: string[], spent: LineChangeSteps) {
  if (Math.abs(before.length - after.length) > MOST_EDITS) return undefined
  const parts = diffArrays(before, after, { maxEditLength: MOST_EDITS })
  const edits = parts?.reduce(
    (sum, { added, removed, value }) => sum + (added || removed ? value.length : 0),
    0,
  )
  spent.steps += (edits ?? MOST_EDITS) ** 2
  return parts
}

function placesBetween(
  before: string[],
  after: string[],
  { offset, spent }: Readonly<{ offset: number; spent: LineChangeSteps }>,
): readonly ChangedPlace[] {
  const whole = {
    before: { start: offset, count: before.length },
    after: { start: offset, count: after.length },
  }
  if (before.length === 0 || after.length === 0)
    return before.length === after.length ? [] : [whole]
  const parts = leastChange(before, after, spent)
  if (parts === undefined) return [whole]
  const places: ChangedPlace[] = []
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

/** The fewest places that lead from the one to the other, in order and with an equal line between any two. */
export function changedLines(
  before: readonly string[],
  after: readonly string[],
  spent: LineChangeSteps = { steps: 0 },
): readonly ChangedPlace[] {
  const start = sharedStart(before, after)
  const end = sharedEnd(before, after, start)
  return placesBetween(
    before.slice(start, before.length - end),
    after.slice(start, after.length - end),
    { offset: start, spent },
  )
}

export function lineChanges(
  before: string,
  after: string,
  spent: LineChangeSteps = { steps: 0 },
): LineChanges {
  const [old, now] = [linesOf(before), linesOf(after)]
  const places = changedLines(old, now, spent)
  let room: number = LINE_CHANGE_BOUNDS.textLines
  const told = places.slice(0, LINE_CHANGE_BOUNDS.places).map((place): LineChange => {
    const size = place.before.count + place.after.count
    if (size > room) {
      room = 0
      return { ...place, text: null }
    }
    room -= size
    const textOf = (lines: readonly string[], { start: from, count }: LineSpan) =>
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

export function isLineChanges(value: unknown): value is LineChanges {
  const [places, more] = fieldsOf(value, ['places', 'more']) ?? []
  return (
    isCount(more) &&
    Array.isArray(places) &&
    places.length <= LINE_CHANGE_BOUNDS.places &&
    places.every(isPlace)
  )
}
