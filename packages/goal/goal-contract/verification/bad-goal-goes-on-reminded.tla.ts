import type { GoalBody } from '../src/body.ts'
import { NO_READINGS } from '../src/gap.ts'
import { NO_EXAMINATION } from '../src/awaited.ts'
import type { GoalLimits } from '../src/limits.ts'
import { attested } from '../src/attested.ts'
import { brokeUnseen, interrupted } from '../src/going-on.ts'
import { observe, settleArrived } from '../src/observe.ts'
import type { GoalRecord } from '../src/record.ts'
import { NO_PROGRESS } from '../src/progress.ts'
import type { SetGoalState } from '../src/state.ts'
import { transition } from '../src/transition.ts'

/** A goal somebody attends, over the rounds that carry it, on the decisions of the source: rounds that end, fail or are stopped, one Session ends itself and no check sees, the news of an end that is lost with its process, a reminder Session took while the goal still owes it, a judge that keeps silent, a person who speaks, pauses and confirms, and the reminders that begin the next round. Something is always to move a goal in progress. */
const LIMITS: GoalLimits = { stall: 2, againAfterMs: [1], askAgain: 0 }
const NOW = '2026-12-01T00:00:00.000Z'
const LATER = '2026-12-02T00:00:00.000Z'
const ROUNDS = 1
const BODY = {
  purpose: 'p',
  criteria: [
    { id: 'A1', statement: 'written', evidence: { kind: 'file', path: 'f' } },
    { id: 'A2', statement: 'seen', evidence: { kind: 'person' } },
  ],
  metrics: [],
  rules: [],
  exits: [
    {
      id: 'X1',
      statement: 'budget',
      kind: 'budget',
      limits: [{ amount: ROUNDS, unit: 'rounds' }],
      by: [],
      deliver: 'd',
      counts: 'failure',
    },
  ],
  references: [],
  method: null,
} as unknown as GoalBody

type Round = 'none' | 'going' | 'failed' | 'completed' | 'cancelled'
/** What of a goal can change here. */
type Kept = Pick<
  GoalRecord,
  'state' | 'readings' | 'wake' | 'observed' | 'examination' | 'brokeOff'
>
const SAME = {
  session: 'work',
  version: 1,
  body: BODY,
  history: [],
  progress: NO_PROGRESS,
  since: '0',
  closure: null,
  proposals: [],
} as unknown as Omit<GoalRecord, keyof Kept>
const whole = (kept: Kept): GoalRecord => ({ ...SAME, ...kept })
/** Whatever a reminder is for, it begins a round: only one that waits for its moment is another matter. */
const START = { kind: 'start', request: 'r' } as const
let goal: Kept | null = null
/** The last round of the session, and how it stands. */
let round: Round = 'none'
/** Session took the reminder the goal still owes: sent again, it begins no other round. */
let taken = false
/** How the last round ended could not be settled yet: the next pass looks again. */
let owed = false
let faults: string[] = []
const fault = (what: string) => {
  if (!faults.includes(what)) faults = [...faults, what]
}
const LAST = 'last'
const WRITTEN = 'last'
type Read = { value: string; key: { revision: number; written: string } }
const theirRead = () => goal?.examination.attested['A2' as never] as Read | undefined

/** The round is over. How it ended matters while the goal is in progress: one that is paused goes on by the person's word alone. */
function ended(how: Round) {
  round = goal?.state.status === 'active' ? how : 'none'
}
/** Why a goal is paused matters only when its budget is used up, and how often it broke off counts from none once it goes on. */
const pausedAs = ({
  interrupted: _count,
  ...state
}: Extract<SetGoalState, { status: 'paused' }>) =>
  state.pause.by === 'verdict' && state.pause.row === 3
    ? state
    : { ...state, pause: { by: 'person' as const } }
