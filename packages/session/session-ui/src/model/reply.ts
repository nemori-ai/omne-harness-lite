import type { ClientOf } from '@omne-harness/sdk/core'
import type { RunOutcome, SessionProtocol } from '@omne-harness/session-protocol'
import type { SayReply } from '@omne-harness/shell-contract'
import { terminalOf, type Content, type HistoryEntry, type LiveBlock } from './content.ts'
import { compareDecimal, isRecord, listOf, textOf, type Plain } from './plain.ts'
import { underWay, type Open, type State } from './session-machine.ts'

/** Where one input went, as the server answered the one read of it. */
export type FateAnswer = Awaited<ReturnType<ClientOf<SessionProtocol>['read-input-fate']>>

/** Which run a message is followed in: not known yet, a named one, or the first to start after it. */
export type Taker =
  | Readonly<{ kind: 'unclear' }>
  | Readonly<{ kind: 'run'; run: string }>
  | Readonly<{ kind: 'next' }>

/**
 * What a message has been answered with so far; or what only the server can say. `took`: the work going when it was
 * written has ended, and whether a run of it took the message. `goes-on`: the last run handed off and none follows yet.
 */
export type Reading =
  | Readonly<{ kind: 'reply'; reply: SayReply }>
  | Readonly<{ kind: 'took'; session: string; runs: readonly string[]; reply: SayReply }>
  | Readonly<{
      kind: 'goes-on'
      session: string
      runs: readonly string[]
      revision: string
      reply: SayReply
    }>

export const UNCLEAR: Taker = { kind: 'unclear' }
const NEXT: Taker = { kind: 'next' }
const WAITING: Reading = { kind: 'reply', reply: { text: '', state: 'coming' } }
const UNNAMED: Reading = { kind: 'reply', reply: { text: '', state: 'unknown' } }

type Followed = Readonly<{ run: string; from: number; unclear: boolean }>

const messageOf = (entry: HistoryEntry): Plain | undefined =>
  isRecord(entry.payload) ? entry.payload['message'] : undefined

const idOf = (entry: HistoryEntry): string | undefined => {
  const message = messageOf(entry)
  return isRecord(message) ? textOf(message['id']) : undefined
}

const runOf = (entry: HistoryEntry): string | null =>
  isRecord(entry.payload) ? (textOf(entry.payload['run']) ?? null) : null

const wordsOf = (block: Plain): string =>
  isRecord(block) && block['kind'] === 'text' ? (textOf(block['text']) ?? '') : ''

function said(entry: HistoryEntry): string {
  const message = messageOf(entry)
  return listOf(isRecord(message) ? message['blocks'] : undefined)
    .map(wordsOf)
    .join('')
}

const liveWords = (block: LiveBlock): string =>
  block.kind === 'sealed' ? wordsOf(block.block) : block.content === 'text' ? block.value : ''

function text(entries: readonly HistoryEntry[], live: Content['live']): string {
  const replies = entries.filter(entry => entry.kind === 'message.assistant').map(said)
  if (live !== null) replies.push(live.blocks.map(liveWords).join(''))
  return replies.filter(reply => reply !== '').join('\n\n')
}

function goingAt(entries: readonly HistoryEntry[], at: number): string | null {
  let going: string | null = null
  for (const entry of entries.slice(0, at))
    if (entry.kind === 'run.started') going = runOf(entry)
    else if (going !== null && terminalOf(entry)?.run === going) going = null
  return going
}

/** The first run to start after the message: null before it starts, undefined when its start names no run. */
function firstAfter(entries: readonly HistoryEntry[], at: number): Followed | null | undefined {
  const from = entries.findIndex((entry, index) => index > at && entry.kind === 'run.started')
  if (from === -1) return null
  const run = runOf(entries[from]!)
  return run === null ? undefined : { run, from, unclear: false }
}

function followed(
  entries: readonly HistoryEntry[],
  at: number,
  taker: Taker,
): Followed | null | undefined {
  if (taker.kind === 'run') {
    const from = entries.findIndex(
      entry => entry.kind === 'run.started' && runOf(entry) === taker.run,
    )
    return from === -1 ? null : { run: taker.run, from, unclear: false }
  }
  const going = taker.kind === 'unclear' ? goingAt(entries, at) : null
  return going === null ? firstAfter(entries, at) : { run: going, from: at, unclear: true }
}

