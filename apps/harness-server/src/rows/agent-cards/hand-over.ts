import { createHash } from 'node:crypto'
import {
  decodeAgentOperationId,
  type AgentOperationId,
  type CardRoundId,
  type DecisionCards,
  type DurableEvidence,
  type Failure,
  type PassageId,
} from '@omne-harness/agent-contract'
import {
  OperationRefSchema,
  OriginSchema,
  RegisterRequestSchema,
  type CardRef,
  type RegisterRequest,
} from '@omne-harness/human-intervention'
import {
  hitlCommandBinding,
  IndependentCommandSchema,
  type IndependentCommand,
} from '@omne-harness/human-intervention-local'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { HITL_DESTINATION, type TenantHitl, type ToolHitlHost } from '../tool-hitl/host.ts'
import type { HitlAudience } from '../tool-hitl/holder.ts'
import {
  AGENT_CARDS_OWNER,
  cardEvidence,
  roundOperation,
  roundWait,
  type HandOver,
  type roundCards,
} from './cards.ts'

// A round is handed over to HITL until one hand-over holds. The next one goes only after the last was ruled
// out for good, so whatever was lost or comes late, the person sees one set of cards.

export const ADOPTION = `${AGENT_CARDS_OWNER}/1`
const DISPLAY_CONTEXT = 'Agent'

export type At = Extract<TenantHitl, { kind: 'ready' }>['tenant']
export type RoundCards = Readonly<{
  host: ToolHitlHost
  at: At
  principal: ActingForTenantPrincipal
  tenant: TenantId
  tenantText: string
  key: string
  round: Readonly<{ passage: PassageId; round: CardRoundId }>
  cards: Extract<ReturnType<typeof roundCards>, { ok: unknown }>['ok']
  work: Readonly<{ session: string; run: string }>
  audience: HitlAudience
}>
type Registration = Readonly<{
  operation: AgentOperationId
  prepare: Extract<IndependentCommand, { kind: 'prepare' }>
  register: RegisterRequest
}>
type Answer<K extends 'present' | 'lookup'> = ReturnType<DecisionCards<unknown>[K]>

export const unavailable = (diagnostic: string): Outcome<never, Failure> =>
  fail({ kind: 'unavailable', owner: AGENT_CARDS_OWNER, diagnostic })
export const invalid = (field: string, reason: string): Outcome<never, Failure> =>
  fail({ kind: 'invalid', field, reason })

const evidenceOf = (record: string, basis: string): DurableEvidence => ({
  owner: AGENT_CARDS_OWNER,
  record,
  revision: '1',
  digest: `sha256:${createHash('sha256')
    .update(JSON.stringify([basis]))
    .digest('hex')}`,
})

function registrationOf(of: RoundCards, handOver: HandOver): Outcome<Registration, Failure> {
  const { key, cards, round, work } = of
  const operation = decodeAgentOperationId(roundOperation(key, 'register', handOver))
  if ('failure' in operation) return invalid('round', 'the round names no operation')
  const actorRef = standingPrincipalRef(of.principal)
  const operationOf = (step: 'prepare' | 'register') =>
    OperationRefSchema.safeParse({
      tenantRef: of.tenantText,
      actorRef,
      operationId: roundOperation(key, step, handOver),
    })
  const origin = OriginSchema.safeParse({
    kind: cards.kind,
    originRef: round.passage,
    wait: roundWait(key, HITL_DESTINATION, handOver),
    positionRef: round.round,
    adoptionRef: ADOPTION,
    sessionRef: work.session,
    runRef: work.run,
  })
  if (!origin.success) return invalid('round', 'the round does not form a HITL origin')
  let given: ReturnType<HitlAudience>
  try {
    given = of.audience({ tenant: of.tenant, origin: origin.data })
  } catch {
    return unavailable('the audience of HITL cards threw')
  }
  const registerOperation = operationOf('register')
  const prepareOperation = operationOf('prepare')
  const register = RegisterRequestSchema.safeParse({
    protocol: 'hitl/1',
    operation: registerOperation.data,
    preparationRef: roundOperation(key, 'prepare', handOver),
    origin: origin.data,
    questions: cards.questions,
    displayContext: DISPLAY_CONTEXT,
  })
  if (!registerOperation.success || !prepareOperation.success || !register.success)
    return invalid('requests', 'the round does not fit a HITL registration')
  const prepare = IndependentCommandSchema.safeParse({
    kind: 'prepare',
    operation: prepareOperation.data,
    preparation: {
      registration: register.data,
      readers: [...new Set([actorRef, ...given.readers])],
      responders: given.responders,
      compatibleImplementations: [ADOPTION],
    },
  })
  if (!prepare.success || prepare.data.kind !== 'prepare')
    return invalid('audience', 'the audience does not form a HITL preparation')
  return succeed({ operation: operation.ok, prepare: prepare.data, register: register.data })
}

