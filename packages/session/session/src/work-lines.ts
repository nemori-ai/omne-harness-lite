import type { Outcome } from '@omne-harness/operation-result'
import {
  deliveryOf,
  deriveSessionOperation,
  isHead,
  lineOf,
  segmentsTo,
  sendAlongLine,
  sourceRequestIdentities,
  wakingInputs,
  type RoutedInput,
  type RunId,
  type SessionFailure,
  type SessionId,
  type SessionLine,
  type SessionLineRead,
  type SessionOperationId,
  type WorkAt,
  type WorkLines,
  type WorkSnapshot,
  type WorkStanding,
  type WorkStands,
  type WorkStop,
} from '@omne-harness/session-contract'

export type WorkRead = WorkSnapshot | 'none' | 'unavailable'
type Answered = Promise<Outcome<unknown, SessionFailure>>

/** Session as the work of a line needs it: its records, its intake and the control of a Run. */
export type WorkLinePorts<P> = Readonly<{
  read(at: WorkAt): Promise<WorkRead>
  accept(
    input: WorkAt &
      Readonly<{
        principal: P
        operation: SessionOperationId
        value: Extract<RoutedInput, { kind: 'ordinary' }>
      }>,
  ): Answered
  cancelRun(
    input: WorkAt &
      Readonly<{ operation: SessionOperationId; run: RunId; urgency: 'graceful' | 'force' }>,
  ): Answered
}>

export function standsOf(work: WorkSnapshot): WorkStands {
  if (work.lifecycle === 'archived') return 'archived'
  if (work.run.kind === 'active') return 'running'
  if (work.frozen !== null) return 'frozen'
  const waits = wakingInputs(work).length > 0 || (work.backgroundPlaceholders ?? []).length > 0
  return waits ? 'waiting' : 'quiet'
}

type Found =
  | Readonly<{ kind: 'work'; work: WorkSnapshot }>
  | Readonly<{ kind: 'on-the-way'; from: WorkSnapshot; next: SessionId }>
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'unavailable' }>

const NONE = Object.freeze({ kind: 'none' })
const UNAVAILABLE = Object.freeze({ kind: 'unavailable' })

export function createWorkLines<P>(ports: WorkLinePorts<P>): WorkLines<P> {
  const read = (at: WorkAt): Promise<WorkRead> => ports.read(at).catch(() => 'unavailable' as const)

  /** From any session of a line to the one that goes on, by the one snapshot that says so. */
  async function find({ tenant, session }: WorkAt): Promise<Found> {
    let from: WorkSnapshot | null = null
    for (let at = session; ;) {
      const work = await read({ tenant, session: at })
      if (work === 'unavailable') return UNAVAILABLE
      if (work === 'none') return from === null ? NONE : { kind: 'on-the-way', from, next: at }
      if (isHead(work)) return { kind: 'work', work }
      from = work
      at = work.continuedBy ?? at
    }
  }

  async function standing(at: WorkAt): Promise<WorkStanding> {
    const found = await find(at)
    if (found.kind === 'work') {
      const { work } = found
      const { session } = work
      return { kind: 'work', line: lineOf(work), session, stands: standsOf(work), work }
    }
    if (found.kind !== 'on-the-way') return found
    return { kind: 'on-the-way', line: lineOf(found.from), from: found.from.session }
  }

  async function segments(at: WorkAt): Promise<SessionLineRead> {
    const found = await find(at)
    if (found.kind === 'none' || found.kind === 'unavailable') return found
    const line = (last: WorkSnapshot, next: readonly SessionId[]): SessionLine => ({
      kind: 'line',
      line: lineOf(last),
      segments: [...segmentsTo(last), ...next],
      created: next.length === 0,
    })
    return found.kind === 'work' ? line(found.work, []) : line(found.from, [found.next])
  }

  /** A stop of the Run that is leaving counts: the session it handed its work to starts nothing by itself. */
  async function stop({
    tenant,
    session,
    request,
    urgency,
  }: Parameters<WorkLines<P>['stop']>[0]): Promise<WorkStop> {
    const found = await find({ tenant, session })
    if (found.kind === 'none') return 'stopped'
    if (found.kind === 'unavailable') return 'later'
    const work = found.kind === 'work' ? found.work : found.from
    if (work.run.kind !== 'active') {
      if (found.kind === 'on-the-way') return 'later'
      return standsOf(work) === 'waiting' ? 'later' : 'stopped'
    }
    const { run } = work.run
    const operation = deriveSessionOperation({
      kind: 'work-stop',
      session: work.session,
      run,
      request,
    })
    const at = { tenant, session: work.session }
    const answer = await ports.cancelRun({ ...at, operation, run, urgency }).catch(() => null)
    return answer !== null && deliveryOf(answer).kind === 'arrived' ? 'asked' : 'later'
  }

  return {
    standing,
    segments,
    stop,
    async lineOf(at) {
      const work = await read(at)
      if (work === 'none') return NONE
      return work === 'unavailable' ? UNAVAILABLE : { kind: 'line', line: lineOf(work) }
    },
    async voiceOf(at) {
      const found = await find(at)
      if (found.kind === 'on-the-way') return { kind: 'moved', to: found.next }
      if (found.kind !== 'work') return found
      const { work } = found
      return work.session === at.session
        ? { kind: 'acts', line: lineOf(work) }
        : { kind: 'moved', to: work.session }
    },
    async send({ principal, tenant, address, source, request, input }) {
      let taker = address
      const idsIn = (session: SessionId) =>
        sourceRequestIdentities({ tenant, source, request, session })
      const answer = await sendAlongLine(address, async session => {
        taker = session
        const { input: id, accept: operation } = idsIn(session)
        const value = input(id, session)
        const asked = { principal, tenant, session, operation, value }
        return ports
          .accept(asked)
          .catch(() => ({ failure: { kind: 'commit-unknown', operation } }) as const)
      })
      const delivery = deliveryOf(answer)
      return delivery.kind === 'arrived'
        ? { kind: 'arrived', session: taker, input: idsIn(taker).input }
        : delivery
    },
  }
}