const caughtUp = (open: Open): boolean =>
  open.revision !== null &&
  open.content.readThrough !== null &&
  compareDecimal(open.content.readThrough, open.revision) >= 0

/** The work a message is followed in: a run that handed off, and the runs that went on with it. */
type Work = Readonly<{
  runs: readonly string[]
  said: readonly HistoryEntry[]
  at: 'going' | 'handed-off' | 'ended' | 'unreadable'
}>

const AFTER: Readonly<Record<RunOutcome, Work['at']>> = {
  completed: 'ended',
  failed: 'ended',
  cancelled: 'ended',
  'handed-off': 'handed-off',
}

function workFrom(entries: readonly HistoryEntry[], first: Followed): Work {
  const runs: string[] = []
  const said: HistoryEntry[] = []
  let next: Followed | null | undefined = first
  while (next) {
    const { run, from }: Followed = next
    runs.push(run)
    const end = entries.findIndex((entry, at) => at > from && terminalOf(entry)?.run === run)
    said.push(...entries.slice(from + 1, end === -1 ? undefined : end))
    if (end === -1) return { runs, said, at: 'going' }
    const outcome = terminalOf(entries[end]!)?.outcome ?? null
    const at = outcome === null ? 'unreadable' : AFTER[outcome]
    if (at !== 'handed-off') return { runs, said, at }
    next = firstAfter(entries, end)
  }
  return { runs, said, at: next === null ? 'handed-off' : 'unreadable' }
}

function sayingStill(open: Open, { runs, said }: Work): SayReply {
  const live = underWay(open.run) && open.run.run === runs.at(-1) ? open.content.live : null
  const state = open.run.kind === 'idle' && caughtUp(open) ? 'unknown' : 'coming'
  return { text: text(said, live), state }
}

function untilEnd(open: Open, run: Followed): Reading {
  const work = workFrom(open.content.entries, run)
  if (work.at === 'going') return { kind: 'reply', reply: sayingStill(open, work) }
  const words = text(work.said, null)
  if (work.at === 'handed-off') {
    const reply: SayReply = { text: words, state: 'coming' }
    const { session, revision } = open
    return open.run.kind === 'idle' && caughtUp(open) && revision !== null
      ? { kind: 'goes-on', session, runs: work.runs, revision, reply }
      : { kind: 'reply', reply }
  }
  const reply: SayReply = { text: words, state: work.at === 'ended' ? 'ended' : 'unknown' }
  return run.unclear
    ? { kind: 'took', session: open.session, runs: work.runs, reply }
    : { kind: 'reply', reply }
}

/** What the agent said after one message of the open session, in the run that takes it; null once that session holds the message no longer. */
export function replyTo(state: State, message: string, taker: Taker): Reading | null {
  if (state.kind !== 'open') return null
  const entries = state.content.entries
  const at = entries.findIndex(entry => entry.kind === 'message.user' && idOf(entry) === message)
  if (at === -1) return state.inputs.some(input => input.messageId === message) ? WAITING : null
  const run = followed(entries, at, taker)
  if (run === undefined) return UNNAMED
  return run === null ? WAITING : untilEnd(state, run)
}

/** Whom the read says took the input, against the runs of the work that ended: one of those ('it'), another, none yet, or not to be told (null). */
export function takerFrom(answer: FateAnswer, ended: readonly string[]): Taker | 'it' | null {
  if (answer.outcome !== 'succeeded') return null
  const fate = answer.body.fate
  if (fate.kind === 'pending')
    return fate.returnedFrom !== null && ended.includes(fate.returnedFrom) ? 'it' : NEXT
  const run = 'run' in fate ? fate.run : null
  if (run === null) return null
  return ended.includes(run) ? 'it' : { kind: 'run', run }
}

/** Whether the read says that nothing goes on with the work of these runs: a stop or an archive put an end to it. A run that did go on is followed in the log. */
export function isOver(answer: FateAnswer, runs: readonly string[]): boolean {
  if (answer.outcome !== 'succeeded') return false
  const { fate } = answer.body
  if (fate.kind === 'pending' || fate.kind === 'taken') return false
  if (fate.kind === 'answered' && fate.terminal === 'active') return false
  const run = 'run' in fate ? fate.run : null
  return run === null || runs.includes(run)
}
