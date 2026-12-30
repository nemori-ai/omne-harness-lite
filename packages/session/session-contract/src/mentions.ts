import { MENTIONS_LAYER, ON_SCREEN_LAYER, type Message } from '@omne-harness/message'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import type { SessionAccess } from './identity.ts'
import { digestOf } from './operations.ts'
import type { InInstance } from './touched-files.ts'

export const MENTION_LIMITS = Object.freeze({
  most: 64,
  quoteLines: 200,
  quoteCharacters: 8000,
  /** For all of one message together: past this, what is not yet found cannot be checked now. */
  checkedWithinMs: 3_000,
})
const CHECKED_AT_ONCE = 8

export type MentionSpan = Readonly<{ from: number; to: number }>

/** One thing pointed at beside the words. `identity` is its source's to read; `at` is where it stands in the words, in UTF-16 units. */
export type Mention = Readonly<{
  source: string
  identity: string
  version: string | null
  shown: string
  by: 'person' | 'interface'
  at: MentionSpan | null
  isDrafted: boolean
  lines?: MentionSpan
  place?: string
  quote?: Readonly<{ text: string; isDrafted: boolean }>
}>

export type HeldMention = Omit<Mention, 'quote' | 'isDrafted'> &
  Readonly<{ shownFile?: MentionedFile }>
export type MentionedFile = InInstance & Readonly<{ path: string; atMs: number }>

