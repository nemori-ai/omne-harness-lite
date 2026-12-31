import { createHash, randomUUID } from 'node:crypto'
import type { Asked, GuardianPorts, Reply } from '@omne-harness/guardian'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decisionAnswersOf,
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
  type Adoption,
  type ConsumerRef,
  type DecisionAsk,
  type DurableEvidence,
  type ModelCallId,
  type ModelRuntime,
  type ResultPart,
  type ResultVersion,
  type Settlement,
  type Termination,
} from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'

export const GUARDIAN_DECISIONS_CONSUMER = '@omne-harness/guardian-decisions'
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
const SOURCE: Adoption = Object.freeze({
  owner: GUARDIAN_DECISIONS_CONSUMER,
  name: 'review-request',
  revision: '1',
  digest: sha256(`${GUARDIAN_DECISIONS_CONSUMER}:review-request/1`),
})

export type DecisionPorts<P> = Readonly<{
  /** Asked for on every call: absent while Model is away. */
  model(): Pick<ModelRuntime<P>, 'calls' | 'consumption'> | undefined
  preparation(): ModelDecisionPreparation<P> | undefined
  /** As whom Model is called for the work of this session. */
  principalOf(tenant: TenantId, session: string): Promise<P | undefined>
  pollMs: number
  wait(ms: number): Promise<void>
}>

function value<T>(decoded: { ok: T } | { failure: unknown }): T {
  if ('failure' in decoded) throw new TypeError('a derived identity of a decision call is invalid')
  return decoded.ok
}

/** Derived from the review and which try of it this is, so that asking again finds the same call. */
function identitiesOf(tenant: TenantId, { at, review, attempt }: Asked) {
  const key = sha256(`${at.tenant}/${review}/${attempt}`).slice(0, 40)
  const call = value(decodeModelCallId(`mcall_guardian_${key}`))
  const operation = (stage: string) => value(decodeModelOperationId(`mop_guardian_${key}_${stage}`))
  const consumer: ConsumerRef = {
    owner: GUARDIAN_DECISIONS_CONSUMER,
    work: at.session,
    position: `${review}/${attempt}`,
    purpose: 'review',
  }
  const reference = value(encodeModelInvocationRef({ tenant, call, admission: operation('admit') }))
  return { call, operation, consumer, reference }
}

/** The proof that a settled answer was kept with its review. */
const completionOf = (call: ModelCallId, result: ResultVersion): DurableEvidence => ({
  owner: GUARDIAN_DECISIONS_CONSUMER,
  record: call,
  revision: '1',
  digest: sha256(`${call}/${result}`),
})

export function verifyReviewHandoff(
  given: Readonly<{
    call: ModelCallId
    result: ResultVersion
    consumer: ConsumerRef
    evidence: Readonly<{ kind: string; completion?: DurableEvidence }>
  }>,
): DurableEvidence | null {
  const { completion } = given.evidence
  if (given.consumer.owner !== GUARDIAN_DECISIONS_CONSUMER || given.evidence.kind !== 'processed')
    return null
  const expected = completionOf(given.call, given.result)
  return JSON.stringify(completion) === JSON.stringify(expected) ? expected : null
}

const SILENT: Reply = { kind: 'silent' }
const UNKNOWN: Reply = { kind: 'unknown' }
const NO_ROUTE: Reply = { kind: 'no-route' }
/** The gateway has none of the routes the record names. */
const NOT_FOUND = '404'
const PAGES = 64
const endedAs = (termination: Exclude<Termination, { kind: 'completed' }>): Reply =>
  termination.kind === 'failed' && String(termination.fault.upstreamStatus) === NOT_FOUND
    ? NO_ROUTE
    : SILENT

export function createReviewDecisions<P>(ports: DecisionPorts<P>): GuardianPorts['decisions'] {
  type Model = NonNullable<ReturnType<DecisionPorts<P>['model']>>
  type Ids = ReturnType<typeof identitiesOf>
  type Access = Readonly<{ principal: P; tenant: TenantId }>

  async function admitted(model: Model, access: Access, ids: Ids, asked: Asked) {
    const preparation = ports.preparation()
    if (preparation === undefined) return 'no-room'
    const ask = { state: asked.state, questions: asked.questions } as DecisionAsk
    const prepared = await preparation.prepare({
      ...access,
      model: asked.model,
      ask,
      source: SOURCE,
    })
    if ('failure' in prepared)
      return prepared.failure.kind === 'unavailable' ? 'no-room' : 'no-route'
    const admission = await model.calls.admit({
      ...access,
      call: ids.call,
      operation: ids.operation('admit'),
      request: prepared.ok,
      consumer: ids.consumer,
    })
    if ('ok' in admission) return 'taken'
    return admission.failure.kind === 'unavailable' ? 'no-room' : 'no-route'
  }

  async function settled(
    model: Model,
    access: Access,
    ids: Ids,
    asked: Asked,
    signal: AbortSignal,
  ): Promise<Settlement | Reply> {
    for (;;) {
      const known = await model.calls.inspect({ ...access, reference: ids.reference })
      if ('failure' in known) return UNKNOWN
      if (known.ok.kind === 'not-accepted') {
        if (signal.aborted) return SILENT
        if ((await admitted(model, access, ids, asked)) === 'no-route') return NO_ROUTE
      } else if (known.ok.state.phase === 'settled') return known.ok.state.settlement
      else if (signal.aborted) {
        const operation = ids.operation('cancel')
        await model.calls.cancel({ ...access, call: ids.call, operation })
        return UNKNOWN
      }
      await ports.wait(ports.pollMs)
    }
  }

  async function partsOf(model: Model, access: Access, ids: Ids, settlement: Settlement) {
    const operation = ids.operation(`read_${randomUUID().replaceAll('-', '')}`)
    const opened = await model.consumption.beginRead({
      ...access,
      reference: ids.reference,
      operation,
      result: settlement.version,
    })
    if ('failure' in opened || opened.ok.kind === 'acknowledged') return null
    const { read } = opened.ok
    const at = { ...access, call: ids.call, read }
    const parts: ResultPart[] = []
    try {
      let state = opened.ok.value
      for (let page = 1; state.kind === 'reading' && page <= PAGES; page += 1) {
        parts.push(...state.page.parts)
        if (state.page.next === null) return parts
        const next = await model.consumption.readNext({ ...at, after: state.page.next })
        if ('failure' in next) return null
        state = next.ok
      }
      return null
    } finally {
      await model.consumption.closeRead(at)
    }
  }

  return {
    async ask(asked, signal) {
      const tenant = tenantCodec.parse(asked.at.tenant)
      const model = ports.model()
      if (!tenant.ok || model === undefined) return SILENT
      const principal = await ports.principalOf(tenant.value, asked.at.session)
      if (principal === undefined) return SILENT
      const access = { principal, tenant: tenant.value }
      const ids = identitiesOf(tenant.value, asked)
      const settlement = await settled(model, access, ids, asked, signal)
      if ('kind' in settlement) return settlement
      const { termination, version } = settlement
      const taken = async () => {
        await model.consumption.acknowledge({
          ...access,
          call: ids.call,
          operation: ids.operation('acknowledge'),
          result: version,
          evidence: { kind: 'processed', completion: completionOf(ids.call, version) },
        })
      }
      if (termination.kind !== 'completed') {
        await taken()
        return endedAs(termination)
      }
      const parts = await partsOf(model, access, ids, settlement)
      return { kind: 'answered', answers: parts === null ? null : decisionAnswersOf(parts), taken }
    },
  }
}
