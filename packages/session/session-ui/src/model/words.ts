import type { SentMention } from './looking-at.ts'

/** One thing pointed at: a pointer, and what a person reads of it. `within`: the name of the workspace it is in. */
export type Pointed = Readonly<
  Pick<SentMention, 'source' | 'identity' | 'version' | 'shown' | 'lines' | 'place' | 'quote'>
> &
  Readonly<{
    kind: string
    icon: string
    name: string
    within: string | null
    isTooLong?: true
  }>

export type Refusal = Readonly<{ text: string; movedTo?: string; isDoubt?: true }>

/** A thing pointed at where it stands in the words, by UTF-16 units: the words there are what it shows. */
export type Chip = Readonly<{ from: number; to: number; pointed: Pointed; refusal?: Refusal }>

export type Words = Readonly<{ text: string; chips: readonly Chip[] }>

export const NO_WORDS: Words = Object.freeze({ text: '', chips: Object.freeze([]) })
const MOST_POINTED = 64
export const TOO_MANY = `一句话最多指 ${String(MOST_POINTED)} 样`
export const isFull = ({ chips }: Words): boolean => chips.length >= MOST_POINTED

/** With no more things in them than there is room for beside these: the rest are plain words. */
export const fitting = (words: Words, beside: number): Words =>
  beside + words.chips.length <= MOST_POINTED
    ? words
    : { ...words, chips: words.chips.slice(0, Math.max(0, MOST_POINTED - beside)) }

export const hasRoomFor = (chips: readonly Chip[], more: number): boolean =>
  chips.length + more <= MOST_POINTED

export const wordsOf = (text: string): Words =>
  text === '' ? NO_WORDS : { text: text.replaceAll(/\r\n?/gu, '\n'), chips: [] }
export const isBlank = ({ text }: Pick<Words, 'text'>): boolean => text.trim() === ''

const moved = (chips: readonly Chip[], by: number): readonly Chip[] =>
  chips.map(chip => ({ ...chip, from: chip.from + by, to: chip.to + by }))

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

/** As it is shown among the others: a name another of them has too is written with that of its workspace. */
export const toldApart = (pointed: Pointed, chips: readonly Chip[]): Pointed => {
  const { shown, name, within, identity } = pointed
  const isTaken = chips.some(
    ({ pointed: other }) =>
      other.name === name && other.identity !== identity && other.within !== within,
  )
  const whole = `@${within ?? ''}/${name}`
  return isTaken && within !== null && !shown.startsWith(whole)
    ? { ...pointed, shown: shown.replace(`@${name}`, () => whole) }
    : pointed
}

export function withoutQuote({ quote: _quote, ...pointed }: Pointed): Pointed {
  return pointed
}

export const pointedAnew = (was: Pointed, now: Pointed): Pointed => {
  const { lines, place, quote, isTooLong, shown, name } = was
  const after = shown.slice(shown.lastIndexOf(name) + name.length)
  return {
    ...now,
    shown: `${now.shown}${after}`,
    ...(lines === undefined ? {} : { lines }),
    ...(place === undefined ? {} : { place }),
    ...(quote === undefined ? {} : { quote }),
    ...(isTooLong === undefined ? {} : { isTooLong }),
  }
}

export type Told = Readonly<{ now: Pointed } | { doubt: string }>

export function settled(chip: Chip, told: Told, chips: readonly Chip[]): Chip {
  const { refusal, pointed: was, ...place } = chip
  const isRefused = refusal !== undefined && refusal.isDoubt !== true
  if ('doubt' in told)
    return isRefused ? chip : { ...chip, refusal: { text: told.doubt, isDoubt: true } }
  const { kind, icon, name, within, version, shown } = told.now
  const after = was.lines === undefined ? '' : linesShown(was.lines)
  const now = { ...was, kind, icon, name, within, version: was.version ?? version }
  const isToldApart = was.shown === `@${within ?? ''}/${name}${after}`
  const pointed = { ...now, shown: isToldApart ? was.shown : `${shown}${after}` }
  return { ...place, pointed: toldApart(pointed, chips), ...(isRefused ? { refusal } : {}) }
}

export const linesShown = ({ from, to }: Readonly<{ from: number; to: number }>): string =>
  from === to ? `:${String(from)}` : `:${String(from)}-${String(to)}`

export const startOf = ({ text }: Pick<Words, 'text'>): number =>
  text.length - text.trimStart().length

export const APART = wordsOf('\n\n')

export function inFront(before: Words, now: Words): Words {
  const rest = cutOf(now, startOf(now), now.text.length)
  return joined(before, before.text === '' || rest.text === '' ? NO_WORDS : APART, rest)
}

const chipOf = (pointed: Pointed): Words => ({
  text: pointed.shown,
  chips: [{ from: 0, to: pointed.shown.length, pointed }],
})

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

export function rewritten(words: Words, text: string): Words {
  const { from, to, insert } = changeBetween(words.text, text)
  return joined(cutOf(words, 0, from), wordsOf(insert), cutOf(words, to, words.text.length))
}

export const linesSaid = ({ from, to }: Readonly<{ from: number; to: number }>): string =>
  from === to ? `第 ${String(from)} 行` : `第 ${String(from)} 到 ${String(to)} 行`

export function readAloud({ name, lines, place, within }: Pointed): string {
  const where = lines === undefined ? (place ?? null) : linesSaid(lines)
  const parts = [
    `点名`,
    where === null ? name : `${name} ${where}`,
    ...(within === null || within === name ? [] : [`工作区 ${within}`]),
  ]
  return parts.join('，')
}

/** What a person pointed at, as it goes with the words. `isDrafted`: whether it has a draft on this device now. */
export const mentionsIn = (
  { chips }: Words,
  isDrafted: (identity: string) => boolean,
): readonly SentMention[] =>
  chips.map(({ from, to, pointed }) => {
    const {
      kind: _kind,
      icon: _icon,
      name: _name,
      within: _within,
      isTooLong: _,
      ...pointer
    } = pointed
    return { ...pointer, by: 'person', at: { from, to }, drafted: isDrafted(pointer.identity) }
  })
