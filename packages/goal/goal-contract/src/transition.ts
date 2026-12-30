import type { ExitId } from './body.ts'
import type {
  Attendance,
  Broke,
  GoalOutcome,
  GoalState,
  GoalStatus,
  Pause,
  SetGoalState,
} from './state.ts'
import type { Verdict } from './verdict.ts'

type Active = Extract<GoalState, { status: 'active' }>
type Paused = Extract<GoalState, { status: 'paused' }>
type Live = Active | Paused

/** What happens to a goal: one event is one column of the table in the specification. */
export type GoalEvent =
  | Readonly<{ kind: 'set'; attendance: Attendance }>
  /** `goesOn`: a paused goal goes on by it. `spent`: the budget still has none left of what stopped it. */
  | Readonly<{ kind: 'revise'; goesOn: boolean; spent: boolean }>
  | Readonly<{ kind: 'resume'; spent: boolean }>
  | Readonly<{ kind: 'pause' | 'cancel' | 'abort' }>
  | Readonly<{ kind: 'settle-by-exit'; exit: ExitId; counts: 'success' | 'failure' }>
  | Readonly<{
      kind: 'observe'
      /** The goal, revision and round the observation began on, and where the last write of a file stood then. */
      at: Readonly<{ generation: number; revision: number; rounds: number; written: string }>
      written: string
      verdict: Verdict
    }>
  | Readonly<{
      kind: 'evidence'
      current: boolean
      running: boolean
      verdict: Verdict
    }>
  | Readonly<{ kind: 'interrupt'; again: true }>
  | Readonly<{ kind: 'interrupt'; again: false; broke: Broke }>
export type GoalEventKind = GoalEvent['kind']

/** What the caller does once the write stood: let the round end or not, and what to send. */
export type Effect =
  | 'wake'
  | 'pass'
  | 'veto'
  | 'continue'
  | 'again'
  | 'reobserve'
  | 'tell-person'
  | 'hand'
  | 'record'
export type Refusal =
  | 'no-live-goal'
  | 'goal-in-progress'
  | 'nobody-attends'
  | 'attended'
  | 'not-its-cause'
  | 'budget-used-up'
export type Transition =
  | Readonly<{ kind: 'changed'; next: SetGoalState; effects: readonly Effect[] }>
  | Readonly<{ kind: 'unchanged'; effects: readonly Effect[] }>
  | Readonly<{ kind: 'refused'; reason: Refusal }>

const SAME: Transition = { kind: 'unchanged', effects: [] }
const PASS: Transition = { kind: 'unchanged', effects: ['pass'] }
const refused = (reason: Refusal): Transition => ({ kind: 'refused', reason })
const NO_LIVE = refused('no-live-goal')
const HAND: Effect = 'hand'
const ASK: Effect = 'tell-person'

const settle = (goal: Live, outcome: GoalOutcome): SetGoalState => ({
  status: 'settled',
  attendance: goal.attendance,
  generation: goal.generation,
  revision: goal.revision,
  rounds: goal.rounds,
  outcome,
})
const resumed = ({ pause: _pause, interrupted: _broke, ...goal }: Paused): Active => ({
  ...goal,
  status: 'active',
  stalled: 0,
})
const revised = <G extends Live>({ seen: _seen, ...goal }: G) => ({
  ...goal,
  revision: goal.revision + 1,
  stalled: 0,
  gap: null,
})
const heldByBudget = ({ pause }: Paused, spent: boolean): boolean =>
  spent && pause.by === 'verdict' && pause.row === 3
/** A person's events have nobody to send them where nobody attends. */
const attended = (goal: Live, then: () => Transition): Transition =>
  goal.attendance === 'attended' ? then() : refused('nobody-attends')

function begin(state: GoalState, event: Extract<GoalEvent, { kind: 'set' }>): Transition {
  const next: Active = {
    status: 'active',
    attendance: event.attendance,
    generation: state.generation + 1,
    revision: 1,
    rounds: 0,
    stalled: 0,
    gap: null,
  }
  return to(next, 'wake')
}

const PAUSE_CAUSE = { 4: 3, 6: 5, 7: 6, 8: 7, 9: 8 } as const
const OUTCOME_OF: Readonly<Record<7 | 8 | 9, GoalOutcome>> = {
  7: { kind: 'unattainable' },
  8: { kind: 'stalled' },
  9: { kind: 'judge-unavailable' },
}

/** A current observation of an active goal, by the row of the verdict table it came to. */
type Changed = Extract<Transition, { kind: 'changed' }>
const to = (next: SetGoalState, ...effects: Effect[]): Changed => ({
  kind: 'changed',
  next,
  effects,
})

const brokenOff = (goal: Active): Active => ({
  ...goal,
  interrupted: (goal.interrupted ?? 0) + 1,
})
const unbroken = ({ interrupted: _broke, ...goal }: Active): Active => goal

function interrupted(goal: Active, event: Extract<GoalEvent, { kind: 'interrupt' }>): Transition {
  if (event.again) return to(brokenOff(goal), 'again')
  const { broke } = event
  if (goal.attendance === 'unattended') return to(settle(goal, { kind: 'aborted', broke }))
  const pause: Pause = { by: 'verdict', row: 9, exit: null, broke }
  return to({ ...goal, status: 'paused', pause }, ASK)
}

