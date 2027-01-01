import { itemIdOf, type Item, type ItemId } from './values.ts'
import { standsOf, withAgent, type Row, type Stands } from './standing.ts'
import type { Book } from './values.ts'

/** The words of the person by their number in the book, as the history has them. A word left out could not be read. */
export type Quotes = Readonly<Partial<Record<ItemId, string>>>

const ASK_CHARS = 240
const WORD_CHARS = 160
const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length

export const short = (text: string, most: number): string => {
  const line = text.replace(/\s+/gu, ' ').trim()
  const signs = [...line]
  return signs.length <= most ? line : `${signs.slice(0, most - 1).join('')}…`
}

/** As many of the lines as fit, from the first on, and how many are left out. */
function fitted(lines: readonly string[], most: number): readonly [readonly string[], number] {
  let left = most
  const shown = lines.findIndex(line => (left -= bytes(line) + 1) < 0)
  return shown === -1 ? [lines, 0] : [lines.slice(0, shown), lines.length - shown]
}

export function itemLine({ item }: Readonly<{ item: Item }>, quotes: Quotes): string {
  const id = itemIdOf(item)
  if (item.kind === 'word')
    return `${id} ${short(quotes[id] ?? '(cannot be read now)', WORD_CHARS)}`
  const files = item.paths.join(', ')
  return `${id} ${short(files, WORD_CHARS)} changed by others. What you wrote from it may no longer be right`
}

const WORDS_BYTES = 16_000
const ONE_WORD_CHARS = 3_900

/** Words as they were said, as many as fit; those that do not are named, and so is what is not in the list. */
export function wordsText({ items }: Pick<Book, 'items'>, quotes: Quotes, ids: readonly ItemId[]) {
  const open = new Set(items.filter(({ became }) => became === null).map(itemIdOf))
  const known = ids.filter(id => open.has(id))
  const whole = known.map(id => {
    const said = [...(quotes[id] ?? '(cannot be read now)')]
    const left = said.length - ONE_WORD_CHARS
    const end = left > 0 ? `\n(${String(left)} more characters are left out)` : ''
    return `${id}: ${said.slice(0, ONE_WORD_CHARS).join('')}${end}`
  })
  const [shown, more] = fitted(whole, WORDS_BYTES)
  const gone = ids.filter(id => !open.has(id))
  return [
    ...shown,
    ...(more === 0
      ? []
      : [`Not shown yet: ${known.slice(shown.length).join(', ')}. Ask for them next.`]),
    ...(gone.length === 0 ? [] : [`Has an outcome, or is not in the book: ${gone.join(', ')}.`]),
  ].join('\n\n')
}

export function askLine({ id, ask }: Pick<Row, 'id' | 'ask'>): string {
  const next = ask.next === null ? '' : ` | next: ${short(ask.next, ASK_CHARS)}`
  return `${id} ${short(ask.says, ASK_CHARS)}${next}`
}

const backOf = ({ ask: { standing } }: Row) => (standing.kind === 'open' ? standing.back : null)
/** What the agent did itself is told when it is about to stop, not at each write. */
const isOwn = (row: Row): boolean => backOf(row)?.by === 'self'

export type AskedBlock = Readonly<{
  rules?: readonly string[]
  asks: readonly string[]
  more: number
  use: string
}>
export type OpenBlock = Readonly<{
  yours: number
  person: number
  waiting: number
  words: readonly string[]
  changes: readonly string[]
  again: readonly string[]
  more: number
  do?: string
}>

const FIRST =
  'What they want is not written down yet. Do that now, before you go on with the work: LongRun {"command":"record","intent":"write down what they asked","params":{"words":"new","asks":["…","…"]}}, each thing they want as an ask of its own, and what holds for all the work from now on in rules: ["…"].'
const THEN =
  'Say what these words became before you go on with the work: LongRun record, words: "new", with asks (new ones only), rules (what holds from now on, each time), changes, drops, reopens or answers, or aside when there is nothing to do.'
const agrees = (file: string): string =>
  `What you made from ${file} before may be wrong now. Before you go on with the work: LongRun {"command":"record","intent":"keep what was made from it right","params":{"words":"new","asks":["all that was made so far from ${file} agrees with it as it is now"]}}, or aside in place of asks when nothing was made from it.`

const idsOf = (items: Stands['items']): readonly ItemId[] =>
  items.flatMap(({ id, item }) => (item.older === true ? [id] : []))
const older = (ids: readonly ItemId[]): string =>
  ids.length === 0
    ? ''
    : `${ids[0] ?? ''}${ids.length > 1 ? ` to ${ids.at(-1) ?? ''}` : ''}, said before this book was opened, may be out of your sight, and some of it may still hold. Before you go on with the work, read it whole: LongRun {"command":"show","intent":"read what they said before","params":{"words":["${ids[0] ?? ''}","…"]}}. Then record with those numbers in words: rules for what still holds each time, asks for what is not done yet, aside for what is over.`

export function hintOf({ asks }: Pick<Book, 'asks'>, { items }: Pick<Stands, 'items'>) {
  const changed = items
    .flatMap(({ item }) => (item.kind === 'change' ? item.paths : []))
    .map(path => path.split('/').at(-1) ?? path)
  const isSpoken = items.some(({ item }) => item.kind === 'word' && item.older !== true)
  const before = older(idsOf(items))
  const told = [
    ...(before === '' ? [] : [before]),
    ...(isSpoken ? [asks.length === 0 ? FIRST : THEN] : []),
    ...(changed.length === 0 ? [] : [agrees(short([...new Set(changed)].join(', '), 60))]),
  ]
  return told.length === 0 ? null : told.join(' ')
}

