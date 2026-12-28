import type { Message, RecordEntryRef } from '@omne-harness/message'
import {
  callsOfMessage,
  resultCallIdOfMessage,
  textOfMessage,
  type FoldEntry,
} from './folded-entries.ts'
import type { StateFoldedWzConfiguration } from './default-configuration.ts'
import { isSkipUserText } from './folded-ledger.ts'
import { estimateTokens, isLowSurrogate } from './folded-text.ts'

export const STATEMENTS_HEADER =
  '## Latest Statements of the User (quoted, whole unless marked; the last one is the newest)'
const LATEST_HEADER =
  '## Latest Messages (quoted, long ones cut where marked; the ones before them are in the log)'

type Said = Readonly<{ ordinal: number; text: string; ref?: RecordEntryRef }>
/** `answers` is the reply right before the newest one: a bare "do it" says nothing without it, and what an older one answers may be overtaken. */
export type Statement = Said & Readonly<{ answers?: Said }>

const SAID_RE = /^> \[(user|you said) e(\d+)(?:, and the user answers)?\]$/u

/** Quoted, so that a later fold that reads the text back takes none of it for a line of its own. */
const quoted = (text: string, mark = '> '): string =>
  text
    .split(/\r?\n/u)
    .map(line => `${mark}${line}`)
    .join('\n')

const statementOf = ({ ordinal, text }: Said): string =>
  `> [user e${ordinal}]\n${quoted(text, '> > ')}`
const answeredOf = ({ ordinal, text }: Said): string =>
  `> [you said e${ordinal}, and the user answers]\n${quoted(text, '> > ')}`

const HEAD = { instruction: 2 / 3, reply: 1 / 3 } as const

function endsOf(text: string, most: number, share: number): string {
  let head = Math.floor(most * share)
  let tail = text.length - (most - head)
  if (isLowSurrogate(text.charCodeAt(head))) head -= 1
  if (isLowSurrogate(text.charCodeAt(tail))) tail += 1
  return `${text.slice(0, Math.max(0, head))}\n[${tail - head} characters left out]\n${text.slice(tail)}`
}

/** A text, or as much of its two ends as the tokens take in the form it is written in. */
function cutTo(
  text: string,
  tokens: number,
  written = (shown: string) => shown,
  share: number = HEAD.instruction,
): string {
  let shown = text
  let most = text.length
  for (let size = estimateTokens(written(text)); size > tokens && most > 0;) {
    most = Math.floor(most * Math.min(0.9, tokens / size))
    shown = endsOf(text, most, share)
    size = estimateTokens(written(shown))
  }
  return shown
}

function newest(texts: readonly string[], budgetTokens: number): string[] {
  let left = budgetTokens
  const from = texts.findLastIndex(text => (left -= estimateTokens(text)) < 0)
  return texts.slice(from + 1)
}

function replyBefore(
  statement: Statement,
  entries: readonly FoldEntry[],
  ordinals: ReadonlyMap<RecordEntryRef, number>,
): Said | undefined {
  const at = entries.findIndex(({ ref }) => ref === statement.ref)
  const before = entries.findLast(
    ({ role, delivered }, index) =>
      index < at && (role !== 'system_reminder' || delivered === true),
  )
  if (before?.role !== 'assistant' || before.calls.length > 0 || before.text.trim() === '') return
  return { ordinal: ordinals.get(before.ref) ?? before.index, text: before.text, ref: before.ref }
}

export function latestStatements(
  carried: readonly Statement[],
  entries: readonly FoldEntry[],
  ordinals: ReadonlyMap<RecordEntryRef, number>,
  most: number,
): Statement[] {
  const said = new Map(carried.map(statement => [statement.ordinal, statement] as const))
  for (const { ref, index, role, text } of entries) {
    if (role !== 'user' || isSkipUserText(text.trim())) continue
    const ordinal = ordinals.get(ref) ?? index
    said.set(ordinal, { ...said.get(ordinal), ordinal, text, ref })
  }
  const latest = [...said.values()].sort((left, right) => left.ordinal - right.ordinal).slice(-most)
  const last = latest.at(-1)
  // The one handed on goes first: a compaction may since have folded it and left an older reply before the statement.
  const answers = last && (last.answers ?? replyBefore(last, entries, ordinals))
  return last && answers ? [...latest.slice(0, -1), { ...last, answers }] : latest
}