/** What nothing here reads is the same everywhere. A reminder the source left as it was is the one Session may have taken. */
function put({ state, readings, examination, observed, wake, brokeOff }: Kept) {
  if (wake !== goal?.wake) taken = false
  if (state.status === 'settled') {
    // Nothing moves a goal that is over: how it got there is told by its outcome and what the person read.
    round = 'none'
    owed = false
    goal = { state, readings: NO_READINGS, wake: null, observed: null, examination }
    return
  }
  // Coming no closer is the matter of the verdict table.
  const active = state.status === 'active'
  const still = state.status === 'paused' ? pausedAs(state) : state
  goal = {
    state: { ...still, stalled: 0, gap: null },
    readings,
    examination,
    wake: wake === null || wake.kind === 'again' ? wake && { ...wake, request: 'r' } : START,
    observed: active && observed?.answer === 'tell' ? { call: 'c', answer: 'tell' } : null,
    // Which round it was matters while that is the last one and failed.
    ...(active && round === 'failed' && brokeOff !== undefined ? { brokeOff } : {}),
  }
  if (round !== 'going') ended(round)
}
/** A reminder that waits for its moment is dropped once another round came; here it is at once, so nothing leans on it. */
function begins() {
  round = 'going'
  owed = false
  if (goal === null) return
  const { brokeOff: _before, ...rest } = goal
  goal = goal.wake?.kind === 'again' ? { ...rest, wake: null } : rest
}
/** Nothing here moves a goal that is over. */
const over = () => goal?.state.status === 'settled'
/** Session begins a round on a reminder it takes, unless one is going. The goal owes it until it hears of that: the answer may be lost, and the process may end first. */
function told() {
  if (goal === null || goal.wake === null || goal.wake.kind === 'again') return
  if (round !== 'going') begins()
  taken = true
}
/** The goal hears that Session took the reminder, the first time or when it is sent again. */
export const doClears = () => {
  if (goal !== null && taken) put({ ...goal, wake: null })
}

export const doSet = () => {
  if (goal !== null) return
  const step = transition(
    { status: 'none', generation: 0 },
    { kind: 'set', attendance: 'attended' },
  )
  if (step.kind !== 'changed') return
  put({
    state: step.next,
    readings: NO_READINGS,
    wake: START,
    observed: null,
    examination: NO_EXAMINATION,
  })
  told()
}

/** The agent writes a file: what the person read before is out of date. */
export const doWrites = () => {
  const read = theirRead()
  if (goal?.state.status !== 'active' || round !== 'going' || read === undefined) return
  const old = { ...read, value: 'holds', key: { ...read.key, written: 'earlier' } }
  goal = { ...goal, examination: { ...goal.examination, attested: { A2: old } as never } }
}

export const doFinishes = (found: 'holds' | 'fails' | 'silent') => {
  if (goal === null || over() || round !== 'going') return
  if (goal.state.status !== 'active') return ended('completed')
  const { generation, revision, rounds } = goal.state
  const at = { generation, revision, rounds, written: WRITTEN }
  const findings = {
    judge: found === 'silent' ? ('unavailable' as const) : ('answered' as const),
    criteria: found === 'silent' ? {} : { A1: found },
    metrics: {},
    rules: {},
    exits: [],
    unattainable: false,
  }
  const how = { call: 'c', execution: LAST, now: NOW, limits: LIMITS }
  const step = observe(whole(goal), { ...how, at, written: WRITTEN, decided: {}, findings })
  if (step.kind !== 'next') return fault('a check of the goal as it stands was not taken')
  put(step.record)
  if (step.answer === 'continue') return told()
  ended('completed')
}

export const doFails = () => {
  if (goal === null || over() || round !== 'going') return
  round = 'failed'
  const next = interrupted(whole(goal), { call: 'c', execution: LAST, now: NOW, limits: LIMITS })
  if (next !== null) put(next)
}