function recall({ at, principal }: RoundCards, { register }: Registration) {
  const binding = hitlCommandBinding('registerRequest', register)
  return at.application.getOperation(principal, { protocol: 'hitl/1', ...binding })
}

async function handOver(
  of: RoundCards,
  made: Registration,
): Promise<Outcome<readonly CardRef[], Failure> | 'ruled-out'> {
  const { operation, prepare, register } = made
  const prepared = await of.host.prepare(of.at, prepare)
  switch (prepared.kind) {
    case 'committed':
      break
    case 'unknown':
      return fail({ kind: 'commit-unknown', operation })
    // A hand-over ruled out before an upgrade may have been prepared in other words.
    case 'rolled_back':
    case 'identity_conflict':
      return (await recall(of, made)).kind === 'not-committed'
        ? 'ruled-out'
        : fail({ kind: 'conflict', operation })
    default:
      return unavailable(`the HITL preparation answered ${prepared.kind}`)
  }
  const registered = await of.at.application.registerRequest(of.principal, register)
  switch (registered.kind) {
    case 'registered':
      return succeed(registered.cards)
    case 'unknown':
      return fail({ kind: 'commit-unknown', operation })
    case 'unavailable':
      return unavailable(`the HITL registration is unavailable: ${registered.reason}`)
    case 'conflict':
      return registered.reason === 'operation-sealed'
        ? 'ruled-out'
        : fail({ kind: 'conflict', operation })
    default:
      return invalid('requests', `the HITL registration answered ${registered.kind}`)
  }
}

export async function presentRound(of: RoundCards): Answer<'present'> {
  for (let nth: HandOver = 1; ; nth += 1) {
    const made = registrationOf(of, nth)
    if ('failure' in made) return made
    const given = await handOver(of, made.ok)
    if (given === 'ruled-out') continue
    return 'failure' in given ? given : succeed(given.ok.map(card => cardEvidence(card, nth)))
  }
}

/** HITL holding no word of a registration does not say it never comes, so that is ruled out before the answer. */
export async function lookUpRound(of: RoundCards): Answer<'lookup'> {
  for (let nth: HandOver = 1; ; nth += 1) {
    const made = registrationOf(of, nth)
    if ('failure' in made) return made
    const held = await recall(of, made.ok)
    if (held.kind === 'not-committed') continue
    const found =
      held.kind === 'unknown'
        ? await of.at.seal(hitlCommandBinding('registerRequest', made.ok.register))
        : held
    switch (found.kind) {
      case 'committed': {
        const { method, result } = found
        if (method !== 'registerRequest') return succeed({ kind: 'unknown' })
        if (result.kind === 'registered')
          return succeed({
            kind: 'presented',
            cards: result.cards.map(card => cardEvidence(card, nth)),
          })
        const exclusion = evidenceOf(`hitl-refused/${of.key}`, found.commitReceipt)
        return succeed({ kind: 'not-presented', exclusion })
      }
      case 'not-committed': {
        const exclusion = evidenceOf(`hitl-sealed/${of.key}`, found.sealReceipt)
        return succeed({ kind: 'not-presented', exclusion })
      }
      case 'unknown':
      case 'conflict':
        return succeed({ kind: 'unknown' })
      default:
        return unavailable(`the HITL operation read answered ${found.kind}`)
    }
  }
}