export function buildStatements(
  statements: readonly Statement[],
  budgetTokens: number,
  quoted: Answered,
): Readonly<{ text: string; whole: boolean }> {
  const last = statements.at(-1)
  const room = budgetTokens - estimateTokens(STATEMENTS_HEADER)
  if (last === undefined || room <= 0) return { text: '', whole: last === undefined }
  const written = statements.map(statementOf)
  const kept = newest(written, room)
  if (kept.length === 0) {
    const form = (text: string) => statementOf({ ...last, text })
    return { text: `${STATEMENTS_HEADER}\n${form(cutTo(last.text, room, form))}`, whole: false }
  }
  const left = room - kept.reduce((sum, text) => sum + estimateTokens(text), 0)
  const answered = answeredWithin(last.answers, left, quoted)
  return {
    text: [STATEMENTS_HEADER, ...kept.slice(0, -1), ...answered.lines, ...kept.slice(-1)].join(
      '\n',
    ),
    whole: kept.length === written.length && answered.whole,
  }
}

type Answered = Pick<StateFoldedWzConfiguration, 'answeredLeastTokens' | 'answeredMostTokens'>

function answeredWithin(answers: Said | undefined, left: number, quoted: Answered) {
  if (answers === undefined) return { lines: [], whole: true }
  const form = (text: string) => answeredOf({ ...answers, text })
  const most = form(cutTo(answers.text, quoted.answeredMostTokens, form, HEAD.reply))
  if (estimateTokens(most) <= left) return { lines: [most], whole: true }
  if (left < quoted.answeredLeastTokens) return { lines: [], whole: false }
  return { lines: [form(cutTo(answers.text, left, form, HEAD.reply))], whole: false }
}

export function statementsIn(text: string): Statement[] {
  const lines = text.split('\n')
  const from = lines.indexOf(STATEMENTS_HEADER)
  const found: { by: string; ordinal: number; lines: string[] }[] = []
  for (const line of from < 0 ? [] : lines.slice(from + 1)) {
    const [, by, ordinal] = SAID_RE.exec(line) ?? []
    if (by !== undefined) found.push({ by, ordinal: Number(ordinal), lines: [] })
    else if (line.startsWith('> > ')) found.at(-1)?.lines.push(line.slice(4))
    else break
  }
  return found.flatMap(({ by, ordinal, lines: said }, at) => {
    if (by !== 'user') return []
    const before = found[at - 1]
    const answers = before?.by === 'you said' && {
      answers: { ordinal: before.ordinal, text: before.lines.join('\n') },
    }
    return [{ ordinal, text: said.join('\n'), ...answers }]
  })
}

const MEDIA: ReadonlySet<string> = new Set(['image', 'file'])
type Shown = Pick<
  StateFoldedWzConfiguration,
  'shownToolTokens' | 'shownCallTokens' | 'shownUserTokens' | 'shownSaidTokens'
>

function tokensShownOf({ role }: Message, shown: Shown): number {
  if (role === 'tool') return shown.shownToolTokens
  return role === 'user' ? shown.shownUserTokens : shown.shownSaidTokens
}

type Telling = Readonly<{
  names: ReadonlyMap<string, string>
  budgetTokens: number
  shown: Shown
}>

function told(message: Message, { names, budgetTokens, shown }: Telling): string {
  const callId = resultCallIdOfMessage(message)
  const from = callId === null ? message.role : `result of ${names.get(callId) ?? 'a call'}`
  const text = cutTo(textOfMessage(message), tokensShownOf(message, shown))
  const media = message.blocks.filter(block => MEDIA.has(block.kind)).map(({ kind }) => `[${kind}]`)
  const calls = callsOfMessage(message)
  const fair = Math.floor(budgetTokens / 4 / Math.max(1, calls.length))
  const each = Math.min(shown.shownCallTokens, fair)
  return [
    `[${from}]`,
    ...(text === '' ? [] : [text]),
    ...media,
    ...calls.map(call => `[call ${call.name}] ${cutTo(call.arguments, each)}`),
  ].join('\n')
}

export function quoteLatest(
  messages: readonly Message[],
  budgetTokens: number,
  shown: Shown,
): string {
  const last = messages.at(-1)
  const room = budgetTokens - estimateTokens(LATEST_HEADER)
  if (last === undefined || room <= 0) return ''
  const names = new Map(
    messages.flatMap(message => callsOfMessage(message).map(call => [call.callId, call.name])),
  )
  const telling = { names, budgetTokens: room, shown }
  const kept = newest(
    messages.map(message => quoted(told(message, telling))),
    room,
  )
  if (kept.length === 0) kept.push(quoted(cutTo(told(last, telling), room, quoted)))
  return [LATEST_HEADER, ...kept].join('\n')
}
