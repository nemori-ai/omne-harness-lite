import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import {
  decisionAnswersBlock,
  resolveModelInvocationRef,
  type DecisionAnswers,
  type DecisionsModelRequest,
  type FixedModelRequest,
  type ModelRuntime,
  type ResultPart,
  type Settlement,
} from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'
import { createBrowserDecisions } from '../src/index.ts'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
export const TENANT = tenant(organization.value, account.value)
export const PRINCIPAL = Object.freeze({ subject: 'the work of the session' })
export const SCOPE = 'scope-of-session-1'
export const MODEL = 'typesafe/jev-1.14'

export const CANDIDATES = [
  { ref: '1.1~0~1', role: 'button', name: 'Cancel', states: [] },
  { ref: '1.1~0~2', role: 'button', name: 'Save', states: [] },
]
export const rerank = (limit = 2) => ({
  scope: SCOPE,
  query: 'persist profile changes',
  role: 'button',
  candidates: CANDIDATES,
  limit,
})
export const RANKED: DecisionAnswers = {
  best: { type: 'choice', choice: 'e2', probabilities: { e1: 0.05, e2: 0.88, none: 0.07 } },
}

type Runtime = Pick<ModelRuntime<unknown>, 'calls' | 'consumption'>
type Asked<S extends keyof Runtime, K extends keyof Runtime[S]> = Runtime[S][K] extends (
  input: infer I,
  ...rest: never[]
) => unknown
  ? I
  : never
type Call = {
  request: FixedModelRequest
  consumer: unknown
  /** How many more looks it takes to settle; null: it never does on its own. */
  looks: number | null
  termination: Settlement['termination']
  pages: ResultPart[][]
  acknowledged: { result: unknown; evidence: unknown }[]
  cancelled: boolean
}
export const sealed = (answers: DecisionAnswers): ResultPart[] => [
  { kind: 'sealed', block: decisionAnswersBlock(answers), trims: [] },
]
const AWAY = { failure: { kind: 'unavailable', dependency: 'test', diagnostic: 'away' } } as const
/** A reference finds a call only under the operation that admitted it, as Model's does. */
const callOf = (reference: unknown, admissions: ReadonlyMap<string, string>): string => {
  const parts = resolveModelInvocationRef(reference, TENANT)
  if ('failure' in parts) throw new Error('the reference names no call of this tenant')
  const call = String(parts.ok.call)
  return admissions.get(call) === String(parts.ok.admission) ? call : 'no-such-admission'
}

