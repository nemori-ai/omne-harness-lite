import { createHash } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import type { FrontPort } from '@omne-harness/live-contract'
import type { Outcome } from '@omne-harness/operation-result'
import {
  sourceRequestIdentities,
  type Adoption,
  type DurableEvidence,
  type EntryId,
  type SessionAccess,
  type SessionCreation,
  type SessionFailure,
  type SessionId,
  type SessionOperationId,
  type SourceRequestIdentities,
} from '@omne-harness/session-contract'
import { legHandshake } from './handshake.ts'
import { LIVE_LEG } from './sources.ts'
import { MODEL, systemInput } from './system-input.ts'

export const LIVE_LOOP = 'live'
export const CALL_PURPOSE = 'call'
export const CALL_TITLE = '通话'
export const LEG_INPUT_TEXT = 'Started a call'

export type LegCaller<P> = Readonly<{
  principal: P
  tenant: TenantId
  account: string
  login: string
}>

export type LegLoopCheck =
  | Readonly<{ kind: 'selectable'; basis: DurableEvidence }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>

/** The session a call is asked for, as the member may use it now. `refused`: it takes no message of this member. */
export type CalledSession =
  | Readonly<{ kind: 'open'; attended: boolean; definition: Adoption }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>

/** What a front fixes of its creation; the definition, the place and the modes are those the session has now. */
export type FrontCreation = Required<
  Pick<
    SessionCreation,
    'purpose' | 'title' | 'relation' | 'attendance' | 'noHandoff' | 'initial' | 'initialLoop'
  >
>

export type FrontPorts<P> = Readonly<{
  /** The member of the login that gave the offer; tenant and login are the texts the leg holds. */
  caller(tenant: string, login: string): Promise<LegCaller<P> | 'denied' | 'unavailable'>
  called(access: SessionAccess<P>): Promise<CalledSession>
  /** Whether the loop fits this definition now and is within what it allows. */
  loop(
    input: Readonly<{ principal: P; tenant: TenantId; name: string; definition: Adoption }>,
  ): Promise<LegLoopCheck>
  /** The last entry of the session that the call is to be told of; null for none. */
  head(
    at: Readonly<{ tenant: TenantId; session: SessionId }>,
  ): Promise<Readonly<{ entry: EntryId | null }> | 'unavailable'>
  create(
    input: Readonly<{
      tenant: TenantId
      session: SessionId
      operation: SessionOperationId
      parent: SessionId
      creation: FrontCreation
    }>,
  ): Promise<Outcome<unknown, SessionFailure> | 'unavailable'>
  /** A front is about to be there: what the session writes after this entry is for it. */
  begins(front: string, after: EntryId | null): void
}>

type Answer = Awaited<ReturnType<FrontPort>>
const AGAIN: Answer = { kind: 'again' }
const OPENED: Answer = { kind: 'opened' }
const refused = (reason: string): Answer => ({ kind: 'refused', reason })
const NOT_NOW = new Set<SessionFailure['kind']>(['unavailable', 'commit-unknown', 'quarantined'])

/** The front of a call and its identities: from the leg it was made for alone. */
export const frontOf = (tenant: TenantId, front: string): SourceRequestIdentities =>
  sourceRequestIdentities({ tenant, source: LIVE_LEG, request: front })

function createdAs(answer: Outcome<unknown, SessionFailure>): Answer {
  if ('ok' in answer) return OPENED
  const { kind } = answer.failure
  // The operation is named by the leg: one that is there is this front, made with what held at that time.
  if (kind === 'conflict') return OPENED
  return NOT_NOW.has(kind) ? AGAIN : refused(kind)
}

/** Makes the front of a call: a child of the session, by what the member of the leg may do and what the session is now. */
export function createFrontPort<P>(ports: FrontPorts<P>): FrontPort {
  return async ({ tenant: text, session: named, login, leg }) => {
    const caller = await ports.caller(text, login)
    if (caller === 'denied') return refused('denied')
    if (caller === 'unavailable') return AGAIN
    const { principal, tenant } = caller
    const parent = named as SessionId
    const called = await ports.called({ principal, tenant, session: parent })
    if (called.kind === 'unavailable') return AGAIN
    if (called.kind === 'refused') return refused(called.reason)
    if (!called.attended) return refused('not-allowed')
    const { definition } = called
    const loop = await ports.loop({ principal, tenant, name: LIVE_LOOP, definition })
    if (loop.kind === 'unavailable') return AGAIN
    if (loop.kind === 'refused') return refused(loop.reason)
    const head = await ports.head({ tenant, session: parent })
    if (head === 'unavailable') return AGAIN
    ports.begins(leg.leg, head.entry)
    const { session, input, create: operation } = frontOf(tenant, leg.leg)
    const basis: DurableEvidence = {
      owner: '@omne-harness/live-adapters',
      record: `leg/${leg.leg}`,
      revision: '1',
      digest: `sha256:${createHash('sha256').update(session).digest('hex')}`,
    }
    const answer = await ports.create({
      tenant,
      session,
      operation,
      parent,
      creation: {
        purpose: CALL_PURPOSE,
        title: CALL_TITLE,
        relation: { kind: 'child', parent, basis },
        attendance: 'unattended',
        noHandoff: true,
        initialLoop: { name: LIVE_LOOP, basis: loop.basis },
        initial: systemInput(LIVE_LEG, input, {
          text: LEG_INPUT_TEXT,
          seen: MODEL,
          said: { leg: legHandshake(leg) },
        }),
      },
    })
    return answer === 'unavailable' ? AGAIN : createdAs(answer)
  }
}
