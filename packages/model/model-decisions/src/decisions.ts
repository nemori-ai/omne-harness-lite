import { createHash, randomUUID } from 'node:crypto'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decisionAnswersOf,
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
  type Adoption,
  type ConsumerRef,
  type DecisionAnswers,
  type DecisionAsk,
  type DurableEvidence,
  type ModelCallId,
  type ModelRuntime,
  type ResultPart,
  type ResultVersion,
  type Settlement,
} from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'

const PAGES = 64
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export type DecisionConsumer = Readonly<{
  owner: string
  key: string
  purpose: string
  source: Adoption
}>

/** `request`: the name of what it asks; `revision` changes when what is asked changes its meaning. */
export function decisionConsumer(
  given: Readonly<{ owner: string; key: string; purpose: string }> &
    Readonly<{ request: string; revision: string }>,
): DecisionConsumer {
  const { owner, key, purpose, request: name, revision } = given
  const digest = sha256(`${owner}:${name}/${revision}`)
  return Object.freeze({
    owner,
    key,
    purpose,
    source: Object.freeze({ owner, name, revision, digest }),
  })
}

export type DecisionPolicy = Readonly<{
  pollMs: number
  deadlineMs: number
  /** How long a call past its deadline is still looked at, to take its result off Model. Absent: it is left to be found by asking again. */
  releaseMs?: number
}>

export type DecisionPorts<P> = Readonly<{
  /** Asked for on every call: absent while Model is away. */
  model(): Pick<ModelRuntime<P>, 'calls' | 'consumption'> | undefined
  preparation(): ModelDecisionPreparation<P> | undefined
  policy: DecisionPolicy
  now(): number
  wait(ms: number): Promise<void>
}>

type Access<P> = Readonly<{ principal: P; tenant: TenantId }>
/** One thing to decide. The same tenant, work and position is the same call. */
export type Deciding<P> = Access<P> &
  Readonly<{ work: string; position: string; model: string; ask: DecisionAsk }>

function value<T>(decoded: { ok: T } | { failure: unknown }): T {
  if ('failure' in decoded) throw new TypeError('a derived identity of a decision call is invalid')
  return decoded.ok
}

function identitiesOf<P>({ owner, key: name, purpose }: DecisionConsumer, input: Deciding<P>) {
  const { tenant, work, position } = input
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new TypeError('the tenant of a decision call has no text')
  const key = sha256(`${encoded.value}/${work}/${position}`).slice(0, 40)
  const call = value(decodeModelCallId(`mcall_${name}_${key}`))
  const operation = (stage: string) => value(decodeModelOperationId(`mop_${name}_${key}_${stage}`))
  const consumer: ConsumerRef = { owner, work, position, purpose }
  const reference = value(encodeModelInvocationRef({ tenant, call, admission: operation('admit') }))
  return { call, operation, consumer, reference }
}

export function decisionCompletion(
  { owner }: Pick<DecisionConsumer, 'owner'>,
  call: ModelCallId,
  result: ResultVersion,
): DurableEvidence {
  return { owner, record: call, revision: '1', digest: sha256(`${call}/${result}`) }
}

type Handoff = Readonly<{
  call: ModelCallId
  result: ResultVersion
  consumer: ConsumerRef
  evidence: Readonly<{ kind: string; completion?: DurableEvidence }>
}>

export function verifyDecisionHandoff(
  from: Pick<DecisionConsumer, 'owner'>,
  given: Handoff,
): DurableEvidence | null {
  const { completion } = given.evidence
  if (given.consumer.owner !== from.owner || given.evidence.kind !== 'processed') return null
  const expected = decisionCompletion(from, given.call, given.result)
  return completion !== undefined && JSON.stringify(completion) === JSON.stringify(expected)
    ? completion
    : null
}

