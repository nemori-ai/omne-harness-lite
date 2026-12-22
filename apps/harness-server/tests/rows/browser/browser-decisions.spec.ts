import { Context } from '@deepseek-ai/cordis'
import { accountCodec, organizationCodec, tenant, tenantCodec } from '@omne-harness/legal-identity'
import {
  decisionAnswersBlock,
  type DecisionAnswers,
  type DecisionsModelRequest,
  type ModelRuntime,
  type ResultPart,
  type Settlement,
} from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'
import {
  modelDecisionPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionScopeOwnership } from '../../../src/entry/session-scope-source.ts'
import { registerModelRowPorts } from '../../../src/model/ports.ts'
import {
  BROWSER_DECISIONS_POLICY,
  browserDecisionWork,
  browserDecisionsFor,
} from '../../../src/rows/browser/browser-decisions.ts'
import { toolHitlHolder } from '../../../src/rows/tool-hitl/holder.ts'
import { monotonicClock } from '../../../src/shutdown.ts'

const org = organizationCodec.parse(`org_${'0'.repeat(26)}`)
const a = accountCodec.parse(`acc_${'1'.repeat(26)}`)
const b = accountCodec.parse(`acc_${'2'.repeat(26)}`)
if (!org.ok || !a.ok || !b.ok) throw new Error('fixture tenant')
const A = tenant(org.value, a.value)
const B = tenant(org.value, b.value)
const SESSION = 'session-1' as SessionId
const WORK = Object.freeze({ work: 'the work principal of session-1' })

function sources(ownership: SessionScopeOwnership, issued: 'ok' | 'denied' | 'absent' = 'ok') {
  const asked: unknown[] = []
  const looked: unknown[] = []
  return {
    asked,
    looked,
    owners: () => ({
      lookup: async (scope: unknown) => {
        looked.push(scope)
        return ownership
      },
    }),
    sessionWork: () =>
      issued === 'absent'
        ? undefined
        : {
            forSession: async (input: unknown) => {
              asked.push(input)
              return issued === 'ok'
                ? { ok: WORK }
                : { failure: { kind: 'denied' as const, action: 'issue' } }
            },
          },
  }
}

describe('whose work a rerank in a browser scope is (release row)', () => {
  it('is the session that owns the scope now, acted for by the coordinator as that session’s work', async () => {
    const s = sources({ kind: 'bound', tenant: A, session: SESSION, generation: 'g1' })
    expect(await browserDecisionWork(A, s)('scope-1')).toEqual({
      tenant: A,
      session: SESSION,
      principal: WORK,
    })
    expect(s.looked).toEqual([{ ref: 'scope-1' }])
    expect(s.asked).toEqual([{ actor: 'coordinator', tenant: A, session: SESSION }])
  })

  it('is nobody’s for a scope of another tenant, an unbound or unknown scope, or when no principal is issued', async () => {
    const other = sources({ kind: 'bound', tenant: B, session: SESSION, generation: 'g1' })
    expect(await browserDecisionWork(A, other)('scope-1')).toBeUndefined()
    expect(other.asked).toEqual([])
    for (const kind of ['unbound', 'unknown', 'unavailable'] as const)
      expect(await browserDecisionWork(A, sources({ kind }))('scope-1')).toBeUndefined()
    const bound = { kind: 'bound', tenant: A, session: SESSION, generation: 'g1' } as const
    expect(await browserDecisionWork(A, sources(bound, 'denied'))('scope-1')).toBeUndefined()
    expect(await browserDecisionWork(A, sources(bound, 'absent'))('scope-1')).toBeUndefined()
    const noOwners = { owners: () => undefined, sessionWork: sources(bound).sessionWork }
    expect(await browserDecisionWork(A, noOwners)('scope-1')).toBeUndefined()
  })
})

const TENANT_TEXT = (() => {
  const text = tenantCodec.encode(A)
  if (!text.ok) throw new Error('tenant fixture did not encode')
  return text.value
})()
const CANDIDATES = [
  { ref: 'ref-1', role: 'button', name: 'Cancel', states: [] },
  { ref: 'ref-2', role: 'button', name: 'Save', states: [] },
]
const RERANK = {
  scope: 'scope-1',
  query: 'persist profile changes',
  role: 'button',
  candidates: CANDIDATES,
  limit: 2,
}

type Runtime = Pick<ModelRuntime<unknown>, 'calls' | 'consumption'>

