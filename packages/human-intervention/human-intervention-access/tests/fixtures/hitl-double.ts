import { createHash } from 'node:crypto'
import {
  CardSchema,
  OriginSchema,
  planForm,
  type CommandResult,
  type Decision,
  type HitlConflict,
  type HitlReadFailure,
  type ListPool,
  type OperationInspection,
  type PoolItem,
  type SubmitReply,
} from '@omne-harness/human-intervention'
import {
  inProcessPrincipalAuthority,
  standingPrincipalRef,
  type ActingForTenantPrincipal,
} from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { HitlEntryIssue, HitlEntryPrincipals, HitlFaces } from '../../src/ports.ts'

export const HITL_LOCATION = 'hitl-location-1'

type Call = Readonly<{ method: string; principal: ActingForTenantPrincipal; input: unknown }>
type Failure = HitlReadFailure | HitlConflict
type Submitted = Readonly<{
  digest: string
  result: Exclude<CommandResult<'submitReply'>, { kind: 'unknown' }>
}>

function digestOf(command: SubmitReply): string {
  const { cardRef, expectedRevision, reply } = command
  return createHash('sha256')
    .update(JSON.stringify({ cardRef, expectedRevision, reply }))
    .digest('hex')
}

export type HitlDouble = Readonly<{
  faces: HitlFaces
  calls: Call[]
  addCard(
    input: Readonly<{
      tenant: TenantId
      cardId: string
      sessionRef?: string
      readers: readonly string[]
      question?: Readonly<Record<string, unknown>>
      askedAt?: string
    }>,
  ): PoolItem
  /** From now on a submission to this card finds its wait closed for this reason. */
  invalidate(cardId: string, reason: string): void
  failNext(
    method:
      | 'listPool'
      | 'getCard'
      | 'submitReply'
      | 'submitForm'
      | 'getOperation'
      | 'bindSubmitReply',
    failure: Injected | 'throw',
  ): void
}>

type Injected = Failure | Readonly<{ kind: 'unknown' }> | Readonly<{ kind: 'held-by-register' }>

function tenantText(tenant: TenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('fixture tenant did not encode')
  return encoded.value
}