export type MentionCheck =
  | Readonly<{ kind: 'here'; version: string | null; says: string; file?: MentionedFile }>
  /** Gone, never there and out of reach are one answer: which of them is not told. */
  | Readonly<{ kind: 'gone'; movedTo?: string }>
  | Readonly<{ kind: 'no-source' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type MentionChecks<P> = Readonly<{
  open(access: SessionAccess<P>, signal: AbortSignal): CheckMention
}>
export type CheckMention = (mention: Mention) => Promise<MentionCheck>

export type MentionRefusal = Readonly<{
  mention: number
  why: Exclude<MentionCheck['kind'], 'here'>
  movedTo?: string
}>

export type MentionText = Readonly<{
  text: string
  origin: Readonly<{ name: string; layer: string; version: string; digest: string }>
}>

export type SettledMentions =
  | Readonly<{
      kind: 'settled'
      held: readonly HeldMention[]
      appended: readonly MentionText[]
    }>
  | (Readonly<{ kind: 'refused' }> & MentionRefusal)

const wordsOf = (message: Message): string =>
  message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')

const ANY_BREAK = /\r\n|[\n\v\f\r\x85\u2028\u2029]/u

const isSpan = ({ from, to }: MentionSpan, least: number): boolean =>
  Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= least && to >= from

function shapeProblem(words: string, mention: Mention, after: number): string | null {
  const { at, by, lines, quote, shown } = mention
  if (lines !== undefined && !isSpan(lines, 1)) return 'its lines are no range of lines'
  if (
    quote !== undefined &&
    (quote.text.length > MENTION_LIMITS.quoteCharacters ||
      quote.text.split(ANY_BREAK).length > MENTION_LIMITS.quoteLines)
  )
    return `what it quotes is over ${String(MENTION_LIMITS.quoteLines)} lines or ${String(MENTION_LIMITS.quoteCharacters)} characters`
  if (at === null) return null
  if (by === 'interface') return 'what the interface adds stands nowhere in the words'
  if (!isSpan(at, 0) || at.to > words.length) return 'it stands outside the words'
  if (at.from < after) return 'it overlaps the one before it, or stands before it'
  return words.slice(at.from, at.to) === shown ? null : 'the words there are not what it shows'
}

export function mentionProblem(
  message: Message,
  mentions: readonly Mention[],
): Readonly<{ mention: number; reason: string }> | null {
  if (mentions.length > MENTION_LIMITS.most)
    return {
      mention: MENTION_LIMITS.most,
      reason: `one message points at most at ${String(MENTION_LIMITS.most)} things`,
    }
  const words = wordsOf(message)
  let after = 0
  for (const [index, mention] of mentions.entries()) {
    const reason = shapeProblem(words, mention, after)
    if (reason !== null) return { mention: index, reason }
    after = mention.at?.to ?? after
  }
  return null
}

const BREAKING = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const escaped = (text: string): string =>
  Array.from({ length: text.length }, (_, at) => text.charCodeAt(at))
    .map(unit => `\\u${unit.toString(16).padStart(4, '0')}`)
    .join('')

/** A name somebody else chose, for the model to read: in quotes it cannot leave, with no character that breaks or turns a line. */
export const quotedName = (name: string): string => JSON.stringify(name).replace(BREAKING, escaped)

const named = (name: string, layer: string, text: string): MentionText => ({
  text,
  origin: { name, layer, version: '1', digest: digestOf(text) },
})
const byName = (text: string): MentionText => named('session.mentions', MENTIONS_LAYER, text)
const quoted = (text: string): MentionText => named('session.mentions', 'quotes', text)
const onScreen = (text: string): MentionText => named('session.on-screen', ON_SCREEN_LAYER, text)

const DRAFTED =
  '人有没存的改动，读到的是存着的那一版；没存的字留在人那边，你改它、给它改名或移走都不会丢，不用先存。'
const DRAFTED_QUOTE = '，里面有没存的字，磁盘上还没有'
const QUOTE_MARK = '> '
const QUOTE_END = '选中的原文到此为止。'

const lineOf = (head: string, says: string, isDrafted: boolean): string =>
  `${head}  ${says}${isDrafted ? DRAFTED : ''}`

function quotesOf({ quote, shown }: Mention): readonly string[] {
  if (quote === undefined) return []
  const about = `${quotedName(shown)}：人选中的原文，是选中那一刻的样子${quote.isDrafted ? DRAFTED_QUOTE : ''}。`
  const lines = quote.text.split(ANY_BREAK).map(line => `${QUOTE_MARK}${line}`)
  return [[`${about}每一行前面加了“${QUOTE_MARK}”：`, ...lines, QUOTE_END].join('\n')]
}

const isSame = (one: Mention, other: Mention): boolean =>
  one.source === other.source && one.identity === other.identity

type Placed = Readonly<{ index: number; mention: Mention }>

function toCheck(brought: readonly Mention[]): readonly Placed[] {
  const placed = brought.map((mention, index) => ({ mention, index }))
  const byPerson = placed.filter(({ mention }) => mention.by === 'person')
  const seen = placed.find(({ mention }) => mention.by === 'interface')
  return seen === undefined || byPerson.some(({ mention }) => isSame(mention, seen.mention))
    ? byPerson
    : [...byPerson, seen]
}

const LATE: MentionCheck = { kind: 'unavailable', diagnostic: 'it did not answer in time' }

/** Runs the checks some at a time, in one time for all: past it each left is one that could not be made. */
async function checkedAll(
  asked: readonly Placed[],
  open: (signal: AbortSignal) => CheckMention,
  withinMs: number,
): Promise<readonly MentionCheck[]> {
  const over = new AbortController()
  const timer = setTimeout(() => over.abort(), withinMs)
  const answers: MentionCheck[] = []
  const left = [...asked.entries()]
  const work = async (check: CheckMention): Promise<void> => {
    for (let next = left.shift(); next !== undefined; next = left.shift()) {
      const [at, { mention }] = next
      const made = over.signal.aborted
        ? LATE
        : await unlessAborted(check(mention), over.signal).catch((error: unknown) => ({
            kind: 'unavailable' as const,
            diagnostic: String(error),
          }))
      answers[at] = made === ABORTED ? LATE : made
    }
  }
  try {
    const opened = Promise.resolve(over.signal).then(open)
    const check: CheckMention = async mention => (await opened)(mention)
    await Promise.all(Array.from({ length: CHECKED_AT_ONCE }, () => work(check)))
    return answers
  } finally {
    clearTimeout(timer)
    over.abort()
  }
}

function shownWith(
  { by, quote }: Mention,
  { version, file }: Extract<MentionCheck, { kind: 'here' }>,
): Pick<HeldMention, 'shownFile'> {
  const isShown = by === 'person' && quote !== undefined && version !== null
  return isShown && file !== undefined ? { shownFile: file } : {}
}

/** Settles what words point at: one a person pointed at that is not there stops them all, one the interface added is left out. */
export async function settleMentions(
  brought: readonly Mention[],
  open: (signal: AbortSignal) => CheckMention,
  withinMs: number = MENTION_LIMITS.checkedWithinMs,
): Promise<SettledMentions> {
  const asked = toCheck(brought)
  const checked = await checkedAll(asked, open, withinMs)
  const held: HeldMention[] = []
  const lines: string[] = []
  const quotes: string[] = []
  const seen: string[] = []
  for (const [at, { index, mention }] of asked.entries()) {
    const found = checked[at]!
    const { quote: _, isDrafted, ...rest } = mention
    if (found.kind === 'here') {
      held.push({ ...rest, version: found.version, ...shownWith(mention, found) })
      if (mention.by === 'interface') seen.push(lineOf('在看', found.says, isDrafted))
      else lines.push(lineOf(quotedName(mention.shown), found.says, isDrafted))
      if (mention.by === 'person') quotes.push(...quotesOf(mention))
    } else if (mention.by === 'person') {
      const movedTo = found.kind === 'gone' ? found.movedTo : undefined
      return {
        kind: 'refused',
        mention: index,
        why: found.kind,
        ...(movedTo !== undefined && { movedTo }),
      }
    }
  }
  const words = lines.length === 0 ? [] : [byName(lines.join('\n'))]
  const appended = [...words, ...quotes.map(quoted), ...seen.map(onScreen)]
  return { kind: 'settled', held, appended }
}
