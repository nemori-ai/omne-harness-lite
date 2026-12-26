import { changeBetween, type Words } from './words.ts'

/** What is typed after an `@` that may point at something: `from` is where the `@` stands, `to` is the caret. */
export type Fragment = Readonly<{ from: number; to: number; words: string }>

const SIGN = /[@＠]/u
const BEFORE_IS_WORD = /[A-Za-z0-9_.]/u
const FENCE = /^\s*```/u
const LONGEST = 200

export function isInCode(before: string): boolean {
  const lines = before.split('\n')
  if (lines.slice(0, -1).filter(line => FENCE.test(line)).length % 2 === 1) return true
  return ((lines.at(-1) ?? '').match(/`/gu)?.length ?? 0) % 2 === 1
}

/** The one the caret is in: on its line, with nothing pointed at in between. */
export function fragmentAt({ text, chips }: Words, caret: number): Fragment | null {
  const isInChip = chips.some(({ from, to }) => from < caret && caret < to)
  if (isInChip) return null
  const line = text.lastIndexOf('\n', caret - 1) + 1
  const first = Math.max(line, caret - LONGEST, ...chips.filter(c => c.to <= caret).map(c => c.to))
  for (let from = caret - 1; from >= first; from -= 1) {
    if (!SIGN.test(text[from] ?? '')) continue
    const before = text[from - 1] ?? ''
    const isAfterChip = chips.some(({ to }) => to === from)
    if (!isAfterChip && BEFORE_IS_WORD.test(before)) continue
    return isInCode(text.slice(0, from))
      ? null
      : { from, to: caret, words: text.slice(from + 1, caret) }
  }
  return null
}

/** Where places in one text are in the next; those in what was changed are gone. */
export function placesAfter(places: readonly number[], text: string, next: string): number[] {
  if (text === next) return [...places]
  const { from, to, insert } = changeBetween(text, next)
  return places.flatMap(place => {
    if (place < from) return [place]
    return place >= to ? [place - to + from + insert.length] : []
  })
}

const NAME = /^[\w./-]*/u

/** Where it is once the text around it changed; what goes on with the name at its end is a part of it. */
export function fragmentAfter(
  { from, to }: Fragment,
  text: string,
  next: string,
  name: string,
): Fragment | null {
  const change = changeBetween(text, next)
  const by = next.length - text.length
  const written = (start: number, end: number): Fragment => ({
    from: start,
    to: end,
    words: next.slice(start + 1, end),
  })
  if (change.to <= from) return written(from + by, to + by)
  if (change.from <= from) return null
  if (change.from > to) return written(from, to)
  if (change.to < to) return written(from, to + by)
  return written(from, change.from + goesOn(change.insert, name.slice(change.from - from - 1)))
}

function goesOn(typed: string, name: string): number {
  let same = 0
  while (same < Math.min(typed.length, name.length) && typed[same] === name[same]) same += 1
  return Math.max(same, NAME.exec(typed)?.[0].length ?? 0)
}