export function createHitlDouble(): HitlDouble {
  const calls: Call[] = []
  const cards: { item: PoolItem; readers: readonly string[] }[] = []
  const failures = new Map<string, Injected | 'throw'>()
  const submitted = new Map<string, Submitted>()
  const decisions = new Map<string, Decision>()
  const invalidated = new Map<string, string>()
  const readable = (principal: ActingForTenantPrincipal, readers: readonly string[]) =>
    readers.includes(standingPrincipalRef(principal))
  const injected = (method: string): Injected | undefined => {
    const failure = failures.get(method)
    failures.delete(method)
    if (failure === 'throw') throw new Error(`${method} exploded`)
    return failure
  }
  const keyOf = (ref: SubmitReply['cardRef']) =>
    `${ref.request.tenantRef}/${ref.request.requestId}/${ref.cardId}`
  const cardOf = (principal: ActingForTenantPrincipal, ref: SubmitReply['cardRef']) =>
    cards.find(
      entry => keyOf(entry.item.card.ref) === keyOf(ref) && readable(principal, entry.readers),
    )
  // One decision per card and one result per operation, as the application keeps them.
  function decide(principal: ActingForTenantPrincipal, command: SubmitReply): Submitted['result'] {
    const operationRef = command.operation
    const digest = digestOf(command)
    const earlier = submitted.get(operationRef.operationId)
    if (earlier !== undefined)
      return earlier.digest === digest
        ? earlier.result
        : { kind: 'conflict', reason: 'input-digest', operationRef }
    if (cardOf(principal, command.cardRef) === undefined)
      return { kind: 'denied', reason: 'request-access', operationRef }
    const key = keyOf(command.cardRef)
    const before = decisions.get(key)
    const closed = invalidated.get(command.cardRef.cardId)
    let result: Submitted['result']
    if (before !== undefined) result = { kind: 'already-decided', decision: before, operationRef }
    else if (closed !== undefined) result = { kind: 'invalidated', reason: closed, operationRef }
    else {
      const decision = {
        ref: { card: command.cardRef, decisionId: `decision-${key}`, submission: operationRef },
        reply: command.reply,
        basisRef: 'basis-1',
        commitReceipt: 'commit-1',
      } as Decision
      decisions.set(key, decision)
      const found = cards.find(entry => keyOf(entry.item.card.ref) === key)
      if (found !== undefined)
        found.item = {
          ...found.item,
          card: CardSchema.parse({
            ...found.item.card,
            kind: 'decided',
            revision: '1',
            decision,
            delivery: { kind: 'pending' },
          }),
        }
      result = {
        kind: 'decided',
        decisionRef: decision.ref,
        revision: '1',
        delivery: 'pending',
        operationRef,
      } as Submitted['result']
    }
    submitted.set(operationRef.operationId, { digest, result })
    return result
  }
  const faces: HitlFaces = {
    queries: {
      async listPool(principal, query: ListPool) {
        calls.push({ method: 'listPool', principal, input: query })
        const failure = injected('listPool')
        if (failure !== undefined) return failure as Failure
        const items = cards
          .filter(
            card =>
              card.item.card.ref.request.tenantRef === query.tenantRef &&
              readable(principal, card.readers) &&
              (query.filter.sessionRef === undefined ||
                card.item.origin.sessionRef === query.filter.sessionRef),
          )
          .map(card => card.item)
        return {
          kind: 'page',
          items,
          next: null,
          snapshotRef: 'snapshot-1',
          completeness: 'complete',
        }
      },
      async getCard(principal, query) {
        calls.push({ method: 'getCard', principal, input: query })
        const failure = injected('getCard')
        if (failure !== undefined) return failure as HitlReadFailure
        const found = cards.find(
          card =>
            card.item.card.ref.request.tenantRef === query.cardRef.request.tenantRef &&
            card.item.card.ref.request.requestId === query.cardRef.request.requestId &&
            card.item.card.ref.cardId === query.cardRef.cardId,
        )
        return found !== undefined && readable(principal, found.readers)
          ? { kind: 'found', item: found.item }
          : { kind: 'denied', reason: 'request-access' }
      },
      async getOperation(principal, query): Promise<OperationInspection> {
        calls.push({ method: 'getOperation', principal, input: query })
        const failure = injected('getOperation')
        if (failure?.kind === 'held-by-register')
          return {
            kind: 'committed',
            operationRef: query.operationRef,
            method: 'registerRequest',
            inputDigest: query.inputDigest,
            commitReceipt: 'receipt-1',
          } as unknown as OperationInspection
        if (failure !== undefined)
          return failure.kind === 'unknown'
            ? { kind: 'unknown', operationRef: query.operationRef }
            : (failure as HitlReadFailure)
        const found = submitted.get(query.operationRef.operationId)
        if (found === undefined)
          return { kind: 'not-committed', operationRef: query.operationRef, sealReceipt: 'seal-1' }
        if (found.digest !== query.inputDigest)
          return { kind: 'conflict', operationRef: query.operationRef, reason: 'input-digest' }
        return {
          kind: 'committed',
          operationRef: query.operationRef,
          method: 'submitReply',
          inputDigest: found.digest,
          result: found.result,
          commitReceipt: 'receipt-1',
        }
      },
    },
    commands: {
      async submitReply(principal, command) {
        calls.push({ method: 'submitReply', principal, input: command })
        const operationRef = command.operation
        const failure = injected('submitReply')
        if (failure !== undefined)
          return { ...failure, operationRef } as CommandResult<'submitReply'>
        return decide(principal, command)
      },
    },
    forms: {
      async submitForm(principal, command) {
        calls.push({ method: 'submitForm', principal, input: command })
        const { fields, secretFields, remember, ...head } = command
        const failure = injected('submitForm')
        if (failure !== undefined)
          return { ...failure, operationRef: head.operation } as CommandResult<'submitReply'>
        const card = cardOf(principal, head.cardRef)
        if (card === undefined)
          return { kind: 'denied', reason: 'request-access', operationRef: head.operation }
        const plan = planForm(card.item.card.question, { fields, secretFields, remember })
        return plan.kind === 'planned'
          ? decide(principal, { ...head, reply: plan.reply })
          : { kind: 'invalid-input', reason: plan.reason, operationRef: head.operation }
      },
    },
    bindSubmitReply(command) {
      calls.push({ method: 'bindSubmitReply', principal: undefined as never, input: command })
      injected('bindSubmitReply')
      return { operationRef: command.operation, inputDigest: digestOf(command) }
    },
  }
  return {
    faces,
    calls,
    addCard({ tenant, cardId, sessionRef, readers, question, askedAt }) {
      const tenantRef = tenantText(tenant)
      const item: PoolItem = {
        card: CardSchema.parse({
          ref: { request: { tenantRef, requestId: `request-${cardId}` }, cardId },
          revision: '0',
          question: {
            cardId,
            title: '要删除这些文件吗',
            description: '工具要删除 3 个文件',
            declineConsequence: '跳过时工具不执行',
            kind: 'question',
            options: [{ id: 'yes', label: '删除', description: '删除这 3 个文件' }],
            ...question,
          },
          kind: 'pending',
        }),
        origin: OriginSchema.parse({
          kind: 'tool',
          originRef: 'origin-secret',
          wait: { owner: 'tool', waitId: 'wait-1', incarnation: '1', destination: 'dest-secret' },
          positionRef: 'position-secret',
          adoptionRef: 'adoption-secret',
          toolCallRef: 'call-1',
          ...(sessionRef === undefined ? {} : { sessionRef, runRef: 'run-1' }),
        }),
        displayContext: '会话里的一次工具调用',
        ...(askedAt === undefined ? {} : { askedAt }),
      }
      cards.push({ item, readers })
      return item
    },
    invalidate(cardId, reason) {
      invalidated.set(cardId, reason)
    },
    failNext(method, failure) {
      failures.set(method, failure)
    },
  }
}

