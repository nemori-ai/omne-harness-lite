import type { Message } from '@omne-harness/message'
import type { SessionAccess } from './identity.ts'
import { digestOf } from './operations.ts'

export const MENTION_LIMITS = Object.freeze({ most: 64, quoteLines: 200, quoteCharacters: 8000 })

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
  /** From 1, both ends in, by the version it was pointed at in. */
  lines?: MentionSpan
  place?: string
  quote?: Readonly<{ text: string; isDrafted: boolean }>
}>

/** A mention as the log holds it: at the version it was found at when the words were taken. */
export type HeldMention = Omit<Mention, 'quote' | 'isDrafted'>

export type MentionCheck =
  | Readonly<{ kind: 'here'; version: string | null; says: string }>
  /** Gone, never there and out of reach are one answer: which of them is not told. */
  | Readonly<{ kind: 'gone'; movedTo?: string }>
  | Readonly<{ kind: 'no-source' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type MentionChecks<P> = Readonly<{
  check(access: SessionAccess<P>, mention: Mention): Promise<MentionCheck>
}>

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

const isSpan = ({ from, to }: MentionSpan, least: number): boolean =>
  Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= least && to >= from

function shapeProblem(words: string, mention: Mention, after: number): string | null {
  const { at, by, lines, quote, shown } = mention
  if (lines !== undefined && !isSpan(lines, 1)) return 'its lines are no range of lines'
  if (
    quote !== undefined &&
    (quote.text.length > MENTION_LIMITS.quoteCharacters ||
      quote.text.split('\n').length > MENTION_LIMITS.quoteLines)
  )
    return `what it quotes is over ${String(MENTION_LIMITS.quoteLines)} lines or ${String(MENTION_LIMITS.quoteCharacters)} characters`
  if (at === null) return null
  if (by === 'interface') return 'what the interface adds stands nowhere in the words'
  if (!isSpan(at, 0) || at.to > words.length) return 'it stands outside the words'
  if (at.from < after) return 'it overlaps the one before it, or stands before it'
  return words.slice(at.from, at.to) === shown ? null : 'the words there are not what it shows'
}

/** The first mention that does not fit the words it came with. */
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

const ORIGIN = Object.freeze({ name: 'session.mentions', layer: 'mentions', version: '1' })
const named = (text: string): MentionText => ({
  text,
  origin: { ...ORIGIN, digest: digestOf(text) },
})

const DRAFTED = '人有没存的改动，读到的是存着的那一版。'
const DRAFTED_QUOTE = '，里面有没存的字，磁盘上还没有'

function lineOf({ by, shown, isDrafted }: Mention, says: string): string {
  return `${by === 'interface' ? '在看' : shown}  ${says}${isDrafted ? DRAFTED : ''}`
}

function quotesOf({ quote, shown }: Mention): readonly string[] {
  if (quote === undefined) return []
  return [
    `${shown}：人选中的原文，是选中那一刻的样子${quote.isDrafted ? DRAFTED_QUOTE : ''}。\n${quote.text}`,
  ]
}

const isSame = (one: Mention, other: Mention): boolean =>
  one.source === other.source && one.identity === other.identity

/** Settles what words point at: one a person pointed at that is not there stops them all, one the interface added is left out. */
export async function settleMentions(
  brought: readonly Mention[],
  check: (mention: Mention) => Promise<MentionCheck>,
): Promise<SettledMentions> {
  const byPerson = brought.filter(({ by }) => by === 'person')
  const held: HeldMention[] = []
  const lines: string[] = []
  const quotes: string[] = []
  for (const [index, mention] of brought.entries()) {
    if (mention.by === 'interface' && byPerson.some(each => isSame(each, mention))) continue
    const checked = await check(mention).catch((error: unknown): MentionCheck => ({
      kind: 'unavailable',
      diagnostic: String(error),
    }))
    if (checked.kind === 'here') {
      const { quote: _quote, isDrafted: _isDrafted, ...rest } = mention
      held.push({ ...rest, version: checked.version })
      lines.push(lineOf(mention, checked.says))
      quotes.push(...quotesOf(mention))
    } else if (mention.by === 'person') {
      const movedTo = checked.kind === 'gone' ? checked.movedTo : undefined
      return {
        kind: 'refused',
        mention: index,
        why: checked.kind,
        ...(movedTo !== undefined && { movedTo }),
      }
    }
  }
  const texts = lines.length === 0 ? [] : [lines.join('\n'), ...quotes]
  return { kind: 'settled', held, appended: texts.map(named) }
}
