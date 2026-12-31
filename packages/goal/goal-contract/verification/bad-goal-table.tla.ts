import type { Attendance, GoalState } from '../src/state.ts'
import { transition, type Effect, type GoalEvent } from '../src/transition.ts'
import type { Verdict } from '../src/verdict.ts'

/** The table of the source, walked: every event in every state it can come to, with observations and cards that may be old by the time they arrive. */
let state: GoalState = { status: 'none', generation: 0 }
let position = 0
type Seen = { generation: number; revision: number; rounds: number; written: string }
let seen: Seen | null = null
let faults: string[] = []
let endedUnasked = false

const REVISIONS = 3
const ROUNDS = 2
const fault = (what: string) => {
  if (!faults.includes(what)) faults = [...faults, what]
}
const live = (at: GoalState) => at.status === 'active' || at.status === 'paused'

function apply(event: GoalEvent, by: 'person' | 'creator' | 'work'): readonly Effect[] {
  const before = state
  const step = transition(before, event)
  if (step.kind === 'refused') return []
  // How often it broke off is the matter of goal-goes-on.
  if (step.kind === 'changed') state = { ...step.next, interrupted: undefined } as GoalState
  const after = state
  if (by === 'work' && after.status === 'settled' && before.status === 'active')
    if (after.attendance === 'attended' && after.outcome.kind === 'exit')
      if (after.outcome.exit === 'X2') endedUnasked = true
  if (before.status !== 'none' && after.status !== 'none') {
    const newGoal = after.generation !== before.generation
    if (newGoal && live(before)) fault('a second goal beside a live one')
    if (!newGoal && before.status === 'settled' && step.kind === 'changed') fault('settled twice')
    if (!newGoal && after.revision < before.revision) fault('a revision went back')
    if (!newGoal && after.rounds < before.rounds) fault('a round went back')
    if (!newGoal && after.attendance !== before.attendance) fault('the goal changed its owner')
  }
  if (after.status === 'paused' && after.attendance === 'unattended')
    fault('paused with nobody there')
  if (by === 'person' && step.kind === 'changed' && event.kind !== 'set' && event.kind !== 'cancel')
    if (live(before) && 'attendance' in before && before.attendance === 'unattended')
      fault('a person moved a goal that is not theirs')
  // A goal that is in progress again, or for the first time, has to be told to the session.
  const started =
    after.status === 'active' &&
    (before.status !== 'active' || after.generation !== before.generation)
  if (started !== step.effects.includes('wake')) fault('a start and a wake-up do not go together')
  if (step.effects.includes('pass') && step.effects.includes('veto')) fault('let go and held')
  return step.effects
}

export const doSet = (attendance: Attendance) => {
  if (state.generation < 2) apply({ kind: 'set', attendance }, 'person')
}
/** `spent`: whether the budget, as this event finds or leaves it, has none left of what ran out. */
export const doRevise = (goesOn: boolean, spent: boolean) => {
  if ('revision' in state && state.revision < REVISIONS)
    apply({ kind: 'revise', goesOn, spent }, 'person')
}
export const doPersonResumes = (spent: boolean) => {
  const before = state
  const by = before.status === 'paused' ? before.pause : null
  const held = by?.by === 'verdict' && by.row === 3 && spent
  apply({ kind: 'resume', spent }, 'person')
  if (before.status === 'paused' && (state.status === 'active') === held)
    fault('a goal went on without a budget, or was held with one')
}
export const doPersonSays = (kind: 'pause' | 'cancel') => void apply({ kind }, 'person')
export const doAbort = () => void apply({ kind: 'abort' }, 'creator')
export const doSettleByExit = (exit: 'X1' | 'X2') =>
  void apply({ kind: 'settle-by-exit', exit, counts: 'failure' }, 'person')