export type EntryPrincipalsDouble = Readonly<{
  holder: HitlEntryPrincipals
  inputs: string[][]
  refOf(tenant: TenantId): string
  next(behaviour: HolderBehaviour, other?: TenantId): void
}>

export type HolderBehaviour =
  | 'refuse'
  | 'throw'
  | 'other-tenant'
  | 'other-component'
  | 'other-work-owner'
  | 'other-work'
  | 'not-acting'
  | 'actor-not-system'
  | 'no-principal'

export function createEntryPrincipalsDouble(): EntryPrincipalsDouble {
  const { issuer } = inProcessPrincipalAuthority()
  const system = issuer.issueSystem({ component: 'server-entry' })
  if ('failure' in system) throw new Error('fixture system principal was not issued')
  const elsewhere = issuer.issueSystem({ component: 'another-entry' })
  if ('failure' in elsewhere) throw new Error('fixture system principal was not issued')
  const issue = (
    tenant: TenantId,
    actor = system.ok,
    work = { owner: 'harness.hitl', work: 'cards' },
  ): ActingForTenantPrincipal => {
    const issued = issuer.issueActingForTenant({ actor, tenant, work })
    if ('failure' in issued) throw new Error('fixture entry principal was not issued')
    return issued.ok
  }
  const deviant = (kind: HolderBehaviour, tenant: TenantId): unknown => {
    if (kind === 'other-component') return issue(tenant, elsewhere.ok)
    if (kind === 'other-work-owner')
      return issue(tenant, system.ok, { owner: 'harness.other', work: 'cards' })
    if (kind === 'other-work')
      return issue(tenant, system.ok, { owner: 'harness.hitl', work: 'drafts' })
    if (kind === 'not-acting') return { ...issue(tenant), kind: 'system' }
    if (kind === 'actor-not-system')
      return { ...issue(tenant), actor: { ...system.ok, kind: 'acting-for-tenant' } }
    return undefined
  }
  const inputs: string[][] = []
  let behaviour: Readonly<{ kind: HolderBehaviour; other?: TenantId }> | undefined
  return {
    inputs,
    holder: {
      async issue(input): Promise<HitlEntryIssue> {
        inputs.push(Object.keys(input).sort())
        const current = behaviour
        behaviour = undefined
        if (current?.kind === 'throw') throw new Error('holder exploded')
        if (current?.kind === 'refuse') return { kind: 'refused' }
        if (current?.kind === 'other-tenant' && current.other !== undefined)
          return { kind: 'issued', principal: issue(current.other) }
        if (current !== undefined)
          return {
            kind: 'issued',
            principal: deviant(current.kind, input.tenant),
          } as HitlEntryIssue
        return { kind: 'issued', principal: issue(input.tenant) }
      },
    },
    refOf: tenant => standingPrincipalRef(issue(tenant)),
    next(kind, other) {
      behaviour = { kind, ...(other === undefined ? {} : { other }) }
    },
  }
}
