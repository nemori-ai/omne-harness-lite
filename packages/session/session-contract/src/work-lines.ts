import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import { deliveryOf, type Delivery } from './delivery.ts'
import { segmentsTo } from './continuity.ts'
import type { SessionFailure } from './faces.ts'
import type { InputId, RunId, SessionId, SessionOperationId } from './identity.ts'
import type { InputFate } from './input-fate.ts'
import type { InputSourceName } from './input-sources.ts'
import { wakingInputs } from './intake.ts'
import {
  isHead,
  lineOf,
  sendAlongLine,
  type SessionLine,
  type SessionLineId,
  type SessionLineRead,
} from './line.ts'
import { deriveSessionOperation } from './operations.ts'
import { sourceRequestIdentities } from './source-requests.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type WorkAt = Readonly<{ tenant: TenantId; session: SessionId }>
type Unread = Readonly<{ kind: 'none' }> | Readonly<{ kind: 'unavailable' }>

/** How the session that goes on with some work stands. `waiting`: no Run is going, and an input or a call in the background is to open one. */
export type WorkStands = 'running' | 'waiting' | 'quiet' | 'archived' | 'frozen'

export type WorkStanding =
  | Readonly<{
      kind: 'work'
      line: SessionLineId
      session: SessionId
      stands: WorkStands
      work: WorkSnapshot
    }>
  /** `from` handed the work on, and the session that goes on is not created yet: the work is neither at rest nor over. */
  | Readonly<{ kind: 'on-the-way'; line: SessionLineId; from: SessionId }>
  | Unread

/** One request to the work of a session. It is sent from the session it was first addressed to, so that a request made again is recognised. */
export type WorkRequest<P> = Readonly<{
  principal: P
  tenant: TenantId
  address: SessionId
  source: InputSourceName
  request: string
  input(id: InputId, session: SessionId): Ordinary
}>
export type WorkSent =
  | Readonly<{ kind: 'arrived'; session: SessionId; input: InputId }>
  | Exclude<Delivery, { kind: 'arrived' }>

/** `session` has the input of the request, or goes on with the work it opened. */
export type WorkFate =
  | Readonly<{ kind: 'known'; session: SessionId; fate: InputFate }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** `stopped`: it is at rest, and no Run of it is to come. `asked`: the Run going on was told to end; ask again. */
export type WorkStop = 'stopped' | 'asked' | 'later'

export type WorkVoice =
  | Readonly<{ kind: 'acts'; line: SessionLineId }>
  | Readonly<{ kind: 'moved'; to: SessionId }>
  | Unread

/** The work of a session, whichever session goes on with it: what a domain keeps for that work it keeps under `lineOf`. */
export interface WorkLines<P> {
  lineOf(at: WorkAt): Promise<Readonly<{ kind: 'line'; line: SessionLineId }> | Unread>
  standing(at: WorkAt): Promise<WorkStanding>
  send(request: WorkRequest<P>): Promise<WorkSent>
  fate(request: Omit<WorkRequest<P>, 'input'>): Promise<WorkFate>
  stop(at: WorkAt & Readonly<{ request: string; urgency: 'graceful' | 'force' }>): Promise<WorkStop>
  /** For an agent alone: a person speaks for the work from any of its sessions. */
  voiceOf(at: WorkAt): Promise<WorkVoice>
  segments(at: WorkAt): Promise<SessionLineRead>
}

export type WorkPort = Omit<WorkLines<unknown>, 'send' | 'fate'> &
  Readonly<{
    send(request: Omit<WorkRequest<unknown>, 'principal'>): Promise<WorkSent>
    fate(request: Omit<WorkRequest<unknown>, 'principal' | 'input'>): Promise<WorkFate>
  }>

export type WorkRead = WorkSnapshot | 'none' | 'unavailable'
type Answered = Promise<Outcome<unknown, SessionFailure>>

export type WorkLinePorts<P> = Readonly<{
  read(at: WorkAt): Promise<WorkRead>
  accept(
    input: WorkAt &
      Readonly<{
        principal: P
        operation: SessionOperationId
        value: Ordinary
      }>,
  ): Answered
  fate(
    input: WorkAt & Readonly<{ principal: P; input: InputId }>,
  ): Promise<Outcome<InputFate, SessionFailure>>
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
const ABSENT = Object.freeze({ kind: 'absent' })
const unread = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

export function createWorkLines<P>(ports: WorkLinePorts<P>): WorkLines<P> {
  const read = (at: WorkAt): Promise<WorkRead> => ports.read(at).catch(() => 'unavailable' as const)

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

  /** An input forwarded while it waited keeps its identity; one sent to a later session has an identity of its own there. */
  async function fate({
    principal,
    tenant,
    address,
    source,
    request,
  }: Parameters<WorkLines<P>['fate']>[0]): Promise<WorkFate> {
    let known: WorkFate = ABSENT
    let carried: InputId | null = null
    for (let session = address; ;) {
      const at = { tenant, session }
      const input: InputId =
        carried ?? sourceRequestIdentities({ tenant, source, request, session }).input
      const answer = await ports.fate({ principal, ...at, input }).catch(() => null)
      if (answer === null) return unread('the session did not answer')
      if ('failure' in answer) {
        const { failure } = answer
        if (failure.kind !== 'denied')
          return unread('diagnostic' in failure ? failure.diagnostic : failure.kind)
        if (carried !== null) return known
        const work = await read(at)
        if (work === 'unavailable') return unread('the session cannot be read')
        if (work === 'none' || work.continuedBy === undefined) return known
        session = work.continuedBy
        continue
      }
      const { ok: found } = answer
      const next = 'continuedBy' in found ? found.continuedBy : undefined
      known = { kind: 'known', session: next ?? session, fate: found }
      if (found.kind !== 'pending' || next === undefined) return known
      carried = input
      session = next
    }
  }

  return {
    standing,
    segments,
    stop,
    fate,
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