export const doWritesAFile = () => {
  if (position < 1) position += 1
}
/** The check of a run begins: it reads where the goal stands, and rules on it later. */
export const doLooks = () => {
  if (state.status !== 'active') return
  const { generation, revision, rounds } = state
  seen = { generation, revision, rounds, written: `s1:${String(position)}` }
}
const VERDICTS: Readonly<Record<string, Verdict>> = {
  achieved: { row: 1 },
  waits: { row: 2, hand: ['A1'], asks: ['A2'] },
  spent: { row: 4, exit: 'X2', counts: 'failure', spent: 'rounds' },
  exit: { row: 5, exit: 'X1', counts: 'failure' },
  hopeless: { row: 7 },
  stalled: { row: 8, stalled: 9, gap: { open: 1, remaining: {} } },
  mute: { row: 9, again: false },
  silent: { row: 9, again: true },
  goOn: { row: 10, stalled: 1, gap: { open: 1, remaining: {} } },
}
type Ruling =
  | 'achieved'
  | 'waits'
  | 'spent'
  | 'exit'
  | 'hopeless'
  | 'stalled'
  | 'mute'
  | 'silent'
  | 'goOn'
/** A round broke off: the goal goes on later, or stops. */
export const doBreaksOff = (again: boolean) => {
  const before = state
  const effects = apply(
    again ? { kind: 'interrupt', again } : { kind: 'interrupt', again, broke: 'kept-breaking' },
    'work',
  )
  const goesOn = before.status === 'active' && again
  if (effects.includes('again') !== goesOn) fault('a goal that broke off was left alone')
  if (!live(before) && state !== before) fault('nothing broke off here')
}
export const doRules = (ruling: Ruling) => {
  if (seen === null || (ruling === 'goOn' && seen.rounds === ROUNDS)) return
  const at = seen
  const now = `s1:${String(position)}`
  const before = state
  // The fault: what was seen is not held against where the goal stands now.
  const taken =
    before.status === 'active'
      ? {
          ...at,
          generation: before.generation,
          revision: before.revision,
          rounds: before.rounds,
          written: now,
        }
      : at
  const effects = apply(
    { kind: 'observe', at: taken, written: now, verdict: VERDICTS[ruling]! },
    'work',
  )
  const current =
    before.status === 'active' &&
    before.generation === at.generation &&
    before.revision === at.revision &&
    before.rounds === at.rounds &&
    at.written === now
  if (
    before.status === 'active' &&
    !current &&
    (state !== before || !effects.includes('reobserve'))
  )
    fault('an old observation counted')
  if (
    before.status === 'active' &&
    current &&
    !effects.some(each => each === 'pass' || each === 'veto')
  )
    fault('a run was neither let go nor held')
  seen = null
}
/** What came of a batch out of date, or while a round of the goal is going, is not ruled on. */
export const doEvidenceAside = (current: boolean) => evidence(current, true, 'achieved')
export const doOldEvidence = () => evidence(false, false, 'achieved')
export const doEvidence = (ruling: Ruling) => evidence(true, false, ruling)
function evidence(current: boolean, running: boolean, ruling: Ruling) {
  if (ruling === 'goOn' && 'rounds' in state && state.rounds >= ROUNDS) return
  const before = state
  const effects = apply({ kind: 'evidence', current, running, verdict: VERDICTS[ruling]! }, 'work')
  // A round that goes on rules on what came in as it ends; beside a goal that stopped, none does.
  const isAside = !current || (running && before.status === 'active')
  if (isAside && state !== before) fault('evidence moved a goal it may not')
  if (effects.includes('pass') || effects.includes('veto')) fault('evidence answered a run')
}

/** A person who is there is asked before the budget ends their goal: only their own word settles it by that exit. */
export const invTheBudgetAsksWhoIsThere = () => !endedUnasked
/** Where a goal stopped, its person can always give it up, and settle it by the exit that stopped it. */
export const invAStoppedGoalIsNeverStuck = () =>
  state.status !== 'paused' ||
  (transition(state, { kind: 'cancel' }).kind === 'changed' &&
    transition(state, { kind: 'resume', spent: false }).kind === 'changed' &&
    (state.pause.by === 'person' ||
      state.pause.exit === null ||
      transition(state, { kind: 'settle-by-exit', exit: state.pause.exit, counts: 'failure' })
        .kind === 'changed'))

export const invNothingWentWrong = () => faults.length === 0
export const invAnOutcomeOnlyWhenSettled = () => (state.status === 'settled') === 'outcome' in state
export const invRoundsStayInTheBudget = () => !('rounds' in state) || state.rounds <= ROUNDS + 1