/** A Model that keeps calls by their id and settles them as a test tells it to; a cancelled call settles at the next look. */
export function world() {
  const calls = new Map<string, Call>()
  const log: string[] = []
  const operations: string[] = []
  const closed: unknown[] = []
  const admissions = new Map<string, string>()
  const prepared: Parameters<ModelDecisionPreparation<unknown>['prepare']>[0][] = []
  const state = {
    time: 0,
    modelAway: false,
    preparationAway: false,
    owned: true,
    fail: new Set<'prepare' | 'admit' | 'inspect' | 'beginRead' | 'readNext'>(),
    /** Model takes the admission and then has no record of it. */
    lose: false,
    acknowledgedBefore: false,
    /** The page a read ends at instead of going on; null: every page is read. */
    endsAt: null as number | null,
    /** How many looks a cancelled call takes to settle. */
    cancelLooks: 0,
    next: {
      looks: 0 as number | null,
      termination: { kind: 'completed', reason: 'stop' } as Settlement['termination'],
      pages: [sealed(RANKED)] as ResultPart[][],
    },
  }
  const settlementOf = (call: Call) =>
    ({ version: 'v1', termination: call.termination, cursor: 'c1', source: {} }) as never
  const reading = (call: Call, at: number) => ({
    kind: 'reading',
    page: {
      parts: call.pages[at] ?? [],
      next: at + 1 < call.pages.length ? String(at + 1) : null,
      settlement: settlementOf(call),
    },
  })
  const model = {
    calls: {
      async inspect(input: Asked<'calls', 'inspect'>) {
        log.push('inspect')
        if (state.fail.has('inspect')) return AWAY
        const call = calls.get(callOf(input.reference, admissions))
        if (call === undefined) return { ok: { kind: 'not-accepted' } }
        const settledNow = call.looks === 0
        if (call.looks !== null && call.looks > 0) call.looks -= 1
        const phase = settledNow ? 'settled' : 'running'
        return { ok: { kind: 'found', state: { phase, settlement: settlementOf(call) } } }
      },
      async admit(input: Asked<'calls', 'admit'>) {
        log.push('admit')
        operations.push(String(input.operation))
        admissions.set(String(input.call), String(input.operation))
        if (state.fail.has('admit')) return { failure: { kind: 'denied', action: 'admit' } }
        const { request, consumer } = input
        const fresh = structuredClone(state.next)
        if (!state.lose)
          calls.set(String(input.call), {
            request,
            consumer,
            acknowledged: [],
            cancelled: false,
            ...fresh,
          })
        return { ok: {} }
      },
      async cancel(input: Asked<'calls', 'cancel'>) {
        log.push('cancel')
        operations.push(String(input.operation))
        const call = calls.get(String(input.call))
        if (call !== undefined) {
          call.cancelled = true
          call.looks = state.cancelLooks
          call.termination = { kind: 'interrupted', reason: 'cancelled' } as never
        }
        return { ok: {} }
      },
    },
    consumption: {
      async beginRead(input: Asked<'consumption', 'beginRead'>) {
        log.push('beginRead')
        operations.push(String(input.operation))
        if (state.fail.has('beginRead')) return AWAY
        const call = calls.get(callOf(input.reference, admissions))
        if (call === undefined) return AWAY
        if (state.acknowledgedBefore) return { ok: { kind: 'acknowledged', custody: {} } }
        return { ok: { kind: 'started', read: 'read-1', value: reading(call, 0) } }
      },
      async readNext(input: Asked<'consumption', 'readNext'>) {
        log.push('readNext')
        const call = calls.get(String(input.call))
        if (call === undefined || state.fail.has('readNext')) return AWAY
        if (state.endsAt === Number(input.after)) return { ok: { kind: 'ended', reason: 'closed' } }
        return { ok: reading(call, Number(input.after)) }
      },
      async closeRead(input: Asked<'consumption', 'closeRead'>) {
        log.push('closeRead')
        closed.push(input)
        return { ok: { kind: 'ended', reason: 'closed' } }
      },
      async acknowledge(input: Asked<'consumption', 'acknowledge'>) {
        log.push('acknowledge')
        operations.push(String(input.operation))
        const { result, evidence } = input
        calls.get(String(input.call))?.acknowledged.push({ result, evidence })
        return { ok: {} }
      },
    },
  } as unknown as Runtime
  const preparation: ModelDecisionPreparation<unknown> = {
    async prepare(input) {
      log.push('prepare')
      prepared.push(input)
      if (state.fail.has('prepare'))
        return { failure: { kind: 'invalid', field: 'model', reason: 'excluded' } }
      const formed = { kind: 'decisions', ask: input.ask, source: input.source }
      return { ok: formed as unknown as DecisionsModelRequest }
    },
  }
  const scopes: string[] = []
  const decisions = createBrowserDecisions<unknown>({
    model: () => (state.modelAway ? undefined : model),
    preparation: () => (state.preparationAway ? undefined : preparation),
    workOf: async scope => {
      scopes.push(scope)
      return state.owned && scope === SCOPE
        ? { tenant: TENANT, session: 'session-1', principal: PRINCIPAL }
        : undefined
    },
    policy: { model: MODEL, pollMs: 10, deadlineMs: 100 },
    now: () => state.time,
    wait: async ms => void (state.time += ms),
  })
  const only = (): Call => {
    const [call, ...more] = [...calls.values()]
    if (call === undefined || more.length > 0) throw new Error(`${String(calls.size)} calls`)
    return call
  }
  return { decisions, calls, log, operations, prepared, closed, scopes, state, only }
}
