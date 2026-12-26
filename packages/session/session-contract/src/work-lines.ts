import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import { deliveryOf, type Delivery } from './delivery.ts'
import { segmentsTo } from './continuity.ts'
import type { SessionFailure } from './faces.ts'
import type { InputId, RunId, SessionId, SessionOperationId } from './identity.ts'
import type { InputFate } from './input-fate.ts'
import type { InputSourceName } from './input-sources.ts'
import { wakingInputs } from './intake.ts'
import { isHead, lineOf, sendAlongLine, type SessionLineId } from './line.ts'
import { deriveSessionOperation } from './operations.ts'
import { sourceRequestIdentities } from './source-requests.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type WorkAt = Readonly<{ tenant: TenantId; session: SessionId }>
type Unread = Readonly<{ kind: 'none' }> | Readonly<{ kind: 'unavailable' }>

/** How the session that goes on with some work stands. `waiting`: no Run is going, and an input or a call in the background is to open one. `quiet`: nothing opens one, unless a person does. */
export type WorkStands = 'running' | 'waiting' | 'quiet' | 'archived' | 'frozen'

export type WorkStanding =
  | Readonly<{
      kind: 'work'
      line: SessionLineId
      segments: readonly SessionId[]
      session: SessionId
      stands: WorkStands
      work: WorkSnapshot
    }>
  | Readonly<{
      kind: 'on-the-way'
      line: SessionLineId
      segments: readonly SessionId[]
      from: SessionId
      next: SessionId
    }>
  | Unread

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

export type WorkFate =
  | Readonly<{ kind: 'known'; session: SessionId; fate: InputFate }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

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
  voiceOf(at: WorkAt): Promise<WorkVoice>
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

const callsInBackground = ({ backgroundPlaceholders = [] }: WorkSnapshot): boolean =>
  backgroundPlaceholders.length > 0

export function standsOf(work: WorkSnapshot): WorkStands {
  if (work.lifecycle === 'archived') return 'archived'
  if (work.run.kind === 'active') return 'running'
  if (work.frozen !== null) return 'frozen'
  if (work.awaitingPerson === true) return 'quiet'
  return wakingInputs(work).length > 0 || callsInBackground(work) ? 'waiting' : 'quiet'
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
      const of = { line: lineOf(work), segments: segmentsTo(work) }
      return { kind: 'work', ...of, session, stands: standsOf(work), work }
    }
    if (found.kind !== 'on-the-way') return found
    const { from, next } = found
    const of = { line: lineOf(from), segments: segmentsTo(from) }
    return { kind: 'on-the-way', ...of, from: from.session, next }
  }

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
      return standsOf(work) === 'waiting' || callsInBackground(work) ? 'later' : 'stopped'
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

  /** What one session tells of an input. Null: it never had it. */
  async function fateIn(
    asked: Parameters<WorkLinePorts<P>['fate']>[0],
  ): Promise<InputFate | ReturnType<typeof unread> | null> {
    const answer = await ports.fate(asked).catch(() => null)
    if (answer === null) return unread('the session did not answer')
    if ('ok' in answer) return answer.ok
    const { failure } = answer
    if (failure.kind === 'denied') return null
    return unread('diagnostic' in failure ? failure.diagnostic : failure.kind)
  }

  /** An input that waited went along with the work under the identity it had: the last session that has it tells. */
  async function followed(
    { principal, tenant, session, input }: Parameters<WorkLinePorts<P>['fate']>[0],
    first: InputFate,
  ): Promise<WorkFate> {
    let known: Extract<WorkFate, { kind: 'known' }> = { kind: 'known', session, fate: first }
    for (;;) {
      const next = 'continuedBy' in known.fate ? known.fate.continuedBy : undefined
      if (next === undefined) return known
      known = { ...known, session: next }
      if (known.fate.kind !== 'pending') return known
      const found = await fateIn({ principal, tenant, session: next, input })
      if (found === null) return known
      if (found.kind === 'unavailable') return found
      known = { ...known, fate: found }
    }
  }

  async function fate({
    principal,
    tenant,
    address,
    source,
    request,
  }: Parameters<WorkLines<P>['fate']>[0]): Promise<WorkFate> {
    for (let session = address; ;) {
      const { input } = sourceRequestIdentities({ tenant, source, request, session })
      const asked = { principal, tenant, session, input }
      const found = await fateIn(asked)
      if (found?.kind === 'unavailable') return found
      if (found !== null) return followed(asked, found)
      const work = await read({ tenant, session })
      if (work === 'unavailable') return unread('the session cannot be read')
      if (work === 'none' || work.continuedBy === undefined) return ABSENT
      session = work.continuedBy
    }
  }

  return {
    standing,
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