/** Somebody looks at how the last round ended. That it is looked at twice, or after its check, counts for nothing. */
function looks() {
  owed = false
  if (goal === null || round !== 'failed') return
  const next = brokeUnseen(whole(goal), { execution: LAST, now: NOW, limits: LIMITS })
  // Wrong: a reminder still owed is taken for one that is yet to begin a round.
  if (next === 'later') owed = false
  else if (next !== null) put(next)
}
export const doLooksAgain = () => {
  if (owed) looks()
}
/** A process looks at every goal in progress as it starts. */
const starts = () => looks()
/** What a process was to look at again ends with it. */
function restarts() {
  owed = false
  starts()
}
export const doRestarts = () => {
  if (owed) restarts()
}
/** Session ends the round itself: its unit is paused, or the Agent does not take it. No check is made. The news of it is heard, or lost with the process, and the next one starts. */
export const doSessionEnds = (news: 'heard' | 'lost') => {
  if (goal === null || over() || round !== 'going') return
  ended('failed')
  if (news === 'heard') looks()
  else restarts()
}
/** The same news again, or that of a round its check saw fail. */
export const doHears = () => {
  const before = goal
  if (goal?.brokeOff === undefined) return
  looks()
  if (goal !== before) fault('one failure counted twice')
}

/** A failure that never reached the check, or that only a person can mend, is found when the reminder is due. */
export const doDue = (mends: boolean) => {
  if (goal === null || goal.wake?.after === undefined || round === 'going') return
  const { why, execution: broke } = goal.wake.after
  if (goal.wake.notBefore! > LATER) return
  const ended = why === 'round-failed' ? 'failed' : 'completed'
  if (round !== ended) return put({ ...goal, wake: null })
  if (mends) {
    const how = { call: 'c', execution: broke, now: LATER, limits: LIMITS, broke: 'cannot-fit' }
    const next = interrupted(whole(goal), how as never)
    if (next === null) return fault('a goal in progress could not be stopped')
    return put(next)
  }
  begins()
  put({ ...goal, wake: null })
}

export const doPersonSpeaks = () => {
  if (goal !== null && !over() && round !== 'going') begins()
}
export const doPersonStops = () => {
  if (goal !== null && !over() && round === 'going') ended('cancelled')
}
export const doPersonSays = (kind: 'pause' | 'resume') => {
  if (goal === null || over()) return
  const step = transition(goal.state, kind === 'resume' ? { kind, spent: false } : { kind })
  if (step.kind !== 'changed') return
  const wake = step.effects.includes('wake') ? START : null
  put({ ...goal, state: step.next, wake })
  told()
}
export const doPersonReads = (holds: boolean) => {
  if (goal === null || over()) return
  if (theirRead()?.key.written === WRITTEN) return
  const running = round === 'going'
  const said = { criterion: 'A2', holds, note: null, written: WRITTEN, running, limits: LIMITS }
  const step = attested(whole(goal), said as never)
  if (step === null) return
  put(step.record)
  told()
}
/** What came in while a round was going is ruled on once it is over. */
export const doSettles = () => {
  if (goal === null) return
  const running = round === 'going'
  const step = settleArrived(whole(goal), { written: WRITTEN, running, limits: LIMITS })
  if (step === null) return
  put(step.record)
  told()
}

const theirs = ({ readings, observed }: Kept) => {
  const value = readings.criteria['A2' as never] as { value: string } | undefined
  const unread = value === undefined || value.value === 'no-evidence' || value.value === 'stale'
  return round === 'completed' && observed?.answer === 'tell' && unread
}
/** A goal in progress has somebody to move it: a round, a reminder, a look or a verdict owed, or the person, who stopped the work or is asked to read what is theirs. */
export const invSomethingMovesIt = () => {
  if (goal === null || goal.state.status !== 'active') return true
  if (round === 'going' || goal.wake !== null || goal.examination.arrived || owed) return true
  return round === 'cancelled' || theirs(goal)
}
export const invNothingWentWrong = () => faults.length === 0
export const invItStopsBreakingOff = () => {
  const state = goal?.state as Partial<Extract<SetGoalState, { status: 'active' }>> | undefined
  return (state?.interrupted ?? 0) <= LIMITS.againAfterMs.length
}
export const invAchievedStandsOnTheirWord = () => {
  if (goal === null || goal.state.status !== 'settled') return true
  if (goal.state.outcome.kind !== 'achieved') return true
  const read = theirRead()
  return read?.value === 'holds' && read.key.written === WRITTEN
}
