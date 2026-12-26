import {
  deliveryDue,
  isOpen,
  noticeDue,
  settleNotice,
  settleSend,
  settleWait,
  type Delivery,
  type Dispatch,
  type DispatchEvent,
  type DispatchId,
  type ReportSent,
  type TenantId,
} from '@omne-harness/dispatch-contract'
import { reportInputOf } from './identity.ts'
import type { Clock, DispatchReports } from './ports.ts'
import type { DispatchSessions, InputFate, SessionRow } from './session-port.ts'
import type { ReportWaits, WaitOutcome } from './wait-port.ts'
import type { DispatchStore } from './store.ts'

export type AdvanceDependencies = Readonly<{
  store: DispatchStore
  sessions: DispatchSessions
  waits: ReportWaits
  clock: Clock
  reports?: DispatchReports
}>

const outcomeOf = (dispatch: Dispatch): WaitOutcome => ({
  id: dispatch.id,
  state: dispatch.state,
  session: dispatch.session,
  report: dispatch.report,
  failure: dispatch.failure,
  expectation: dispatch.expectation,
  shape: dispatch.shape,
  interrupted: dispatch.interrupted,
})

const endOf = (fate: InputFate): DispatchEvent | null => {
  if (fate.kind === 'ended') return { kind: 'run-ended', reply: fate.reply }
  if (fate.kind === 'failed') return { kind: 'run-failed', detail: fate.detail }
  if (fate.kind === 'cancelled') return { kind: 'run-cancelled', detail: fate.detail }
  return null
}

const CREATED: DispatchEvent = { kind: 'session-created' }
const ARCHIVED: DispatchEvent = { kind: 'dispatcher-archived' }
export const there = (row: SessionRow | null): row is SessionRow => row !== null && !row.archived
const mayRun = (dispatch: Dispatch): boolean => isOpen(dispatch) || dispatch.stop === 'requested'

/** Every step re-does the same thing under the same identity; an unknown result leaves the dispatch where it is. */
export function createAdvance(deps: AdvanceDependencies) {
  const { store, sessions, waits, clock, reports } = deps

  const apply = (dispatch: Dispatch, event: DispatchEvent) =>
    store.apply(dispatch.tenant, { of: { id: dispatch.id }, event, at: clock.now() })

  const record = (dispatch: Dispatch, delivery: Exclude<Delivery, { kind: 'pending' }>) =>
    store.recordDelivery(dispatch.tenant, { id: dispatch.id, delivery, at: clock.now() })

  /** `accepted`: the session is created with the permission mode the dispatching work has now. */
  async function create(dispatch: Dispatch): Promise<unknown> {
    const row = await sessions.headRow(dispatch.tenant, dispatch.dispatcher)
    if (row.kind !== 'read') return undefined
    if (!there(row.value)) return apply(dispatch, ARCHIVED)
    const { session } = dispatch
    const { permission } = row.value
    const answer = await sessions.create(dispatch.tenant, { session, dispatch, permission })
    if (answer.kind === 'unknown') return undefined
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
    const event = endOf(fate.value)
    if (event?.kind === 'run-ended') return apply(dispatch, event)
    const row = await sessions.headRow(dispatch.tenant, dispatch.dispatcher)
    if (row.kind !== 'read') return undefined
    if (!there(row.value)) return apply(dispatch, ARCHIVED)
    return event === null ? undefined : apply(dispatch, event)
  }

  async function sendReport(dispatch: Dispatch): Promise<ReportSent> {
    const answer = await sessions.send(dispatch.tenant, {
      to: dispatch.dispatcher,
      input: reportInputOf(dispatch.id),
      source: 'dispatch.report',
      text: dispatch.report?.text ?? '',
      from: { session: dispatch.session, agent: dispatch.agent },
      dispatch: dispatch.id,
    })
    if (answer.kind === 'sent') return 'arrived'
    return answer.kind === 'refused' && answer.reason !== 'media-unreadable' ? 'gone' : 'unknown'
  }

  /** An outcome goes to the wait; only when Tool answers that the wait is closed is it sent to the work. */
  async function handOver(dispatch: Dispatch): Promise<unknown> {
    const wait = await waits.hand(dispatch.tenant, dispatch, outcomeOf(dispatch))
    const first = settleWait(dispatch, wait)
    const step = first.kind === 'send-input' ? settleSend(await sendReport(dispatch)) : first
    return step.kind === 'record' ? record(dispatch, step.delivery) : undefined
  }

  async function nodesStopped({ mode, tenant, session }: Dispatch): Promise<boolean> {
    if (mode !== 'workflow') return true
    const made = await store.list(tenant, { by: { dispatcher: session } })
    return made.kind === 'read' && !made.value.some(mayRun)
  }

  async function stop(dispatch: Dispatch): Promise<unknown> {
    const answer = await sessions.cancelStart(dispatch.tenant, dispatch)
    if (answer.kind !== 'stopped' || !(await nodesStopped(dispatch))) return undefined
    const { nodes } = answer
    return store.confirmStop(dispatch.tenant, { id: dispatch.id, at: clock.now(), nodes })
  }

  async function tell(dispatch: Dispatch): Promise<unknown> {
    if (reports === undefined) return undefined
    const answer = await reports.told(dispatch).catch(() => ({ kind: 'unknown' }) as const)
    const notice = settleNotice(answer)
    if (notice === null) return undefined
    return store.recordNotice(dispatch.tenant, { id: dispatch.id, notice, at: clock.now() })
  }

  async function stepOf(dispatch: Dispatch): Promise<unknown> {
    if (dispatch.state === 'accepted') return create(dispatch)
    if (dispatch.state === 'started') return follow(dispatch)
    if (noticeDue(dispatch)) await tell(dispatch)
    if (deliveryDue(dispatch)) return handOver(dispatch)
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

  const driven = new Map<DispatchId, { again: boolean; done: Promise<void> }>()

  /** One drive of a dispatch at a time: a step is slow, and two at once would do it twice. Asked while one goes on, that one looks once more. */
  return function advance(tenant: TenantId, id: DispatchId): Promise<void> {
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
