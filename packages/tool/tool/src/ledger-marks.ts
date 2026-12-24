import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  decodeToolOperationId,
  type ClockSegment,
  type Reply,
  type ToolFailure,
  type ToolTiming,
} from '@omne-harness/tool-contract'
import type { ProgramPosition, ToolClock, ToolInstant } from '@omne-harness/tool-contract/provider'
import { invalid } from './boundary.ts'
import { sameFactValue } from './evidence.ts'
import { put, reply, type Decision, type Mint, type Snapshot } from './ledger-decider.ts'
import { nextState } from './ledger-start.ts'
import type { StateBody } from './ledger-state.ts'
import type { CallRecord, LedgerDomain, LedgerWrite } from './ledger-store.ts'
import { instantOf, segmentCloser, TIMERS_OFF, timerSchedules } from './ledger-timers.ts'
import type { Decide } from './ledger-transactions.ts'

// TL-87: a position that waits on a person carries a mark. While any position of a call is marked, the call does not
// move to the background and its foreground time does not run.

type Answer<T> = Decision<T>
const commit = <T>(writes: readonly LedgerWrite[], value: T): Answer<T> => ({
  kind: 'commit',
  writes,
  value,
})
const kept = (position: ProgramPosition): Answer<ProgramPosition> => reply(succeed(position))

export function positionAt(
  snapshot: Snapshot,
  ordinal: number,
): Outcome<ProgramPosition, ToolFailure> {
  if (snapshot.call === null) return invalid('call', 'unknown-call')
  const position = snapshot.positions.get(ordinal)
  return position === undefined ? invalid('position', 'unknown-position') : succeed(position)
}

const IN_BACKGROUND = { kind: 'in-background' } as const

type Open = Extract<ProgramPosition, { state: 'registered' | 'handed' }>
export const isOpen = (position: ProgramPosition): position is Open =>
  position.state === 'registered' || position.state === 'handed'
const marksOf = (snapshot: Pick<Snapshot, 'positions'>): readonly Open[] =>
  [...snapshot.positions.values()].filter(isOpen).filter(position => position.asking === true)
export const unmark = (position: Open): Open => {
  const { asking: _, ...rest } = position
  return rest
}

export const askingBelow = (snapshot: Pick<Snapshot, 'positions'>): boolean =>
  marksOf(snapshot).length > 0

export type AskingClose = Readonly<{ from: ToolTiming; closed: ToolTiming }>
export type AskingResume = Readonly<{ segment: ClockSegment; now: ToolInstant | null }>

const inFront = (call: CallRecord | null): call is CallRecord =>
  call !== null && call.state.phase === 'running' && call.state.relation === 'foreground'

function timed(call: CallRecord, timing: ToolTiming, mint: Mint): LedgerWrite {
  const { source: _source, ...body } = call.state
  const state = nextState(call, { ...body, timing } as StateBody, mint.revision)
  return put({ kind: 'call', call: { ...call, state } })
}

export function decideAsking(
  snapshot: Snapshot,
  ordinal: number,
  mint: Mint,
  close?: AskingClose,
): Answer<ProgramPosition | typeof IN_BACKGROUND> {
  const found = positionAt(snapshot, ordinal)
  if ('failure' in found) return reply(found)
  const position = found.ok
  if (position.state !== 'registered' && position.state !== 'handed') return kept(position)
  if (snapshot.program?.phase === 'closing') return reply(invalid('position', 'table-closed'))
  const { call } = snapshot
  if (call?.state.relation !== 'foreground') return reply(succeed(IN_BACKGROUND))
  if (position.asking === true) return kept(position)
  const marked: ProgramPosition = { ...position, asking: true }
  const mark = put({ kind: 'position', position: marked })
  return commit([mark, ...clockStopped(snapshot, mint, close)], marked)
}