function ruled(goal: Active, verdict: Verdict): Changed {
  if (verdict.row === 1) return to(settle(goal, { kind: 'achieved' }), 'pass')
  if (verdict.row === 2) {
    const hands = verdict.hand.length > 0 ? [HAND] : []
    const asks = verdict.asks.length > 0 ? [ASK] : []
    return to(unbroken(goal), 'pass', ...hands, ...asks)
  }
  if (verdict.row === 9 && verdict.again) return to(brokenOff(goal), 'pass', 'again')
  if (verdict.row === 10) {
    const { row: _row, ...read } = verdict
    return to({ ...unbroken(goal), rounds: goal.rounds + 1, ...read }, 'veto', 'continue')
  }
  const outcome: GoalOutcome =
    'exit' in verdict
      ? { kind: 'exit', exit: verdict.exit, counts: verdict.counts }
      : OUTCOME_OF[verdict.row]
  if (verdict.row === 3 || verdict.row === 5 || goal.attendance === 'unattended')
    return to(settle(goal, outcome), 'pass')
  const pause: Pause = {
    by: 'verdict',
    row: PAUSE_CAUSE[verdict.row],
    exit: 'exit' in verdict ? verdict.exit : null,
    ...(verdict.row === 4 ? { spent: verdict.spent } : {}),
    ...(verdict.row === 8 && verdict.idle ? { idle: true } : {}),
  }
  const stalled = verdict.row === 8 ? verdict.stalled : goal.stalled
  return to({ ...goal, stalled, status: 'paused', pause }, 'pass', 'tell-person')
}

function observed(goal: Active, event: Extract<GoalEvent, { kind: 'observe' }>): Transition {
  const { at } = event
  const current =
    at.generation === goal.generation &&
    at.revision === goal.revision &&
    at.rounds === goal.rounds &&
    at.written === event.written
  return current ? ruled(goal, event.verdict) : { kind: 'unchanged', effects: ['reobserve'] }
}

type Arrived = Extract<GoalEvent, { kind: 'evidence' }>
export type Arrival = Exclude<Transition, { kind: 'refused' }>
const DROP: Arrival = { kind: 'unchanged', effects: [] }
const RECORD: Arrival = { kind: 'unchanged', effects: ['record'] }
const OF_A_CANDIDATE: ReadonlySet<Effect> = new Set(['pass', 'veto'])

function evidenced(goal: Active, event: Arrived): Arrival {
  if (!event.current) return DROP
  if (event.running) return RECORD
  const step = ruled(goal, event.verdict)
  return to(step.next, 'record', ...step.effects.filter(effect => !OF_A_CANDIDATE.has(effect)))
}

/** What comes in while a goal is stopped is kept and not ruled on. One stopped by its budget is the exception when nothing is left to do: it needs no more of it. */
function kept(goal: Paused, event: Arrived): Arrival {
  if (!event.current) return DROP
  const byBudget = goal.pause.by === 'verdict' && goal.pause.row === 3
  return byBudget && event.verdict.row === 1
    ? to(settle(goal, { kind: 'achieved' }), 'record')
    : RECORD
}

const abort = (goal: Live): Transition =>
  goal.attendance === 'attended' ? refused('attended') : to(settle(goal, { kind: 'aborted' }))

type Row<K extends GoalEventKind> = Readonly<{
  [S in GoalStatus]: (
    state: Extract<GoalState, { status: S }>,
    event: Extract<GoalEvent, { kind: K }>,
  ) => Transition
}>

const TABLE: { readonly [K in GoalEventKind]: Row<K> } = {
  set: {
    none: begin,
    active: () => refused('goal-in-progress'),
    paused: () => refused('goal-in-progress'),
    settled: begin,
  },
  revise: {
    none: () => NO_LIVE,
    active: goal => attended(goal, () => to(revised(goal))),
    paused: (goal, event) =>
      attended(goal, () => {
        const next = revised(goal)
        const goesOn = event.goesOn && !heldByBudget(goal, event.spent)
        return goesOn ? to(resumed(next), 'wake') : to(next)
      }),
    settled: () => NO_LIVE,
  },
  pause: {
    none: () => NO_LIVE,
    active: goal =>
      attended(goal, () => to({ ...goal, status: 'paused', pause: { by: 'person' } })),
    paused: () => SAME,
    settled: () => NO_LIVE,
  },
  resume: {
    none: () => NO_LIVE,
    active: goal => attended(goal, () => SAME),
    paused: (goal, event) =>
      attended(goal, () =>
        heldByBudget(goal, event.spent) ? refused('budget-used-up') : to(resumed(goal), 'wake'),
      ),
    settled: () => NO_LIVE,
  },
  cancel: {
    none: () => SAME,
    active: goal => to(settle(goal, { kind: 'cancelled' })),
    paused: goal => to(settle(goal, { kind: 'cancelled' })),
    settled: () => SAME,
  },
  'settle-by-exit': {
    none: () => NO_LIVE,
    active: () => refused('not-its-cause'),
    paused: (goal, event) =>
      attended(goal, () =>
        goal.pause.by === 'verdict' && goal.pause.exit === event.exit
          ? to(settle(goal, { kind: 'exit', exit: event.exit, counts: event.counts }))
          : refused('not-its-cause'),
      ),
    settled: () => NO_LIVE,
  },
  observe: { none: () => PASS, active: observed, paused: () => PASS, settled: () => PASS },
  evidence: { none: () => DROP, active: evidenced, paused: kept, settled: () => DROP },
  interrupt: { none: () => SAME, active: interrupted, paused: () => SAME, settled: () => SAME },
  abort: { none: () => SAME, active: abort, paused: abort, settled: () => SAME },
}

export function arrive(goal: Live, event: Arrived): Arrival {
  return goal.status === 'active' ? evidenced(goal, event) : kept(goal, event)
}

/** The whole table: every state answers every event. The caller writes `next` under the revision it read. */
export function transition(state: GoalState, event: GoalEvent): Transition {
  const cell = TABLE[event.kind][state.status] as (state: GoalState, event: GoalEvent) => Transition
  return cell(state, event)
}
