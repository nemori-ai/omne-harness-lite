import { textEdits } from '@omne-harness/file-view-contract'

export type Splice = Readonly<{ from: number; to: number; insert: string }>

const MARK = '\uFEFF'
const ENDING = /\r\n|\r|\n/gu

/** The text of a file as an editor holds it: without the byte order mark, and every line ended by `\n`. An offset in
 * one is found in the other, so that an edit made in the editor touches nothing else of the file. */
export type DrawnText = Readonly<{
  text: string
  toFile: (at: number) => number
  toDrawn: (at: number) => number
}>

export function drawnText(file: string): DrawnText {
  const start = file.startsWith(MARK) ? MARK.length : 0
  if (start === 0 && !file.includes('\r'))
    return { text: file, toFile: at => at, toDrawn: at => at }
  /** Where, in the drawn text, an ending stands that takes two characters in the file. */
  const doubles: number[] = []
  const text = file.slice(start).replace(ENDING, (ending, at: number) => {
    if (ending.length === 2) doubles.push(at - doubles.length)
    return '\n'
  })
  const before = (at: number): number => {
    let [low, high] = [0, doubles.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((doubles[middle] ?? 0) < at) low = middle + 1
      else high = middle
    }
    return low
  }
  return {
    text,
    toFile: at => at + start + before(at),
    toDrawn: at => {
      let [low, high] = [0, doubles.length]
      while (low < high) {
        const middle = (low + high) >> 1
        if ((doubles[middle] ?? 0) + middle + start + 1 < at) low = middle + 1
        else high = middle
      }
      return Math.max(0, at - start - low)
    },
  }
}

/** How a line put in at a place is to end: as the line before it does, else as the first one does. */
function endingAt(file: string, at: number): string {
  const end = Math.max(...['\r', '\n'].map(each => file.slice(0, at).lastIndexOf(each)))
  if (end === -1) return /\r\n|\r|\n/u.exec(file)?.[0] ?? '\n'
  return file[end] === '\r' ? '\r' : file[end - 1] === '\r' ? '\r\n' : '\n'
}

const joinedApart = (one: string, other: string): string =>
  one.endsWith('\r') && other.startsWith('\n') ? `${one}\n${other}` : one + other

/** The file after what the person did in the editor. `splices` are by the drawn text, in order and apart. */
export function typedInto(file: string, splices: readonly Splice[]): string {
  const { toFile } = drawnText(file)
  let [typed, at] = ['', 0]
  for (const { from, to, insert } of splices) {
    const start = toFile(from)
    typed = joinedApart(typed, file.slice(at, start))
    typed = joinedApart(
      typed,
      insert.includes('\n') ? insert.replaceAll('\n', endingAt(file, start)) : insert,
    )
    at = toFile(to)
  }
  return joinedApart(typed, file.slice(at))
}

function lineStarts(text: string): readonly number[] {
  const starts = [0]
  for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n', end + 1))
    starts.push(end + 1)
  return starts
}

/** Laid out by the browser as one, a line of megabytes holds the whole page for seconds. */
const LONG_LINE = 100_000

export function hasLongLine(text: string): boolean {
  let from = 0
  while (text.length - from > LONG_LINE) {
    const end = text.indexOf('\n', from)
    if (end === -1 || end - from > LONG_LINE) return true
    from = end + 1
  }
  return false
}

export function lineOffsets(file: string): readonly number[] {
  const { toDrawn } = drawnText(file)
  return lineStarts(file).map(toDrawn)
}

export function drawnEdits(from: string, to: string): readonly Splice[] {
  const { text, toDrawn } = drawnText(from)
  const starts = lineStarts(from)
  return textEdits(from, to).flatMap(edit => {
    const [start, end] = [edit.from, edit.to].map(({ line, column }) =>
      toDrawn((starts[line] ?? from.length) + column),
    ) as [number, number]
    const isFirst = edit.from.line === 0 && edit.from.column === 0
    const put =
      isFirst && edit.insert.startsWith(MARK) ? edit.insert.slice(MARK.length) : edit.insert
    const insert = put.replace(ENDING, '\n')
    return text.slice(start, end) === insert ? [] : [{ from: start, to: end, insert }]
  })
}

export function changeBetween(was: string, now: string): Splice {
  const shorter = Math.min(was.length, now.length)
  let from = 0
  while (from < shorter && was[from] === now[from]) from += 1
  let end = 0
  while (end < shorter - from && was[was.length - 1 - end] === now[now.length - 1 - end]) end += 1
  return { from, to: was.length - end, insert: now.slice(from, now.length - end) }
}

/** The splices, by the text before the changes, as they are by the text after them. One where a change is goes. */
export function splicesAfter(
  changes: readonly Splice[],
  splices: readonly Splice[],
): readonly Splice[] {
  return splices.flatMap(({ from, to, insert }) => {
    let grown = 0
    for (const change of changes) {
      if (to <= change.from) break
      if (from < change.to) return []
      grown += change.insert.length - (change.to - change.from)
    }
    return [{ from: from + grown, to: to + grown, insert }]
  })
}

export function indentOf(text: string): string {
  const found = /^(\t| {2,8})(?=\S)/mu.exec(text)?.[1]
  return found ?? '  '
}
