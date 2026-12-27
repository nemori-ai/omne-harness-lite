import type { Isolation, LaidRoot, Landing } from './copies.ts'
import { isToldWhenStopped } from './delivery.ts'
import { reportMisfit } from './shape.ts'
import type {
  Dispatch,
  DispatchFailure,
  DispatchState,
  Instant,
  InterruptedNodes,
  Interrupter,
  Report,
} from './values.ts'

/** What happens to a dispatch: one event is one row of the table in the specification. */
export type DispatchEvent =
  | Readonly<{ kind: 'copies-laid'; roots: readonly LaidRoot[]; place: string }>
  | Readonly<{ kind: 'session-created' }>
  | Readonly<{
      kind: 'session-failed'
      cause?: Extract<DispatchFailure['cause'], 'copies-not-laid'>
      detail: string
    }>
  | Readonly<{ kind: 'report'; text: string }>
  | WorkEnded
  | Readonly<{ kind: 'withdraw'; by: Extract<Interrupter, 'dispatcher' | 'call-stopped'> }>
  | Readonly<{ kind: 'dispatcher-archived' }>
  | Readonly<{ kind: 'start-still-not-known' }>
export type WorkEnded =
  | Readonly<{ kind: 'run-ended'; reply: string; landing?: Landing }>
  | Readonly<{ kind: 'run-failed'; detail: string; landing?: Landing }>
  | Readonly<{ kind: 'run-cancelled'; detail: string; landing?: Landing }>
export type DispatchEventKind = DispatchEvent['kind']

export type TransitionRefusal =
  | 'not-started'
  | 'already-reported'
  | 'failed'
  | 'withdrawn'
  | 'no-report-in-this-mode'
  | 'cannot-withdraw-a-handoff'
  | 'unfit'
  | 'unreachable'

export type Transition =
  | Readonly<{ kind: 'changed'; next: Dispatch }>
  | Readonly<{ kind: 'recalled' }>
  | Readonly<{ kind: 'unchanged' }>
  | Readonly<{ kind: 'refused'; reason: TransitionRefusal; detail?: string }>

const RECALLED: Transition = Object.freeze({ kind: 'recalled' })
const UNCHANGED: Transition = Object.freeze({ kind: 'unchanged' })
const refused = (reason: TransitionRefusal, detail?: string): Transition =>
  detail === undefined ? { kind: 'refused', reason } : { kind: 'refused', reason, detail }
const UNREACHABLE = refused('unreachable')

type Cell = (dispatch: Dispatch, event: never, at: Instant) => Transition
type Row<K extends DispatchEventKind> = Readonly<
  Record<
    DispatchState,
    (dispatch: Dispatch, event: Extract<DispatchEvent, { kind: K }>, at: Instant) => Transition
  >
>

const to = (
  dispatch: Dispatch,
  at: Instant,
  change: Partial<
    Pick<
      Dispatch,
      | 'state'
      | 'report'
      | 'failure'
      | 'stop'
      | 'delivery'
      | 'notice'
      | 'interrupted'
      | 'isolation'
      | 'landing'
    >
  >,
): Transition => ({
  kind: 'changed',
  next: Object.freeze({ ...dispatch, ...change, changedAt: at }),
})

const PENDING = Object.freeze({ kind: 'pending' as const })
const AFTER_WORD = Object.freeze({ kind: 'pending' as const, isAfterWord: true as const })
const due = ({ delivery }: Dispatch) => (delivery?.kind === 'delivered' ? AFTER_WORD : PENDING)

type Ended = Readonly<{ landing?: Landing }>
const landingOf = ({ landing }: Ended) => (landing === undefined ? {} : { landing })

const reported = (dispatch: Dispatch, at: Instant, report: Report, ended: Ended = {}): Transition =>
  to(dispatch, at, {
    state: 'reported',
    report,
    ...landingOf(ended),
    delivery: due(dispatch),
    notice: 'pending',
  })

const failed = (
  dispatch: Dispatch,
  at: Instant,
  failure: DispatchFailure,
  ended: Ended = {},
): Transition =>
  to(dispatch, at, {
    state: 'failed',
    failure,
    ...landingOf(ended),
    delivery: due(dispatch),
    notice: 'pending',
  })

const dropped = ({ isolation }: Dispatch) =>
  isolation === null
    ? {}
    : { isolation: { ...isolation, copies: { kind: 'dropping' } } satisfies Isolation }

const NO_NODES: InterruptedNodes = Object.freeze({ done: [], stopped: [] })

const interruptedBy = ({ mode }: Dispatch, by: Interrupter, nodes: InterruptedNodes | null) =>
  mode === 'workflow' ? { interrupted: { by, nodes } } : {}

