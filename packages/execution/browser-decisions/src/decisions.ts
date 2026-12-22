import { createHash, randomUUID } from 'node:crypto'
import type { BrowserDecisionOracle } from '@omne-harness/browser'
import type { OutlineItem } from '@omne-harness/browser-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  decisionAnswersOf,
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
  type Adoption,
  type ConsumerRef,
  type DecisionAnswer,
  type DecisionAsk,
  type DurableEvidence,
  type ModelCallId,
  type ModelRuntime,
  type ResultPart,
  type ResultVersion,
  type Settlement,
} from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'

export const BROWSER_DECISIONS_CONSUMER = '@omne-harness/browser-decisions'
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
export const BROWSER_DECISIONS_SOURCE: Adoption = Object.freeze({
  owner: BROWSER_DECISIONS_CONSUMER,
  name: 'rerank-request',
  revision: '1',
  digest: sha256(`${BROWSER_DECISIONS_CONSUMER}:rerank-request/1`),
})
const MAX_CANDIDATES = 32
const MAX_PAGES = 64
const LET_GO_DEADLINES = 10

export type BrowserDecisionPolicy = Readonly<{ model: string; pollMs: number; deadlineMs: number }>

export type BrowserDecisionWork<P> = Readonly<{ tenant: TenantId; session: string; principal: P }>

export type BrowserDecisionPorts<P> = Readonly<{
  model(): Pick<ModelRuntime<P>, 'calls' | 'consumption'> | undefined
  preparation(): ModelDecisionPreparation<P> | undefined
  /** The work a scope of this tenant's browser belongs to; undefined: no session owns it now and no call is made. */
  workOf(scope: string): Promise<BrowserDecisionWork<P> | undefined>
  policy: BrowserDecisionPolicy
  now(): number
  wait(ms: number): Promise<void>
}>

type Access<P> = Readonly<{ principal: P; tenant: TenantId }>
type Rerank = Parameters<NonNullable<BrowserDecisionOracle['rerank']>>[0]

function value<T>(decoded: { ok: T } | { failure: unknown }): T {
  if ('failure' in decoded) throw new TypeError('a derived identity of a rerank call is invalid')
  return decoded.ok
}

/** One call per asking: the session's work at a fresh position, so its cost counts toward that session. */
function identitiesOf(work: BrowserDecisionWork<unknown>) {
  const position = randomUUID().replaceAll('-', '')
  const key = sha256(`${work.session}/${position}`).slice(0, 40)
  const call = value(decodeModelCallId(`mcall_browser_${key}`))
  const operation = (stage: string) => value(decodeModelOperationId(`mop_browser_${key}_${stage}`))
  const consumer: ConsumerRef = {
    owner: BROWSER_DECISIONS_CONSUMER,
    work: work.session,
    position,
    purpose: 'rerank',
  }
  const tenant = work.tenant
  const reference = value(encodeModelInvocationRef({ tenant, call, admission: operation('admit') }))
  return { call, operation, consumer, reference }
}

export function rerankCompletion(call: ModelCallId, result: ResultVersion): DurableEvidence {
  return {
    owner: BROWSER_DECISIONS_CONSUMER,
    record: call,
    revision: '1',
    digest: sha256(`${call}/${result}`),
  }
}

type Handoff = Readonly<{
  call: ModelCallId
  result: ResultVersion
  consumer: ConsumerRef
  evidence: Readonly<{ kind: string; completion?: DurableEvidence }>
}>

export function verifyRerankHandoff(given: Handoff): DurableEvidence | null {
  const { completion } = given.evidence
  if (given.consumer.owner !== BROWSER_DECISIONS_CONSUMER || given.evidence.kind !== 'processed')
    return null
  const expected = rerankCompletion(given.call, given.result)
  return completion !== undefined && JSON.stringify(completion) === JSON.stringify(expected)
    ? completion
    : null
}

/** The candidates as the choices of one question, each under an id the page cannot make up, and a choice for none. */
export function rerankAsk({ query, role, candidates }: Rerank) {
  const refById = new Map<string, string>()
  const criteria: Record<string, string> = {}
  const items = candidates.slice(0, MAX_CANDIDATES).map((candidate: OutlineItem, index) => {
    const id = `e${String(index + 1)}`
    refById.set(id, candidate.ref)
    criteria[id] = `${candidate.role}: ${candidate.name}`
    return { id, role: candidate.role, name: candidate.name }
  })
  criteria['none'] = 'None matches the query'
  const ask: DecisionAsk = {
    state: {
      task: 'Select the best matching web UI element for the user query.',
      query,
      preferred_role: role ?? 'any',
      candidates: items,
    },
    questions: {
      best: {
        type: 'choice',
        instructions: `Select the candidate element id that best matches query "${query}".`,
        criteria,
      },
    },
  }
  return { ask, refById }
}