function fakeRuntime(looks = 0): Runtime {
  const answers: DecisionAnswers = {
    best: { type: 'choice', choice: 'e2', probabilities: { e1: 0.05, e2: 0.88, none: 0.07 } },
  }
  const settlement = {
    version: 'v1',
    termination: { kind: 'completed', reason: 'stop' },
    cursor: 'c1',
    source: {},
  } as unknown as Settlement
  const parts: ResultPart[] = [{ kind: 'sealed', block: decisionAnswersBlock(answers), trims: [] }]
  let left = looks
  let admitted = false
  return {
    calls: {
      async admit() {
        admitted = true
        return { ok: {} }
      },
      async inspect() {
        if (!admitted) return { ok: { kind: 'not-accepted' } }
        if (left > 0) {
          left -= 1
          return { ok: { kind: 'found', state: { phase: 'running', settlement } } }
        }
        return { ok: { kind: 'found', state: { phase: 'settled', settlement } } }
      },
      async cancel() {
        return { ok: {} }
      },
    },
    consumption: {
      async beginRead() {
        return {
          ok: {
            kind: 'started',
            read: 'read-1',
            value: { kind: 'reading', page: { parts, next: null, settlement } },
          },
        }
      },
      async readNext() {
        return { ok: { kind: 'ended', reason: 'closed' } }
      },
      async closeRead() {
        return { ok: { kind: 'ended', reason: 'closed' } }
      },
      async acknowledge() {
        return { ok: {} }
      },
    },
  } as unknown as Runtime
}

function decisionWorld(options: {
  ownership?: SessionScopeOwnership
  issued?: 'ok' | 'denied' | 'absent'
  model?: Runtime
  preparation?: ModelDecisionPreparation<unknown>
}) {
  const ctx = new Context()
  const looked: unknown[] = []
  const asked: unknown[] = []
  toolHitlHolder(ctx).scopeOwners = () => ({
    lookup: async (scope: unknown) => {
      looked.push(scope)
      return options.ownership ?? { kind: 'unbound' }
    },
  })
  registerModelRowPorts(ctx, {
    records: {} as never,
    host: {} as never,
    readers: {} as never,
    sessionWork: () =>
      options.issued === 'absent'
        ? undefined
        : {
            forSession: async (input: unknown) => {
              asked.push(input)
              return options.issued === 'denied'
                ? { failure: { kind: 'denied' as const, action: 'issue' } }
                : { ok: WORK }
            },
          },
  })
  if (options.model !== undefined) ctx.provide(modelRuntimeKey, options.model as never)
  if (options.preparation !== undefined)
    ctx.provide(modelDecisionPreparationKey, options.preparation as never)
  return { ctx, looked, asked }
}

afterEach(() => vi.restoreAllMocks())

describe('the browser decision row wired to the server context', () => {
  it('pins the decision policy and refuses a tenant text that does not decode', () => {
    expect(BROWSER_DECISIONS_POLICY).toEqual({
      model: 'typesafe/jev-1.14',
      pollMs: 50,
      deadlineMs: 8_000,
    })
    const decide = browserDecisionsFor(new Context())
    expect(typeof decide).toBe('function')
    expect(decide('not-a-tenant')).toBeUndefined()
    const oracle = decide(TENANT_TEXT)
    expect(oracle).toBeDefined()
    expect(typeof oracle?.rerank).toBe('function')
  })

  it('reranks through the context’s model and preparation as the work of the session that owns the scope', async () => {
    const prepared: unknown[] = []
    const world = decisionWorld({
      ownership: { kind: 'bound', tenant: A, session: SESSION, generation: 'g1' },
      issued: 'ok',
      model: fakeRuntime(1),
      preparation: {
        async prepare(input) {
          prepared.push(input)
          return {
            ok: { kind: 'decisions', ask: input.ask, source: input.source } as never,
          }
        },
      },
    })
    const now = vi.spyOn(monotonicClock, 'now')
    const after = vi.spyOn(monotonicClock, 'after').mockImplementation(() => ({
      promise: Promise.resolve(),
      cancel: () => undefined,
    }))
    const oracle = browserDecisionsFor(world.ctx)(TENANT_TEXT)
    expect(oracle).toBeDefined()
    await expect(oracle!.rerank!(RERANK)).resolves.toEqual(['ref-2', 'ref-1'])
    expect(world.looked).toEqual([{ ref: 'scope-1' }])
    expect(world.asked).toEqual([{ actor: 'coordinator', tenant: A, session: SESSION }])
    expect(prepared).toHaveLength(1)
    expect(now).toHaveBeenCalled()
    expect(after).toHaveBeenCalledWith(50)
  })
})