const withdrawn = (dispatch: Dispatch, at: Instant, by: Interrupter): Transition => {
  const kept = by === 'carrier' && dispatch.delivery !== null ? due(dispatch) : dispatch.delivery
  return to(dispatch, at, {
    state: 'withdrawn',
    stop: 'requested',
    ...interruptedBy(dispatch, by, null),
    delivery: kept ?? (isToldWhenStopped(dispatch) ? null : PENDING),
  })
}

/** Its session is asked for once its copies are laid, and from then on it may be there without this being known. */
const withdrawnUnstarted = (dispatch: Dispatch, at: Instant, by: Interrupter): Transition =>
  dispatch.isolation?.copies.kind === 'unlaid'
    ? to(dispatch, at, {
        state: 'withdrawn',
        stop: 'not-needed',
        ...dropped(dispatch),
        ...interruptedBy(dispatch, by, NO_NODES),
        delivery: dispatch.delivery ?? PENDING,
      })
    : to(dispatch, at, {
        state: 'withdrawn',
        stop: 'start-not-known',
        ...interruptedBy(dispatch, by, null),
        delivery: dispatch.delivery,
      })

const foundUnstarted = (dispatch: Dispatch, at: Instant): Transition => {
  const { interrupted } = dispatch
  return to(dispatch, at, {
    stop: 'not-needed',
    ...dropped(dispatch),
    ...(interrupted === null ? {} : interruptedBy(dispatch, interrupted.by, NO_NODES)),
    delivery: dispatch.delivery ?? PENDING,
  })
}

const foundStarted = (dispatch: Dispatch, at: Instant): Transition =>
  to(dispatch, at, {
    stop: 'requested',
    delivery: dispatch.delivery ?? (isToldWhenStopped(dispatch) ? null : PENDING),
  })

/** Where a report does not fit the shape the dispatcher declared; null without a shape. */
const misfitOf = (dispatch: Dispatch, text: string): string | null =>
  dispatch.shape === null ? null : reportMisfit(dispatch.shape, text)

const unchanged = (): Transition => UNCHANGED
const recalled = (): Transition => RECALLED
const unreachable = (): Transition => UNREACHABLE

const copiesLaid: Row<'copies-laid'> = {
  accepted: (dispatch, { roots, place }, at) => {
    const { isolation } = dispatch
    if (isolation === null) return UNREACHABLE
    if (isolation.copies.kind === 'laid') return RECALLED
    return to(dispatch, at, { isolation: { ...isolation, copies: { kind: 'laid', roots, place } } })
  },
  started: recalled,
  reported: unreachable,
  failed: unchanged,
  withdrawn: unchanged,
  'handed-off': unreachable,
}

/** The wait takes what the dispatch has come to when it reads it, so the word gets its place before anything else can be told. */
const hasWordToPlace = ({ delivery }: Dispatch): boolean => delivery?.kind === 'pending'

const sessionCreated: Row<'session-created'> = {
  accepted: (dispatch, _event, at) => {
    if (hasWordToPlace(dispatch)) return UNCHANGED
    return dispatch.mode === 'handoff'
      ? to(dispatch, at, { state: 'handed-off', delivery: dispatch.delivery ?? PENDING })
      : to(dispatch, at, { state: 'started' })
  },
  started: recalled,
  reported: unreachable,
  failed: unchanged,
  withdrawn: (dispatch, _event, at) =>
    dispatch.stop === 'start-not-known' ? foundStarted(dispatch, at) : UNCHANGED,
  'handed-off': recalled,
}

const sessionFailed: Row<'session-failed'> = {
  accepted: (dispatch, { cause = 'session-not-created' as const, detail }, at) =>
    hasWordToPlace(dispatch)
      ? UNCHANGED
      : to(dispatch, at, {
          state: 'failed',
          failure: { cause, detail },
          ...dropped(dispatch),
          delivery: due(dispatch),
          notice: cause === 'copies-not-laid' ? null : 'pending',
        }),
  started: unreachable,
  reported: unreachable,
  failed: recalled,
  withdrawn: (dispatch, _event, at) =>
    dispatch.stop === 'start-not-known' ? foundUnstarted(dispatch, at) : UNCHANGED,
  'handed-off': unreachable,
}

const report: Row<'report'> = {
  accepted: () => refused('not-started'),
  started: (dispatch, event, at) => {
    const { isolation } = dispatch
    const misfit = misfitOf(dispatch, event.text)
    if (misfit !== null) return refused('unfit', misfit)
    if (isolation === null) return reported(dispatch, at, { text: event.text, origin: 'report' })
    if (isolation.kept === event.text) return RECALLED
    return to(dispatch, at, { isolation: { ...isolation, kept: event.text } })
  },
  reported: (dispatch, event) =>
    dispatch.report?.text === event.text ? RECALLED : refused('already-reported'),
  failed: () => refused('failed'),
  withdrawn: () => refused('withdrawn'),
  'handed-off': () => refused('no-report-in-this-mode'),
}

