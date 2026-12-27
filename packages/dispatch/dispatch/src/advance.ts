import {
  deliveryDue,
  isAfterWord,
  isOpen,
  landingText,
  noticeDue,
  settleNotice,
  settleSend,
  settleWait,
  stopDue,
  type Delivery,
  type Dispatch,
  type DispatchEvent,
  type DispatchFailure,
  type DispatchId,
  type Landing,
  type ReportSent,
  type TenantId,
  type WorkNow,
} from '@omne-harness/dispatch-contract'
import { reportInputOf } from './identity.ts'
import type { IsolationPorts } from './copies-port.ts'
import { endOf, laidFor, landingOf } from './isolating.ts'
import type { Clock, DispatchReports } from './ports.ts'
import type { DispatchSessions, InputFate, InputToSend, SessionRow } from './session-port.ts'
import type { ReportWaits, WaitOutcome } from './wait-port.ts'
import type { DispatchStore } from './store.ts'

export type AdvanceDependencies = Readonly<{
  store: DispatchStore
  sessions: DispatchSessions
  waits: ReportWaits
  clock: Clock
  reports?: DispatchReports
  isolation?: () => IsolationPorts | null
}>

const outcomeOf = (dispatch: Dispatch): WaitOutcome => ({
  id: dispatch.id,
  state: dispatch.state,
  session: dispatch.session,
  report: dispatch.report,
  failure: dispatch.failure,
  expectation: dispatch.expectation,
  shape: dispatch.shape,
  stop: dispatch.stop,
  interrupted: dispatch.interrupted,
  isolation: dispatch.isolation,
  landing: dispatch.landing,
})

const GOING: WorkNow = { kind: 'going' }
function workOf(fate: InputFate): WorkNow {
  switch (fate.kind) {
    case 'absent':
    case 'waiting':
    case 'running':
      return GOING
    default:
      return fate
  }
}

const CREATED: DispatchEvent = { kind: 'session-created' }
const NEVER_MADE: DispatchEvent = { kind: 'session-failed', detail: 'its session was never made' }
const ARCHIVED: DispatchEvent = { kind: 'dispatcher-archived' }
const NOT_KNOWN: DispatchEvent = { kind: 'start-still-not-known' }
const UNTOLD_FOR_MS = 10 * 60_000

const nodesOf = (nodes: readonly string[]) => (nodes.length === 0 ? 'none' : nodes.join(', '))
const cancelledItself = ({ interrupted }: Dispatch): DispatchFailure | null =>
  interrupted === null
    ? null
    : {
        cause: 'run-cancelled',
        detail: `it was cancelled in its own session. Nodes that finished: ${nodesOf(interrupted.nodes?.done ?? [])}. Nodes stopped: ${nodesOf(interrupted.nodes?.stopped ?? [])}`,
      }

function inputToDispatcher(dispatch: Dispatch): InputToSend {
  const { id, report, call, landing } = dispatch
  const failure = dispatch.failure ?? cancelledItself(dispatch)
  return {
    to: dispatch.dispatcher,
    input: reportInputOf(id),
    source: 'dispatch.report',
    text: [
      ...(report === null ? [] : [report.text]),
      ...(landing === null ? [] : [landingText(landing)]),
    ].join('\n\n'),
    call,
    ...(failure === null ? {} : { failure }),
    from: { session: dispatch.session, agent: dispatch.agent },
    dispatch: id,
  }
}

export const there = (row: SessionRow | null): row is SessionRow => row !== null && !row.archived
const mayRun = (dispatch: Dispatch): boolean => isOpen(dispatch) || stopDue(dispatch)

type Drive = (tenant: TenantId, id: DispatchId) => Promise<void>

/** One drive of a dispatch at a time: a step is slow, and two at once would do it twice. Asked while one goes on, that one looks once more. */
function oneAtATime(drive: Drive): Drive {
  const driven = new Map<DispatchId, { again: boolean; done: Promise<void> }>()
  return (tenant, id) => {
    const going = driven.get(id)
    if (going !== undefined) {
      going.again = true
      return going.done
    }
    const own = { again: true, done: Promise.resolve() }
    driven.set(id, own)
    own.done = (async () => {
      try {
        while (own.again) {
          own.again = false
          await drive(tenant, id)
        }
      } finally {
        driven.delete(id)
      }
    })()
    return own.done
  }
}

