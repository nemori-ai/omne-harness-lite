import type { AdmissionDecision, DurableEvidence } from '@omne-harness/agent-contract'
import { effectiveArgumentsOf } from '@omne-harness/authorization'
import type { TenantId } from '@omne-harness/legal-identity'
import type { AuthorizationConsumer, AuthorizationExpression } from '@omne-harness/session-contract'
import { onceTarget } from './authorization-facts.ts'
import type { ToolPermissionAction } from './current-tool-permission.ts'
import { refusal, type AnswerEffect } from './release-asking.ts'
import type { SessionDenials } from './session-denials.ts'
import type { TenantPicks } from './tenant-picks.ts'

/** Appends a person's authorization to the session log; one decision names one operation. */
export type AuthorizationWriter = Readonly<{
  express(
    input: Readonly<{
      principal: ToolPermissionAction['principal']
      tenant: TenantId
      session: string
      card: DurableEvidence
      expression: AuthorizationExpression
    }>,
  ): Promise<'written' | 'refused' | 'unavailable'>
}>

/** The action an answer was given for: who acts, in which session, and the gate that asked. */
export type Answered = Readonly<{
  principal: ToolPermissionAction['principal']
  tenant: TenantId
  session: string
  consumer: AuthorizationConsumer
  gate: Pick<ToolPermissionAction, 'capability' | 'definition' | 'effectiveArguments' | 'gate'>
  /** Where the action lands, at a gate declared targeted: what a lasting answer covers. */
  target?: string
}>
export type EffectPorts = Readonly<{
  authorizations: AuthorizationWriter | undefined
  picks: TenantPicks | undefined
  denials: SessionDenials | undefined
}>
type Writing = Exclude<AnswerEffect, { kind: 'decided' }>
type Scope = AuthorizationExpression['scope']

const unavailable = (diagnostic: string): AdmissionDecision => ({ kind: 'unavailable', diagnostic })

// One expression of the answer goes to the session's log; null says it stands there.
async function express(
  answered: Answered,
  effect: Writing,
  writer: AuthorizationWriter | undefined,
  said: Readonly<{ scope: Scope; direction: AuthorizationExpression['direction'] }>,
): Promise<AdmissionDecision | null> {
  if (writer === undefined) return unavailable('the session authorization writer is unavailable')
  const written = await writer.express({
    principal: answered.principal,
    tenant: answered.tenant,
    session: answered.session,
    card: effect.card,
    expression: { ...said, source: effect.source },
  })
  if (written === 'written') return null
  return written === 'refused'
    ? { kind: 'undecidable', diagnostic: 'the session refused the authorization' }
    : unavailable('the authorization could not be written now')
}

const aimedAt = ({ target }: Answered) => (target === undefined ? {} : { target })

function onceScope(answered: Answered): Scope {
  return {
    kind: 'once',
    consumer: answered.consumer,
    target: onceTarget(answered.gate.definition),
    argumentsDigest: effectiveArgumentsOf(answered.gate.effectiveArguments).digest,
  }
}

const ALWAYS_ALLOW_NOT_SAVED =
  'The person chose to always allow this capability, but that choice could not be saved. This call was allowed; later calls will ask again.'
const ALWAYS_DENY_NOT_SAVED =
  'The person chose to always prohibit this capability, but that choice could not be saved. This call was not allowed; later calls will ask again.'

const SESSION_DENY_NOT_SAVED =
  'The person chose to prohibit this capability in this session, but that choice could not be saved. This call was not allowed; later calls will ask again.'

export type JudgeAgain = Readonly<{ kind: 'judge-again'; notice: string }>
export type Applied = AdmissionDecision | JudgeAgain | null

// The tenant's setting is written first; what follows it is judged from the setting as it then stands.
async function lasting(
  answered: Answered,
  effect: Extract<Writing, { kind: 'lasting' }>,
  ports: EffectPorts,
): Promise<Applied> {
  if (ports.picks === undefined) return unavailable('the tenant settings are unavailable')
  const written = await ports.picks.write({
    principal: answered.principal,
    tenant: answered.tenant,
    capability: answered.gate.capability,
    definition: answered.gate.definition,
    gate: answered.gate.gate,
    asked: effect.gate,
    effect: effect.effect,
    option: effect.option,
    card: effect.card,
    source: effect.source,
    ...aimedAt(answered),
  })
  if (written === 'unavailable') return unavailable('the tenant setting could not be written now')
  if (effect.effect === 'allow') {
    if (written === 'written' || written === 'another-gate') return null
    const grant = { scope: onceScope(answered), direction: 'grant' } as const
    const refused = await express(answered, effect, ports.authorizations, grant)
    return refused ?? { kind: 'judge-again', notice: ALWAYS_ALLOW_NOT_SAVED }
  }
  if (written !== 'written')
    return refusal(effect, 'not-released', 'deny-always-not-written', ALWAYS_DENY_NOT_SAVED)
  const revoke = {
    scope: { kind: 'session', ...effect.gate, ...aimedAt(answered) },
    direction: 'revoke',
  } as const
  const revoked = await express(answered, effect, ports.authorizations, revoke)
  return revoked ?? refusal(effect, 'prohibited', 'deny-always')
}

async function denyForSession(
  answered: Answered,
  effect: Extract<Writing, { kind: 'session-deny' }>,
  denials: SessionDenials | undefined,
): Promise<AdmissionDecision> {
  if (denials === undefined) return unavailable('the permissions of the session are unavailable')
  const written = await denials.deny({
    principal: answered.principal,
    tenant: answered.tenant,
    session: answered.session,
    capability: answered.gate.capability,
    definition: answered.gate.definition,
    gate: answered.gate.gate,
    asked: effect.gate,
    card: effect.card,
    source: effect.source,
    ...aimedAt(answered),
  })
  if (written === 'unavailable')
    return unavailable('the permission of the session could not be written now')
  return written === 'written'
    ? refusal(effect, 'prohibited', 'deny-session')
    : refusal(effect, 'not-released', 'deny-session-not-written', SESSION_DENY_NOT_SAVED)
}

/** Gives the answer its effect before judging again; null and judge-again say judging goes on from what was written. */
export function applyAnswer(
  answered: Answered,
  effect: Writing,
  ports: EffectPorts,
): Promise<Applied> {
  if (effect.kind === 'lasting') return lasting(answered, effect, ports)
  if (effect.kind === 'session-deny') return denyForSession(answered, effect, ports.denials)
  const scope: Scope =
    effect.scope === 'session'
      ? { kind: 'session', ...effect.gate, ...aimedAt(answered) }
      : onceScope(answered)
  return express(answered, effect, ports.authorizations, { scope, direction: 'grant' })
}
