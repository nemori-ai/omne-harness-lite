import type { Message, RecordEntryRef } from '@omne-harness/message'
import {
  callsOfMessage,
  isPriorFolded,
  resultCallIdOfMessage,
  textOfMessage,
  type FoldEntry,
} from './folded-entries.ts'
import { isSkipUserText } from './folded-ledger.ts'
import { estimateTokens, isLowSurrogate } from './folded-text.ts'

export const STATEMENTS_HEADER =
  '## Latest Statements of the User (quoted, whole unless marked; the last one is the newest)'
const LATEST_HEADER =
  '## Latest Messages (quoted, long ones cut where marked; the ones before them are in the ancestor log)'

/** What the user said, under its label in the ledger, which cuts what is long. */
export type Statement = Readonly<{ ordinal: number; text: string }>

/** So that a bare "go on" does not stand without what it goes on with. */
const STATEMENTS = 3
const STATEMENT_RE = /^> \[user e(\d+)\]$/u

/** Quoted, so that a later fold that reads the text back takes none of it for a line of its own. */
const quoted = (text: string, mark = '> '): string =>
  text
    .split(/\r?\n/u)
    .map(line => `${mark}${line}`)
    .join('\n')

const statementOf = ({ ordinal, text }: Statement): string =>
  `> [user e${ordinal}]\n${quoted(text, '> > ')}`

/** The two ends of a text with a mark between them. */
function endsOf(text: string, most: number): string {
  let head = Math.floor((most * 2) / 3)
  let tail = text.length - (most - head)
  if (isLowSurrogate(text.charCodeAt(head))) head -= 1
  if (isLowSurrogate(text.charCodeAt(tail))) tail += 1
  return `${text.slice(0, Math.max(0, head))}\n[${tail - head} characters left out]\n${text.slice(tail)}`
}

/** A text, or as much of its two ends as the tokens take in the form it is written in. */
function cutTo(text: string, tokens: number, written = (shown: string) => shown): string {
  let shown = text
  let most = text.length
  for (let size = estimateTokens(written(text)); size > tokens && most > 0;) {
    most = Math.floor(most * Math.min(0.9, tokens / size))
    shown = endsOf(text, most)
    size = estimateTokens(written(shown))
  }
  return shown
}

/** From the last one back, as many as the budget takes, in their order. */
function newest(texts: readonly string[], budgetTokens: number): string[] {
  let left = budgetTokens
  const from = texts.findLastIndex(text => (left -= estimateTokens(text)) < 0)
  return texts.slice(from + 1)
}

/** The last things the user said, over the sessions before and this one, in the order they were said. */
export function latestStatements(
  carried: readonly Statement[],
  entries: readonly FoldEntry[],
  ordinals: ReadonlyMap<RecordEntryRef, number>,
): (Statement & Readonly<{ ref?: RecordEntryRef }>)[] {
  const fresh = entries
    .filter(entry => entry.role === 'user' && !isPriorFolded(entry))
    .filter(entry => !isSkipUserText(entry.text.trim()))
    .map(({ ref, index, text }) => ({ ordinal: ordinals.get(ref) ?? index, text, ref }))
  return [...carried, ...fresh]
    .sort((left, right) => left.ordinal - right.ordinal)
    .slice(-STATEMENTS)
}

export function buildStatements(
  statements: readonly Statement[],
  budgetTokens: number,
): Readonly<{ text: string; whole: boolean }> {
  const last = statements.at(-1)
  const room = budgetTokens - estimateTokens(STATEMENTS_HEADER)
  if (last === undefined || room <= 0) return { text: '', whole: last === undefined }
  const written = statements.map(statementOf)
  const kept = newest(written, room)
  const whole = kept.length === written.length
  if (kept.length > 0) return { text: [STATEMENTS_HEADER, ...kept].join('\n'), whole }
  const form = (text: string) => statementOf({ ...last, text })
  return { text: `${STATEMENTS_HEADER}\n${form(cutTo(last.text, room, form))}`, whole }
}

/** The statements a fold carries, as `buildStatements` wrote them. */
export function statementsIn(text: string): Statement[] {
  const lines = text.split('\n')
  const from = lines.indexOf(STATEMENTS_HEADER)
  const found: { ordinal: number; lines: string[] }[] = []
  for (const line of from < 0 ? [] : lines.slice(from + 1)) {
    const begins = STATEMENT_RE.exec(line)
    if (begins !== null) found.push({ ordinal: Number(begins[1]), lines: [] })
    else if (line.startsWith('> > ')) found.at(-1)?.lines.push(line.slice(4))
    else break
  }
  return found.map(({ ordinal, lines: said }) => ({ ordinal, text: said.join('\n') }))
}

const MEDIA: ReadonlySet<string> = new Set(['image', 'file'])
/** The tokens shown of one text. A result can be read again; what was said is the thread to go on by. */
const SHOWN = { tool: 1500, call: 750, user: 300, said: 4000 } as const

function tokensShownOf(message: Message): number {
  if (message.role === 'tool' || message.role === 'user') return SHOWN[message.role]
  return SHOWN.said
}

function told(message: Message, names: ReadonlyMap<string, string>, budgetTokens: number): string {
  const callId = resultCallIdOfMessage(message)
  const from = callId === null ? message.role : `result of ${names.get(callId) ?? 'a call'}`
  const text = cutTo(textOfMessage(message), tokensShownOf(message))
  const media = message.blocks.filter(block => MEDIA.has(block.kind)).map(({ kind }) => `[${kind}]`)
  const calls = callsOfMessage(message)
  const each = Math.min(SHOWN.call, Math.floor(budgetTokens / 4 / Math.max(1, calls.length)))
  return [
    `[${from}]`,
    ...(text === '' ? [] : [text]),
    ...media,
    ...calls.map(call => `[call ${call.name}] ${cutTo(call.arguments, each)}`),
  ].join('\n')
}

/** The latest messages, so that the work goes on from the step it stopped at. */
export function quoteLatest(messages: readonly Message[], budgetTokens: number): string {
  const last = messages.at(-1)
  const room = budgetTokens - estimateTokens(LATEST_HEADER)
  if (last === undefined || room <= 0) return ''
  const names = new Map(
    messages.flatMap(message => callsOfMessage(message).map(call => [call.callId, call.name])),
  )
  const kept = newest(
    messages.map(message => quoted(told(message, names, room))),
    room,
  )
  if (kept.length === 0) kept.push(quoted(cutTo(told(last, names, room), room, quoted)))
  return [LATEST_HEADER, ...kept].join('\n')
}