const runEnded: Row<'run-ended'> = {
  accepted: unreachable,
  started: (dispatch, event, at) => {
    const kept = dispatch.isolation?.kept ?? null
    if (kept !== null) return reported(dispatch, at, { text: kept, origin: 'report' }, event)
    const misfit = misfitOf(dispatch, event.reply)
    return misfit === null
      ? reported(dispatch, at, { text: event.reply, origin: 'final-reply' }, event)
      : failed(dispatch, at, { cause: 'report-unfit', detail: misfit.slice(0, 2000) }, event)
  },
  reported: unchanged,
  failed: unchanged,
  withdrawn: unchanged,
  'handed-off': unchanged,
}

const runFailed: Row<'run-failed'> = {
  accepted: unreachable,
  started: (dispatch, event, at) =>
    failed(dispatch, at, { cause: 'run-failed', detail: event.detail }, event),
  reported: unchanged,
  failed: unchanged,
  withdrawn: unchanged,
  'handed-off': unchanged,
}

const runCancelled: Row<'run-cancelled'> = {
  accepted: unreachable,
  started: (dispatch, event, at) =>
    dispatch.mode === 'workflow'
      ? withdrawn(dispatch, at, 'carrier')
      : failed(dispatch, at, { cause: 'run-cancelled', detail: event.detail }, event),
  reported: unchanged,
  failed: unchanged,
  withdrawn: unchanged,
  'handed-off': unchanged,
}

const withdraw: Row<'withdraw'> = {
  accepted: (dispatch, event, at) => withdrawnUnstarted(dispatch, at, event.by),
  started: (dispatch, event, at) => withdrawn(dispatch, at, event.by),
  reported: () => refused('already-reported'),
  failed: () => refused('failed'),
  withdrawn: recalled,
  'handed-off': () => refused('cannot-withdraw-a-handoff'),
}

const dispatcherArchived: Row<'dispatcher-archived'> = {
  accepted: (dispatch, _event, at) => withdrawnUnstarted(dispatch, at, 'dispatcher-archived'),
  started: (dispatch, _event, at) => withdrawn(dispatch, at, 'dispatcher-archived'),
  reported: unchanged,
  failed: unchanged,
  withdrawn: unchanged,
  'handed-off': unchanged,
}

const startStillNotKnown: Row<'start-still-not-known'> = {
  accepted: (dispatch, _event, at) =>
    dispatch.delivery === null ? to(dispatch, at, { delivery: PENDING }) : UNCHANGED,
  started: unchanged,
  reported: unchanged,
  failed: unchanged,
  withdrawn: (dispatch, _event, at) =>
    dispatch.stop === 'start-not-known' && dispatch.delivery === null
      ? to(dispatch, at, { delivery: PENDING })
      : UNCHANGED,
  'handed-off': unchanged,
}

const TABLE: Readonly<Record<DispatchEventKind, Readonly<Record<DispatchState, Cell>>>> = {
  'copies-laid': copiesLaid,
  'session-created': sessionCreated,
  'session-failed': sessionFailed,
  report,
  'run-ended': runEnded,
  'run-failed': runFailed,
  'run-cancelled': runCancelled,
  withdraw,
  'dispatcher-archived': dispatcherArchived,
  'start-still-not-known': startStillNotKnown,
}

/** The stop that was asked for is confirmed, once. The outcome of an interrupted workflow stands from here, with the nodes its run ended on, and so does that of work in copies, with what had come into the source. */
export function stopConfirmed(
  dispatch: Dispatch,
  nodes: InterruptedNodes,
  at: Instant,
  landing: Landing | null = null,
): Dispatch | null {
  if (dispatch.stop !== 'requested') return null
  const { interrupted, isolation } = dispatch
  const outcome = {
    ...(interrupted === null ? {} : { interrupted: { ...interrupted, nodes } }),
    ...(isolation === null ? {} : { landing }),
    ...(dispatch.delivery === null ? { delivery: PENDING } : {}),
  }
  return Object.freeze({ ...dispatch, stop: 'confirmed' as const, ...outcome, changedAt: at })
}

export function copiesDropped(dispatch: Dispatch, at: Instant): Dispatch | null {
  const { isolation } = dispatch
  if (isolation?.copies.kind !== 'dropping') return null
  const copies = { kind: 'dropped' } as const
  return Object.freeze({ ...dispatch, isolation: { ...isolation, copies }, changedAt: at })
}

/** One cell of the table: what this event does to a dispatch in the state it is in. Total. */
export function transition(dispatch: Dispatch, event: DispatchEvent, at: Instant): Transition {
  return TABLE[event.kind][dispatch.state](dispatch, event as never, at)
}