/** Every step re-does the same thing under the same identity; an unknown result leaves the dispatch where it is. */
export function createAdvance(deps: AdvanceDependencies) {
  const { store, sessions, waits, clock, reports, isolation } = deps

  const apply = (dispatch: Dispatch, event: DispatchEvent) =>
    store.apply(dispatch.tenant, { of: { id: dispatch.id }, event, at: clock.now() })

  const record = (
    { tenant, id, state }: Dispatch,
    delivery: Exclude<Delivery, { kind: 'pending' }>,
  ) => store.recordDelivery(tenant, { id, handed: state, delivery, at: clock.now() })

  const ports = () => isolation?.() ?? null

  async function lay(dispatch: Dispatch): Promise<unknown> {
    const event = await laidFor(ports(), dispatch, clock.now())
    return event === null ? undefined : apply(dispatch, event)
  }

  async function saidNotKnown(dispatch: Dispatch): Promise<unknown> {
    const { delivery, changedAt } = dispatch
    const isLong = Date.parse(clock.now()) - Date.parse(changedAt) >= UNTOLD_FOR_MS
    return delivery === null && isLong ? apply(dispatch, NOT_KNOWN) : undefined
  }

  /** `accepted`: the session is created with the permission mode the dispatching work has now. */
  async function create(dispatch: Dispatch): Promise<unknown> {
    const row = await sessions.row(dispatch.tenant, dispatch.dispatcher)
    if (row.kind !== 'read') return saidNotKnown(dispatch)
    if (!there(row.value)) return apply(dispatch, ARCHIVED)
    if (dispatch.isolation?.copies.kind === 'unlaid') return lay(dispatch)
    const { session } = dispatch
    const { permission } = row.value
    const answer = await sessions.create(dispatch.tenant, { session, dispatch, permission })
    if (answer.kind === 'unknown') return saidNotKnown(dispatch)
    const { kind } = answer
    return apply(
      dispatch,
      kind === 'created' ? CREATED : { kind: 'session-failed', detail: answer.detail },
    )
  }

  /** `started`: a run that ended with a reply ends the dispatch; a dispatching work that is archived takes it back; else a failed run fails it. */
  async function follow(dispatch: Dispatch): Promise<unknown> {
    const fate = await sessions.startFate(dispatch.tenant, dispatch)
    if (fate.kind !== 'read') return undefined
    const event = await endOf(ports(), dispatch, workOf(fate.value))
    if (event?.kind === 'run-ended') return apply(dispatch, event)
    const row = await sessions.row(dispatch.tenant, dispatch.dispatcher)
    if (row.kind !== 'read') return undefined
    if (!there(row.value)) return apply(dispatch, ARCHIVED)
    return event === null ? undefined : apply(dispatch, event)
  }

  async function sendOutcome(dispatch: Dispatch): Promise<ReportSent> {
    const answer = await sessions.send(dispatch.tenant, inputToDispatcher(dispatch))
    if (answer.kind === 'sent') return 'arrived'
    return answer.kind === 'refused' && answer.reason !== 'media-unreadable' ? 'gone' : 'unknown'
  }

  /** An outcome goes to the wait; only when Tool answers that the wait is closed is it sent to the work. */
  async function handOver(dispatch: Dispatch): Promise<unknown> {
    const wait = isAfterWord(dispatch)
      ? 'closed'
      : await waits.hand(dispatch.tenant, dispatch, outcomeOf(dispatch))
    const first = settleWait(dispatch, wait)
    const step = first.kind === 'send-input' ? settleSend(await sendOutcome(dispatch)) : first
    return step.kind === 'record' ? record(dispatch, step.delivery) : undefined
  }

  async function nodesStopped({ mode, tenant, session }: Dispatch): Promise<boolean> {
    if (mode !== 'workflow') return true
    const made = await store.list(tenant, { by: { dispatcher: session } })
    return made.kind === 'read' && !made.value.some(mayRun)
  }

  async function findOut(dispatch: Dispatch): Promise<unknown> {
    const { tenant, session } = dispatch
    const made = await sessions.wasMade(tenant, { session, dispatch })
    if (made === 'unknown') return saidNotKnown(dispatch)
    return apply(dispatch, made === 'made' ? CREATED : NEVER_MADE)
  }

  async function stop(dispatch: Dispatch): Promise<unknown> {
    const answer = await sessions.cancelStart(dispatch.tenant, dispatch)
    if (answer.kind !== 'stopped' || !(await nodesStopped(dispatch))) return undefined
    const settle = (landing: Landing | null) => {
      const { nodes } = answer
      const { id, tenant } = dispatch
      return store.confirmStop(tenant, { id, at: clock.now(), nodes, landing })
    }
    if (dispatch.isolation === null) return settle(null)
    const landing = await landingOf(ports(), dispatch)
    return landing === null || landing.kind === 'landing' ? undefined : settle(landing)
  }

  async function tell(dispatch: Dispatch): Promise<unknown> {
    if (reports === undefined) return undefined
    const answer = await reports.told(dispatch).catch(() => ({ kind: 'unknown' }) as const)
    const notice = settleNotice(answer)
    if (notice === null) return undefined
    return store.recordNotice(dispatch.tenant, { id: dispatch.id, notice, at: clock.now() })
  }

  async function drop(dispatch: Dispatch): Promise<unknown> {
    const { tenant, id, dispatcher, session } = dispatch
    const asked = { line: session, dispatcher }
    if ((await ports()?.copies.discard(tenant, asked)) !== 'discarded') return undefined
    return store.dropCopies(tenant, { id, at: clock.now() })
  }

  async function stepOf(dispatch: Dispatch): Promise<unknown> {
    if (dispatch.state === 'accepted')
      return deliveryDue(dispatch) ? handOver(dispatch) : create(dispatch)
    if (dispatch.state === 'started') return follow(dispatch)
    if (dispatch.isolation?.copies.kind === 'dropping') await drop(dispatch)
    if (noticeDue(dispatch)) await tell(dispatch)
    if (deliveryDue(dispatch)) await handOver(dispatch)
    if (dispatch.stop === 'start-not-known') return findOut(dispatch)
    return dispatch.stop === 'requested' ? stop(dispatch) : undefined
  }

  async function current(tenant: TenantId, id: DispatchId): Promise<Dispatch | null> {
    const read = await store.dispatch(tenant, id)
    return read.kind === 'read' ? read.value : null
  }

  /** Takes one step after another while each one changes the dispatch, and stops at the first that does not. */
  async function drive(tenant: TenantId, id: DispatchId): Promise<void> {
    let before: string | null = null
    for (;;) {
      const known = await current(tenant, id)
      const stamp = known === null ? null : JSON.stringify(known)
      if (known === null || stamp === before) return
      before = stamp
      await stepOf(known)
    }
  }

  return oneAtATime(drive)
}
