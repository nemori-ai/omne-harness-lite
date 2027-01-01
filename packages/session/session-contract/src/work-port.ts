import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import { deliveryOf, type Delivery } from './delivery.ts'
import type { SessionFailure } from './faces.ts'
import type { InputId, RunId, SessionId, SessionOperationId } from './identity.ts'
import type { InputFate } from './input-fate.ts'
import type { InputSourceName } from './input-sources.ts'
import { wakingInputs } from './intake.ts'
import { deriveSessionOperation } from './operations.ts'
import { sourceRequestIdentities } from './source-requests.ts'
import { callOpening } from './stop-reminder.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
/** One piece of work, by the identity of its thread. */
export type WorkAt = Readonly<{ tenant: TenantId; session: SessionId }>
type Unread = Readonly<{ kind: 'none' }> | Readonly<{ kind: 'unavailable' }>

/** How some work stands. `waiting`: no Run is going, and an input or a call in the background is to open one. */
export type WorkStands = 'running' | 'waiting' | 'quiet' | 'archived' | 'frozen'
export type WorkStanding =
  | Readonly<{ kind: 'work'; stands: WorkStands; work: WorkSnapshot }>
  | Unread

/** What one source asks of some work: the source and its request name the input, so a repeat is the same input. */
export type WorkRequest = WorkAt & Readonly<{ source: InputSourceName; request: string }>
export type WorkSent =
  | Readonly<{ kind: 'arrived'; input: InputId }>
  | Exclude<Delivery, { kind: 'arrived' }>
export type WorkFate =
  | Readonly<{ kind: 'known'; fate: InputFate }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
export type WorkStop = 'stopped' | 'asked' | 'later'

/** The work of a thread as another domain has it: ask how it stands, send to it, ask what became of that, stop it. What comes of a tool call names it in `about`, and `opening` tells the model which call that was. */
export interface WorkPort {
  standing(at: WorkAt): Promise<WorkStanding>
  send(
    request: WorkRequest &
      Readonly<{ about?: string; input(id: InputId, opening: string | null): Ordinary }>,
  ): Promise<WorkSent>
  fate(request: WorkRequest): Promise<WorkFate>
  /** `run`: this very one; where another goes on by now, nothing is stopped. */
  stop(
    at: WorkAt & Readonly<{ request: string; urgency: 'graceful' | 'force'; run?: RunId }>,
  ): Promise<WorkStop>
}

export type WorkRead = WorkSnapshot | 'none' | 'unavailable'
type Answered = Promise<Outcome<unknown, SessionFailure>>
/** What the port is made of: the operations of Session, already on behalf of whoever sends. */
export type WorkPorts = Readonly<{
  callOf(reference: string): string | null
  read(at: WorkAt): Promise<WorkRead>
  accept(input: WorkAt & Readonly<{ operation: SessionOperationId; value: Ordinary }>): Answered
  fate(input: WorkAt & Readonly<{ input: InputId }>): Promise<Outcome<InputFate, SessionFailure>>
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

// What a stop names: the Run that is going, or while the work is between two, the last one.
const goingRun = ({ run, goingOn }: WorkSnapshot): RunId | null =>
  run.kind === 'active' ? run.run : (goingOn?.runs.at(-1) ?? null)

const NOT_READ = Object.freeze({ kind: 'later', diagnostic: 'the work cannot be read now' })
const ABSENT = Object.freeze({ kind: 'absent' })
const unread = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

export function createWorkPort(ports: WorkPorts): WorkPort {
  const read = (at: WorkAt): Promise<WorkRead> => ports.read(at).catch(() => 'unavailable' as const)
  const recordOf = ({ backgroundCalls = [] }: WorkSnapshot, call: string | undefined) =>
    backgroundCalls.find(({ producer }) => ports.callOf(producer.call) === call)
  return {
    async standing(at) {
      const work = await read(at)
      return typeof work === 'string'
        ? { kind: work }
        : { kind: 'work', stands: standsOf(work), work }
    },
    async send({ about, input, source, request, tenant, session }) {
      const work = about === undefined ? 'none' : await read({ tenant, session })
      if (work === 'unavailable') return NOT_READ
      const call = work === 'none' ? undefined : recordOf(work, about)
      const opening = call === undefined ? null : callOpening(call)
      const { input: id, accept: operation } = sourceRequestIdentities({
        tenant,
        source,
        request,
        session,
      })
      const answer = await ports
        .accept({ tenant, session, operation, value: input(id, opening) })
        .catch(() => ({ failure: { kind: 'commit-unknown', operation } }) as const)
      const delivery = deliveryOf(answer)
      return delivery.kind === 'arrived' ? { kind: 'arrived', input: id } : delivery
    },
    async fate({ source, request, tenant, session }) {
      const { input } = sourceRequestIdentities({ tenant, source, request, session })
      const answer = await ports.fate({ tenant, session, input }).catch(() => null)
      if (answer === null) return unread('the session did not answer')
      if ('ok' in answer) return { kind: 'known', fate: answer.ok }
      const { failure } = answer
      if (failure.kind === 'denied') return ABSENT
      return unread('diagnostic' in failure ? failure.diagnostic : failure.kind)
    },
    async stop({ request, urgency, tenant, session, run: named }) {
      const work = await read({ tenant, session })
      if (work === 'none') return 'stopped'
      if (work === 'unavailable') return 'later'
      const run = goingRun(work)
      if (named !== undefined && run !== named) return 'stopped'
      if (run === null)
        return standsOf(work) === 'waiting' || callsInBackground(work) ? 'later' : 'stopped'
      const operation = deriveSessionOperation({ kind: 'work-stop', session, run, request })
      const answer = await ports
        .cancelRun({ tenant, session, operation, run, urgency })
        .catch(() => null)
      return answer !== null && deliveryOf(answer).kind === 'arrived' ? 'asked' : 'later'
    },
  }
}
