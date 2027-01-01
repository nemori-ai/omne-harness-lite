import { createHash } from 'node:crypto'
import {
  type Access,
  type AgentExecutionId,
  type CardRequest,
  type DecisionCards,
  type DurableEvidence,
  type Failure,
} from '@omne-harness/agent-contract'
import {
  InvalidateWaitSchema,
  OperationRefSchema,
  ReceiverGenerationSchema,
  type Card,
  type CardRef,
  type RequestSnapshot,
} from '@omne-harness/human-intervention'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import { runOf } from '../tool-hitl/bridge.ts'
import { HITL_DESTINATION, type ToolHitlHost } from '../tool-hitl/host.ts'
import type { HitlAudience } from '../tool-hitl/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import {
  cardRefOf,
  handOverOf,
  replyOf,
  roundCards,
  roundKey,
  roundOperation,
  roundWait,
} from './cards.ts'
import {
  ADOPTION,
  invalid,
  lookUpRound,
  presentRound,
  unavailable,
  type At,
  type RoundCards,
} from './hand-over.ts'

const RECEIVER_INSTANCE = 'harness-server'
const UNBOUND_GENERATION = '0'

export type AgentCardsInput = Readonly<{
  host: () => ToolHitlHost | null
  audience: () => HitlAudience | undefined
  registrar: (tenant: TenantId) => ActingForTenantPrincipal | undefined
  readWork: (
    input: Readonly<{ principal: unknown; tenant: TenantId; session: SessionId }>,
  ) => Promise<Outcome<WorkSnapshot, Readonly<{ kind: string }>> | undefined>
}>

