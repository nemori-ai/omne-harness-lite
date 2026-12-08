import { createHash } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import type { LegInputFate, LegInputFatePort, SessionInputPort } from '@omne-harness/live-contract'
import { judgeMessage } from '@omne-harness/message'
import {
  inputSourceName,
  sourceRequestIdentities,
  type Adoption,
  type DurableEvidence,
  type InputSourceDeclaration,
  type RoutedInput,
  type SessionAccess,
  type SessionFailure,
  type SessionId,
  type SessionWork,
} from '@omne-harness/session-contract'
import { legHandshake } from './handshake.ts'

export const LIVE_LEG_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('live.leg'),
  label: 'Call',
  accepts: Object.freeze({ subject: 'member' }),
  wake: 'always',
})

export const LIVE_LOOP = 'live'
export const LEG_INPUT_TEXT = 'Started a call'

export type LegCaller<P> = Readonly<{
  principal: P
  tenant: TenantId
  account: string
  login: string
}>

export type LegLoopCheck =
  | Readonly<{ kind: 'selectable' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>

export type LegSessionPorts<P> = Readonly<{
  /** The member of the login that gave the offer; tenant and login are the texts the leg holds. */
  caller(tenant: string, login: string): Promise<LegCaller<P> | 'denied' | 'unavailable'>
  /** The Agent definition the session adopted, as the member reads it now. */
  definition(
    access: SessionAccess<P>,
  ): Promise<Adoption | Readonly<{ failure: SessionFailure }> | 'unavailable'>
  /** The check a reselection of the loop goes through: the same one a member's selection takes. */
  loop(
    input: Readonly<{ principal: P; tenant: TenantId; name: string; definition: Adoption }>,
  ): Promise<LegLoopCheck>
  accept(): SessionWork<P>['accept'] | undefined
}>

type Answer = Awaited<ReturnType<SessionInputPort>>
const UNKNOWN: Answer = { kind: 'unknown' }
const NOT_GIVEN: Answer = { kind: 'not-given' }
const refused = (reason: string): Answer => ({ kind: 'refused', reason })
const NOT_KNOWN = new Set<SessionFailure['kind']>(['commit-unknown', 'quarantined'])

const digest = (parts: readonly string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

/** The evidence of the login entry, the same the entry gives a member's own selection. */
export function loginEntryEvidence(account: string, login: string): DurableEvidence {
  return {
    owner: 'login-entry',
    record: login,
    revision: '1',
    digest: digest(['login-entry', account, login]),
  }
}

/** The port the registry gives a leg to: one input of the member that selects the loop live in the
 * same commit. A check that does not hold gives nothing to Session; the same leg is the same operation. */
export function createLegSessionInput<P>(ports: LegSessionPorts<P>): SessionInputPort {
  async function give(input: Parameters<SessionInputPort>[0]): Promise<Answer> {
    const caller = await ports.caller(input.tenant, input.login)
    if (caller === 'denied') return refused('denied')
    if (caller === 'unavailable') return NOT_GIVEN
    const { principal, tenant } = caller
    const session = input.session as SessionId
    const access = { principal, tenant, session }
    const definition = await ports.definition(access)
    if (definition === 'unavailable') return NOT_GIVEN
    if ('failure' in definition) return refused(definition.failure.kind)
    const check = await ports.loop({ principal, tenant, name: LIVE_LOOP, definition })
    if (check.kind === 'unavailable') return NOT_GIVEN
    if (check.kind === 'refused') return refused(check.reason)
    const accept = ports.accept()
    if (accept === undefined) return NOT_GIVEN
    const source = LIVE_LEG_SOURCE.name
    const ids = sourceRequestIdentities({ tenant, source, request: input.leg.leg, session })
    const id = digest(['live-leg/1:message', ids.input])
    const message = judgeMessage({
      id: `msg_${id.slice(0, 40)}`,
      role: 'user',
      blocks: [
        {
          kind: 'text',
          id: `blk_${id.slice(0, 32)}`,
          visibility: { toHuman: false, toModel: true },
          text: LEG_INPUT_TEXT,
        },
      ],
    })
    if (!('ok' in message)) return UNKNOWN
    const authorization = loginEntryEvidence(caller.account, caller.login)
    const value: Extract<RoutedInput, { kind: 'ordinary' }> = {
      kind: 'ordinary',
      input: ids.input,
      message: message.ok,
      origin: authorization,
      source,
      said: { leg: legHandshake(input.leg) },
    }
    const answer = await accept({
      ...access,
      operation: ids.accept,
      value,
      reselect: { loop: LIVE_LOOP, authorization },
    })
    if ('ok' in answer) return { kind: 'accepted' }
    const { kind } = answer.failure
    if (kind === 'unavailable') return NOT_GIVEN
    return NOT_KNOWN.has(kind) ? UNKNOWN : refused(kind)
  }
  return input => give(input).catch(() => UNKNOWN)
}

export type LegFatePorts<P> = Readonly<{
  caller: LegSessionPorts<P>['caller']
  fate(): SessionWork<P>['readInputFate'] | undefined
}>

export function createLegInputFate<P>(ports: LegFatePorts<P>): LegInputFatePort {
  async function read(input: Parameters<LegInputFatePort>[0]): Promise<LegInputFate> {
    const caller = await ports.caller(input.tenant, input.login)
    if (typeof caller === 'string') return 'unknown'
    const fate = ports.fate()
    if (fate === undefined) return 'unknown'
    const { principal, tenant } = caller
    const session = input.session as SessionId
    const ids = sourceRequestIdentities({
      tenant,
      source: LIVE_LEG_SOURCE.name,
      request: input.leg.leg,
      session,
    })
    const answer = await fate({ principal, tenant, session, input: ids.input })
    const neverAccepted = !('ok' in answer) && answer.failure.kind === 'denied'
    if (!('ok' in answer)) return neverAccepted ? 'gone' : 'unknown'
    switch (answer.ok.kind) {
      case 'pending':
        return 'waiting'
      case 'taken':
      case 'answered':
        return 'taken'
      default:
        return 'gone'
    }
  }
  return input => read(input).catch(() => 'unknown' as const)
}
