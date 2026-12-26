import type { SentMention } from './looking-at.ts'

export type PointedKind = 'file' | 'directory' | 'workspace' | 'passage' | 'change'

/** One thing pointed at: a pointer, and what a person reads of it. `within`: the name of the workspace it is in. */
export type Pointed = Readonly<
  Pick<SentMention, 'source' | 'identity' | 'version' | 'shown' | 'lines' | 'place' | 'quote'>
> &
  Readonly<{ kind: PointedKind; name: string; within: string | null }>

/** Why it was not taken, as it was sent last; `movedTo`: where it went, when its source knows. */
export type Refusal = Readonly<{ text: string; movedTo?: string }>

/** A thing pointed at where it stands in the words, by UTF-16 units: the words there are what it shows. */
export type Chip = Readonly<{ from: number; to: number; pointed: Pointed; refusal?: Refusal }>

/** What is written: words, and the things pointed at in them, first to last and none over another. */
export type Words = Readonly<{ text: string; chips: readonly Chip[] }>

export const NO_WORDS: Words = Object.freeze({ text: '', chips: Object.freeze([]) })
export const MOST_POINTED = 64

export const wordsOf = (text: string): Words =>
  text === '' ? NO_WORDS : { text: text.replaceAll(/\r\n?/gu, '\n'), chips: [] }
export const isBlank = ({ text }: Pick<Words, 'text'>): boolean => text.trim() === ''

const moved = (chips: readonly Chip[], by: number): readonly Chip[] =>
  chips.map(chip => ({ ...chip, from: chip.from + by, to: chip.to + by }))

/** The part of the words between two places, with the things that are wholly in it. */
export const cutOf = ({ text, chips }: Words, from: number, to: number): Words => ({
  text: text.slice(from, to),
  chips: moved(
    chips.filter(chip => chip.from >= from && chip.to <= to),
    -from,
  ),
})

export const joined = (...parts: readonly Words[]): Words =>
  parts.reduce(
    (all, part) => ({
      text: all.text + part.text,
      chips: [...all.chips, ...moved(part.chips, all.text.length)],
    }),
    NO_WORDS,
  )

export const startOf = ({ text }: Pick<Words, 'text'>): number =>
  text.length - text.trimStart().length

export const APART = wordsOf('\n\n')

/** What was written before, put in front of what is written now: both are kept, a line apart. */
export function inFront(before: Words, now: Words): Words {
  const rest = cutOf(now, startOf(now), now.text.length)
  return joined(before, before.text === '' || rest.text === '' ? NO_WORDS : APART, rest)
}

const chipOf = (pointed: Pointed): Words => ({
  text: pointed.shown,
  chips: [{ from: 0, to: pointed.shown.length, pointed }],
})

/** Things put between what is before and after them, each with a space on both sides. */
export function chipsBetween(before: string, pointed: readonly Pointed[], after: string): Words {
  const space = wordsOf(' ')
  const open = before === '' || /\s$/u.test(before) ? NO_WORDS : space
  const all = pointed.flatMap((each, at) => (at === 0 ? [chipOf(each)] : [space, chipOf(each)]))
  return joined(open, ...all, /^\s/u.test(after) ? NO_WORDS : space)
}

/** The one stretch in which two texts differ: `to` is in the first, `insert` is what the second has there. */
export function changeBetween(text: string, next: string) {
  const most = Math.min(text.length, next.length)
  let from = 0
  while (from < most && text[from] === next[from]) from += 1
  let after = 0
  while (after < most - from && text.at(-1 - after) === next.at(-1 - after)) after += 1
  return {
    from,
    to: text.length - after,
    insert: next.slice(from, next.length - after),
  }
}

export const linesSaid = ({ from, to }: Readonly<{ from: number; to: number }>): string =>
  from === to ? `第 ${String(from)} 行` : `第 ${String(from)} 到 ${String(to)} 行`

/** A chip as a screen reader says it. */
export function readAloud({ name, lines, place, within, kind }: Pointed): string {
  const where = lines === undefined ? (place ?? null) : linesSaid(lines)
  const parts = [
    `点名`,
    where === null ? name : `${name} ${where}`,
    ...(within === null || kind === 'workspace' ? [] : [`工作区 ${within}`]),
  ]
  return parts.join('，')
}

/** What a person pointed at, as it goes with the words. `isDrafted`: whether it has a draft on this device now. */
export const mentionsIn = (
  { chips }: Words,
  isDrafted: (identity: string) => boolean,
): readonly SentMention[] =>
  chips.map(({ from, to, pointed }) => {
    const { kind: _kind, name: _name, within: _within, ...pointer } = pointed
    return { ...pointer, by: 'person', at: { from, to }, drafted: isDrafted(pointer.identity) }
  })