const digestOf = (parts: readonly string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export function createAgentDecisionCards(input: AgentCardsInput): DecisionCards<unknown> {
  const seat = async (
    tenant: TenantId,
  ): Promise<
    Outcome<
      Readonly<{
        host: ToolHitlHost
        at: At
        principal: ActingForTenantPrincipal
        tenantText: string
      }>,
      Failure
    >
  > => {
    const host = input.host()
    if (host === null) return unavailable('the HITL host is not installed')
    const tenantText = tenantCodec.encode(tenant)
    if (!tenantText.ok) return invalid('tenant', 'not-a-tenant')
    const principal = input.registrar(tenant)
    if (principal === undefined) return unavailable('the registering principal is not issued')
    const at = await host.tenant(tenantText.value)
    if (at.kind === 'unregistered') return unavailable('the tenant has no domain')
    if (at.kind !== 'ready') return unavailable(at.diagnostic)
    return succeed({ host, at: at.tenant, principal, tenantText: tenantText.value })
  }

  const sessionRun = async (
    access: Access<unknown>,
    execution: AgentExecutionId,
  ): Promise<Outcome<Readonly<{ session: SessionId; run: string }>, Failure>> => {
    const who = sessionWorkOf(access.principal, access.tenant)
    if (who === undefined) return fail({ kind: 'denied', action: 'agent-cards' })
    const session = who.session as SessionId
    const snapshot = await input.readWork({ ...access, session })
    if (snapshot === undefined) return unavailable('the session is not readable')
    if ('failure' in snapshot)
      return unavailable(`the session read answered ${snapshot.failure.kind}`)
    const run = runOf(snapshot.ok, execution)
    if (run === undefined)
      return invalid('execution', 'the execution belongs to no run of its session')
    return succeed({ session, run })
  }

  const roundOf = async (
    access: Access<unknown>,
    execution: AgentExecutionId,
    at: RoundCards['round'],
    requests: readonly CardRequest[],
  ): Promise<Outcome<RoundCards, Failure>> => {
    const cards = roundCards(at.passage, requests)
    if ('failure' in cards) return invalid('requests', cards.failure)
    const located = await sessionRun(access, execution)
    if ('failure' in located) return located
    const seated = await seat(access.tenant)
    if ('failure' in seated) return seated
    const audience = input.audience()
    if (audience === undefined) return unavailable('no audience of HITL cards is installed')
    return succeed({
      host: seated.ok.host,
      at: seated.ok.at,
      principal: seated.ok.principal,
      tenant: access.tenant,
      tenantText: seated.ok.tenantText,
      key: roundKey(execution, at.passage, at.round),
      round: at,
      cards: cards.ok,
      work: located.ok,
      audience,
    })
  }

  const requestOf = async (
    at: At,
    principal: ActingForTenantPrincipal,
    card: CardRef,
  ): Promise<Outcome<RequestSnapshot, Failure>> => {
    const read = await at.application.getRequest(principal, {
      protocol: 'hitl/1',
      requestRef: card.request,
    })
    return read.kind === 'found'
      ? succeed(read.request)
      : unavailable(`the HITL request read answered ${read.kind}`)
  }

  const takeOver = async (
    at: At,
    principal: ActingForTenantPrincipal,
    request: RequestSnapshot,
    card: Extract<Card, { kind: 'decided' }>,
  ): Promise<Outcome<null, Failure>> => {
    const waitRef = request.origin.wait
    const key = waitRef.waitId.replace(/^round\//, '')
    const operationOf = (step: string) =>
      OperationRefSchema.parse({
        tenantRef: request.ref.tenantRef,
        actorRef: standingPrincipalRef(principal),
        operationId: roundOperation(key, step),
      })
    const bound = await at.application.bindReceiver(principal, {
      protocol: 'hitl/1',
      waitRef,
      operation: operationOf('bind'),
      expectedGeneration: ReceiverGenerationSchema.parse(UNBOUND_GENERATION),
      instanceId: RECEIVER_INSTANCE,
      implementationRef: ADOPTION,
    })
    if (bound.kind !== 'bound')
      return unavailable(`the HITL receiver binding answered ${bound.kind}`)
    const operation = operationOf(`consume/${card.ref.cardId}`)
    const consumed = await at.application.consumeDecision(principal, {
      protocol: 'hitl/1',
      waitRef,
      operation,
      receiverGeneration: bound.receiverGeneration,
      decisionRef: card.decision.ref,
      consumeOperationId: operation.operationId,
    })
    if (consumed.kind !== 'accepted')
      return unavailable(`the HITL consumption answered ${consumed.kind}`)
    const acknowledged = await at.application.acknowledgeDelivery(principal, {
      protocol: 'hitl/1',
      operation: operationOf(`acknowledge/${card.ref.cardId}`),
      consumerReceipt: consumed.receipt,
    })
    return acknowledged.kind === 'acknowledged'
      ? succeed(null)
      : unavailable(`the HITL delivery acknowledgement answered ${acknowledged.kind}`)
  }

  const present: DecisionCards<unknown>['present'] = async request => {
    const round = await roundOf(request, request.advance.execution, request, request.requests)
    return 'failure' in round ? round : presentRound(round.ok)
  }

  const lookup: DecisionCards<unknown>['lookup'] = async request => {
    const round = await roundOf(request, request.execution, request, request.requests)
    return 'failure' in round ? round : lookUpRound(round.ok)
  }

  const read: DecisionCards<unknown>['read'] = async request => {
    const tenantText = tenantCodec.encode(request.tenant)
    if (!tenantText.ok) return invalid('tenant', 'not-a-tenant')
    const ref = cardRefOf(request.card, tenantText.value)
    if (ref === null) return invalid('card', 'not a card of this provider')
    const seated = await seat(request.tenant)
    if ('failure' in seated) return seated
    const { at, principal } = seated.ok
    const found = await requestOf(at, principal, ref)
    if ('failure' in found) return found
    const card = found.ok.cards.find(item => item.ref.cardId === ref.cardId)
    if (card === undefined) return invalid('card', 'the HITL request has no such card')
    if (card.kind === 'decided' && card.delivery.kind === 'pending') {
      const taken = await takeOver(at, principal, found.ok, card)
      if ('failure' in taken) return taken
    }
    return succeed(replyOf(card))
  }

  const invalidate: DecisionCards<unknown>['invalidate'] = async request => {
    const tenantText = tenantCodec.encode(request.tenant)
    if (!tenantText.ok) return invalid('tenant', 'not-a-tenant')
    const refs: CardRef[] = []
    for (const card of request.cards) {
      const ref = cardRefOf(card, tenantText.value)
      if (ref === null) return invalid('cards', 'not a card of this provider')
      refs.push(ref)
    }
    const [first] = refs
    const [shown] = request.cards
    if (first === undefined || shown === undefined)
      return invalid('cards', 'the round names no card')
    const seated = await seat(request.tenant)
    if ('failure' in seated) return seated
    const { at, principal } = seated.ok
    const key = roundKey(request.execution, request.passage, request.round)
    const command = InvalidateWaitSchema.safeParse({
      protocol: 'hitl/1',
      operation: {
        tenantRef: tenantText.value,
        actorRef: standingPrincipalRef(principal),
        operationId: roundOperation(key, `invalidate/${digestOf([request.operation])}`),
      },
      waitRef: roundWait(key, HITL_DESTINATION, handOverOf(shown)),
      terminalEvidenceRef: `agent-terminal/${digestOf([JSON.stringify(request.reason)])}`,
      reason: 'origin-terminal',
    })
    if (!command.success) return invalid('operation', 'the round does not form a HITL invalidation')
    const answer = await at.application.invalidateWait(principal, command.data)
    switch (answer.kind) {
      case 'invalidated':
        break
      case 'unknown':
        return fail({ kind: 'commit-unknown', operation: request.operation })
      default:
        return unavailable(`the HITL invalidation answered ${answer.kind}`)
    }
    const found = await requestOf(at, principal, first)
    if ('failure' in found) return found
    const known = new Map(found.ok.cards.map(card => [card.ref.cardId, card]))
    if (
      refs.length !== known.size ||
      refs.some(ref => ref.request.requestId !== first.request.requestId || !known.has(ref.cardId))
    )
      return fail({ kind: 'conflict', operation: request.operation })
    const results = []
    for (const [index, ref] of refs.entries()) {
      const card = known.get(ref.cardId)
      const reply = card === undefined ? undefined : replyOf(card)
      if (reply === undefined || reply.kind === 'pending')
        return unavailable('a card of the round still waits after the invalidation')
      results.push({ card: request.cards[index] as DurableEvidence, reply })
    }
    return succeed(results)
  }

  return { present, lookup, read, invalidate, changes: cardChanges(input.host) }
}

function cardChanges(hostOf: AgentCardsInput['host']): DecisionCards<unknown>['changes'] {
  return async function* (request) {
    const host = hostOf()
    const tenantText = tenantCodec.encode(request.tenant)
    if (host === null || !tenantText.ok) return
    let heard = false
    let ended = request.signal.aborted
    let wake = (): void => {}
    const end = () => {
      ended = true
      wake()
    }
    const stop = host.changes.subscribe(tenantText.value, {
      changed: () => {
        heard = true
        wake()
      },
      closed: end,
    })
    request.signal.addEventListener('abort', end, { once: true })
    try {
      while (!ended)
        if (heard) {
          heard = false
          yield
        } else
          await new Promise<void>(resolve => {
            wake = resolve
          })
    } finally {
      request.signal.removeEventListener('abort', end)
      stop()
    }
  }
}