/** The first position that starts to ask a person stops the clock of a call running in the foreground. */
function clockStopped(snapshot: Snapshot, mint: Mint, close?: AskingClose): readonly LedgerWrite[] {
  const { call } = snapshot
  if (askingBelow(snapshot) || !inFront(call) || call.state.timing.kind !== 'running') return []
  const { timing } = call.state
  const stopped: ToolTiming =
    close !== undefined && sameFactValue(close.from, timing)
      ? close.closed
      : {
          kind: 'unknown',
          accumulatedMs: timing.accumulatedMs,
          segment: timing.segment,
          diagnostic: 'asking-elapsed-unavailable',
        }
  return [timed(call, stopped, mint), ...TIMERS_OFF]
}

export function lastMarkAt(snapshot: Snapshot, ordinal: number): boolean {
  const marks = marksOf(snapshot)
  const { call } = snapshot
  return (
    marks.length === 1 &&
    marks[0]?.ordinal === ordinal &&
    inFront(call) &&
    call.state.timing.kind === 'paused'
  )
}

export function decideAnswered(
  snapshot: Snapshot,
  ordinal: number,
  mint: Mint,
  resume?: AskingResume,
): Answer<ProgramPosition> {
  const found = positionAt(snapshot, ordinal)
  if ('failure' in found) return reply(found)
  const position = found.ok
  const marked = isOpen(position) && position.asking === true
  const answered = marked ? unmark(position) : position
  const writes: LedgerWrite[] = marked ? [put({ kind: 'position', position: answered })] : []
  const { call } = snapshot
  const others = marksOf(snapshot).some(one => one.ordinal !== ordinal)
  if (!others && resume !== undefined && inFront(call) && call.state.timing.kind === 'paused') {
    const timing: ToolTiming = {
      kind: 'running',
      accumulatedMs: call.state.timing.accumulatedMs,
      segment: resume.segment,
    }
    writes.push(timed(call, timing, mint), ...timerSchedules(call.request, timing, resume.now))
  }
  return writes.length === 0 ? kept(answered) : commit(writes, answered)
}

export const unmarkAll = (snapshot: Snapshot): readonly LedgerWrite[] =>
  marksOf(snapshot).map(position => put({ kind: 'position', position: unmark(position) }))

type Transact = <T>(domain: LedgerDomain, decide: Decide<T>) => Reply<T>

export function createMarkTimes(
  clock: Pick<ToolClock, 'now' | 'begin' | 'elapsed'>,
  transact: Transact,
) {
  const closeSegment = segmentCloser(clock)
  const resumeOf = async (call: CallRecord | null): Promise<AskingResume | undefined> => {
    if (!inFront(call) || call.state.timing.kind !== 'paused' || call.execution === null)
      return undefined
    const operation = decodeToolOperationId(`${call.admission}/asked-${call.state.revision}`)
    if ('failure' in operation) return undefined
    const { execution } = call
    const begun = await clock.begin({ operation: operation.ok, execution }).catch(() => undefined)
    return begun === undefined || 'failure' in begun
      ? undefined
      : { segment: begun.ok, now: instantOf(clock) }
  }
  const answered = async (domain: LedgerDomain, ordinal: number): Reply<ProgramPosition> => {
    const call = await transact(domain, snapshot => reply(succeed(snapshot.call)))
    if ('failure' in call) return call
    const resume = await resumeOf(call.ok)
    return transact(domain, (snapshot, mint) => decideAnswered(snapshot, ordinal, mint, resume))
  }
  const left = async <T>(
    domain: LedgerDomain,
    ordinal: number,
    decide: (snapshot: Snapshot) => Answer<T>,
  ): Reply<T> => {
    let owed = false
    const gone = await transact(domain, snapshot => {
      owed = lastMarkAt(snapshot, ordinal)
      return decide(snapshot)
    })
    if ('ok' in gone && owed) await answered(domain, ordinal)
    return gone
  }
  const asking = async (domain: LedgerDomain, ordinal: number) => {
    const timing = await transact(domain, snapshot =>
      reply(succeed(snapshot.call?.state.timing ?? null)),
    )
    if ('failure' in timing) return timing
    const from = timing.ok
    const close = from?.kind === 'running' ? { from, closed: await closeSegment(from) } : undefined
    return transact(domain, (snapshot, mint) => decideAsking(snapshot, ordinal, mint, close))
  }
  return { asking, answered, left }
}