/** Makes the decision calls of one consumer. Null: there is no answer, for whatever reason; nothing is left running or unread. */
export function createDecisionCalls<P>(
  from: DecisionConsumer,
  ports: DecisionPorts<P>,
): Readonly<{ decide(input: Deciding<P>): Promise<DecisionAnswers | null> }> {
  type Model = NonNullable<ReturnType<DecisionPorts<P>['model']>>
  type Ids = ReturnType<typeof identitiesOf>

  async function admitted(model: Model, access: Access<P>, ids: Ids, input: Deciding<P>) {
    const preparation = ports.preparation()
    if (preparation === undefined) return 'refused'
    const prepared = await preparation.prepare({
      ...access,
      model: input.model,
      ask: input.ask,
      source: from.source,
    })
    if ('failure' in prepared) return 'refused'
    const admission = await model.calls.admit({
      ...access,
      call: ids.call,
      operation: ids.operation('admit'),
      request: prepared.ok,
      consumer: ids.consumer,
    })
    if ('ok' in admission) return 'taken'
    return admission.failure.kind === 'unavailable' ? 'no-room' : 'refused'
  }

  /** Looks at the call until it has settled, offering it again while Model has no room for it; past the deadline it is cancelled and has no settlement. */
  async function settled(model: Model, access: Access<P>, ids: Ids, input: Deciding<P>) {
    const until = ports.now() + ports.policy.deadlineMs
    for (;;) {
      const known = await model.calls.inspect({ ...access, reference: ids.reference })
      if ('failure' in known) return null
      const offered =
        known.ok.kind === 'not-accepted' ? await admitted(model, access, ids, input) : 'taken'
      if (offered === 'refused') return null
      if (known.ok.kind !== 'not-accepted' && known.ok.state.phase === 'settled')
        return known.ok.state.settlement
      if (ports.now() >= until) {
        if (offered === 'taken') await letGo(model, access, ids)
        return null
      }
      await ports.wait(ports.policy.pollMs)
    }
  }

  async function read(model: Model, access: Access<P>, ids: Ids, settlement: Settlement) {
    const opened = await model.consumption.beginRead({
      ...access,
      reference: ids.reference,
      operation: ids.operation(`read_${randomUUID().replaceAll('-', '')}`),
      result: settlement.version,
    })
    if ('failure' in opened || opened.ok.kind === 'acknowledged') return null
    const { read: lease } = opened.ok
    const parts: ResultPart[] = []
    try {
      let state = opened.ok.value
      for (let pages = 0; state.kind === 'reading' && pages < PAGES; pages += 1) {
        parts.push(...state.page.parts)
        if (state.page.next === null) return parts
        const after = state.page.next
        const next = await model.consumption.readNext({
          ...access,
          call: ids.call,
          read: lease,
          after,
        })
        if ('failure' in next) return null
        state = next.ok
      }
      return null
    } finally {
      await model.consumption.closeRead({ ...access, call: ids.call, read: lease })
    }
  }

  async function answersOf(model: Model, access: Access<P>, ids: Ids, settlement: Settlement) {
    const completed = settlement.termination.kind === 'completed'
    const parts = completed ? await read(model, access, ids, settlement) : null
    await model.consumption.acknowledge({
      ...access,
      call: ids.call,
      operation: ids.operation('acknowledge'),
      result: settlement.version,
      evidence: {
        kind: 'processed',
        completion: decisionCompletion(from, ids.call, settlement.version),
      },
    })
    return parts === null ? null : decisionAnswersOf(parts)
  }

  async function letGo(model: Model, access: Access<P>, ids: Ids) {
    await model.calls.cancel({ ...access, call: ids.call, operation: ids.operation('cancel') })
    const { releaseMs, pollMs } = ports.policy
    if (releaseMs !== undefined)
      void release(model, access, ids, ports.now() + releaseMs, pollMs).catch(() => undefined)
  }

  async function release(model: Model, access: Access<P>, ids: Ids, until: number, pollMs: number) {
    while (ports.now() < until) {
      await ports.wait(pollMs)
      const known = await model.calls.inspect({ ...access, reference: ids.reference })
      if ('failure' in known || known.ok.kind === 'not-accepted') return
      if (known.ok.state.phase !== 'settled') continue
      await answersOf(model, access, ids, known.ok.state.settlement)
      return
    }
  }

  return {
    async decide(input) {
      const model = ports.model()
      if (model === undefined) return null
      const access = { principal: input.principal, tenant: input.tenant }
      const ids = identitiesOf(from, input)
      const settlement = await settled(model, access, ids, input)
      return settlement === null ? null : answersOf(model, access, ids, settlement)
    },
  }
}