export const ASKED_BYTES = 4_096
export const OPEN_BYTES = 1_536
const RULE_BYTES = 1_536
const USE = 'LongRun, or through Tools if it is not among your tools'

/** What stands to be done, kept in front of the model: it changes when an ask does, not when the work moves. */
export function askedBlock(book: Book, now: string): AskedBlock {
  const stands = standsOf(book, now)
  const [rules, unsaid] = fitted(stands.rules.map(askLine), RULE_BYTES)
  const taken = rules.length === 0 ? 0 : bytes(rules) + 10
  const rows = stands.open.filter(row => !isOwn(row))
  const [asks, more] = fitted(rows.map(askLine), ASKED_BYTES - bytes(USE) - 64 - taken)
  return { ...(rules.length === 0 ? {} : { rules }), asks, more: more + unsaid, use: USE }
}

const inSight = ({ items }: Stands) => items.filter(({ item }) => item.older !== true)

/** What the model does not know from its own calls: words and changes without an outcome, and asks that came back. */
export function openBlock(book: Book, quotes: Quotes, now: string): OpenBlock {
  const stands = standsOf(book, now)
  const yours = withAgent(stands).filter(row => !isOwn(row))
  const lines = [
    ...inSight(stands).map(({ item }) => [item.kind, itemLine({ item }, quotes)] as const),
    ...yours.flatMap(row => {
      const back = backOf(row)
      return back === null
        ? []
        : [['again', `${row.id} open again: ${short(back.why, WORD_CHARS)}`] as const]
    }),
  ]
  const hint = hintOf(book, stands)
  const [shown, more] = fitted(
    lines.map(([, line]) => line),
    OPEN_BYTES - 128 - bytes(hint ?? ''),
  )
  const of = (kind: string) =>
    lines.slice(0, shown.length).flatMap(([is, line]) => (is === kind ? [line] : []))
  const held = (by: Row['with'][]) => stands.open.filter(row => by.includes(row.with)).length
  return {
    yours: yours.length,
    person: held(['person']),
    waiting: held(['time', 'event']),
    words: of('word'),
    changes: of('change'),
    again: of('again'),
    more,
    ...(hint === null ? {} : { do: hint }),
  }
}

export type Told = Readonly<{ asked: AskedBlock; open: OpenBlock }>
export const toldOf = (book: Book, quotes: Quotes, now: string): Told => ({
  asked: askedBlock(book, now),
  open: openBlock(book, quotes, now),
})

const WAYS = [
  'For each one, look at the workspace as it is now, the early parts as well as the last.',
  '  It holds            -> LongRun `done`, with what you saw. Several fit in one call.',
  '  It is not there yet -> go on with it.',
  '  Only the person can settle it, or it has to wait for a time or for something outside -> LongRun `wait`.',
].join('\n')
const WAY_OF_WORDS =
  '  A word or a change (W, C) -> LongRun `record`, words: "new", with what they became: `asks` for each thing they want and for what has to agree with a file others changed, `rules` for what holds from now on, `changes` to an ask that stands, or `aside` when there is nothing to do. Do this first: what they want is met only as an ask (R).'

const throughout = ({ rules }: Stands): string =>
  `Throughout, ${rules.map(({ id }) => id).join(', ')} hold: look whether what you did since the last word keeps to them.`

const ENDING_BYTES = 6_000

/** The question before the work ends: each thing still in the hands of the agent, by name, and the ways to go. */
export function endingText(stands: Stands, quotes: Quotes): string {
  const before = older(idsOf(stands.items))
  const lines = [
    ...(before === '' ? [] : [before]),
    ...inSight(stands).map(({ item }) => itemLine({ item }, quotes)),
    ...withAgent(stands).map(row => {
      const back = backOf(row)
      return back === null ? askLine(row) : `${askLine(row)}\n      ${back.why}`
    }),
  ].map(line => `  ${line}`)
  const [shown, more] = fitted(lines, ENDING_BYTES)
  return [
    'Before you stop, each of these needs an outcome.',
    ...shown,
    ...(more === 0 ? [] : [`  and ${String(more)} more: LongRun show lists them`]),
    ...(stands.rules.length === 0 ? [] : [throughout(stands)]),
    WAYS,
    ...(inSight(stands).length === 0 ? [] : [WAY_OF_WORDS]),
  ].join('\n')
}

export function stuckText(stands: Stands, quotes: Quotes): string {
  const words = stands.items.map(({ id, item }) =>
    item.kind === 'word'
      ? `你说的「${short(quotes[id] ?? id, 60)}」还没有交代`
      : `${item.paths.join('、')} 变了，还没说怎么处置`,
  )
  const asks = withAgent(stands).map(({ ask }) => short(ask.says, 80))
  const all = [...asks, ...words]
  const more = all.length > 8 ? [`另有 ${String(all.length - 8)} 条`] : []
  return [
    `停了，还差 ${String(all.length)} 条：`,
    ...[...all.slice(0, 8), ...more].map(line => `- ${line}`),
  ].join('\n')
}