export function rankedRefs(
  answer: DecisionAnswer | undefined,
  refById: ReadonlyMap<string, string>,
  limit: number,
): readonly string[] | null {
  if (answer?.type !== 'choice') return null
  const ids =
    answer.probabilities === undefined
      ? [answer.choice]
      : Object.entries(answer.probabilities)
          .toSorted((a, b) => b[1] - a[1])
          .map(([id]) => id)
  return ids
    .filter(id => id !== 'none')
    .slice(0, Math.max(1, limit))
    .flatMap(id => refById.get(id) ?? [])
}

export function createBrowserDecisions<P>(
  ports: BrowserDecisionPorts<P>,
): Required<BrowserDecisionOracle> {
  type Model = NonNullable<ReturnType<BrowserDecisionPorts<P>['model']>>
  type Ids = ReturnType<typeof identitiesOf>

  async function admitted(model: Model, access: Access<P>, ids: Ids, ask: DecisionAsk) {
    const preparation = ports.preparation()
    if (preparation === undefined) return false
    const prepared = await preparation.prepare({
      ...access,
      model: ports.policy.model,
      ask,
      source: BROWSER_DECISIONS_SOURCE,
    })
    if ('failure' in prepared) return false
    const request = prepared.ok
    const call = ids.call
    const operation = ids.operation('admit')
    const admission = await model.calls.admit({
      ...access,
      call,
      operation,
      request,
      consumer: ids.consumer,
    })
    return 'ok' in admission
  }

  /** Looks at the call until it has settled; null once Model cannot say or the deadline passed. */
  async function settled(model: Model, access: Access<P>, ids: Ids, until: number) {
    for (;;) {
      const known = await model.calls.inspect({ ...access, reference: ids.reference })
      if ('failure' in known || known.ok.kind === 'not-accepted') return null
      if (known.ok.state.phase === 'settled') return known.ok.state.settlement
      if (ports.now() >= until) return null
      await ports.wait(ports.policy.pollMs)
    }
  }

  async function read(model: Model, access: Access<P>, ids: Ids, settlement: Settlement) {
    const opened = await model.consumption.beginRead({
      ...access,
      reference: ids.reference,
      operation: ids.operation('read'),
      result: settlement.version,
    })
    if ('failure' in opened || opened.ok.kind === 'acknowledged') return null
    const { read: lease } = opened.ok
    const scope = { ...access, call: ids.call }
    const parts: ResultPart[] = []
    try {
      let state = opened.ok.value
      for (let pages = 0; state.kind === 'reading' && pages < MAX_PAGES; pages += 1) {
        parts.push(...state.page.parts)
        if (state.page.next === null) return parts
        const next = await model.consumption.readNext({
          ...scope,
          read: lease,
          after: state.page.next,
        })
        if ('failure' in next) return null
        state = next.ok
      }
      return null
    } finally {
      await model.consumption.closeRead({ ...scope, read: lease })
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
      evidence: { kind: 'processed', completion: rerankCompletion(ids.call, settlement.version) },
    })
    return parts === null ? null : decisionAnswersOf(parts)
  }

  /** A call let go at the deadline is cancelled; once it settles, its result is acknowledged so its place in the share is given back. */
  async function letGo(model: Model, access: Access<P>, ids: Ids) {
    await model.calls.cancel({ ...access, call: ids.call, operation: ids.operation('cancel') })
    const until = ports.now() + ports.policy.deadlineMs * LET_GO_DEADLINES
    const settlement = await settled(model, access, ids, until)
    if (settlement !== null) await answersOf(model, access, ids, settlement)
  }

  return {
    async rerank(input) {
      if (input.candidates.length < 2) return null
      const model = ports.model()
      const work = model === undefined ? undefined : await ports.workOf(input.scope)
      if (model === undefined || work === undefined) return null
      const access = { principal: work.principal, tenant: work.tenant }
      const ids = identitiesOf(work)
      const { ask, refById } = rerankAsk(input)
      if (!(await admitted(model, access, ids, ask))) return null
      const settlement = await settled(model, access, ids, ports.now() + ports.policy.deadlineMs)
      if (settlement === null) {
        void letGo(model, access, ids).catch(() => undefined)
        return null
      }
      const answers = await answersOf(model, access, ids, settlement)
      return rankedRefs(answers?.['best'], refById, input.limit)
    },
  }
}
