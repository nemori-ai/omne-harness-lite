import { succeed } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  answerOf,
  createPersonArrivals,
  createPersonCalls,
  endOf,
  NO_ROUTE,
  personCallReceiver,
  untilEnd,
  type PersonCallPorts,
} from '../../../src/rows/drb-session/person-calls.ts'
import {
  PERSON_CALLS_COMPONENT,
  PERSON_CALLS_OWNER,
  accountTextOf,
} from '../../../src/rows/tool-runtime/person-call.ts'
import { fixtureTenant, okOf } from '../../entry/support.ts'

const A = fixtureTenant('a')
const B = fixtureTenant('b')
const CALL = 'ref-1'
const at = { principal: {}, tenant: A }
const settled = (terminal: string, effect: string) => ({
  ok: {
    kind: 'found',
    state: {
      phase: 'settled',
      terminal: { kind: terminal },
      effect: { kind: effect },
      result: 'r1',
    },
  },
})
const running = { ok: { kind: 'found', state: { phase: 'running' } } }
const pageOf = (text: string, data?: object) => ({
  ok: { value: { content: [{ kind: 'text', text }], data }, next: null },
})
const page = pageOf('written p.md')

/** Tool's reads of one call, answering each lookup in turn and the result page. */
const reads = (...given: readonly unknown[]) => readsWith(page, ...given)
function readsWith(result: ReturnType<typeof pageOf>, ...given: readonly unknown[]) {
  const asked: string[] = []
  const lookups = [...given]
  return {
    asked,
    runtime: {
      queries: {
        lookup: async () => {
          asked.push('lookup')
          return (lookups.length > 1 ? lookups.shift() : lookups[0]) as never
        },
        readResult: async () => result as never,
      },
    },
  }
}

describe('who waits for the call of a person (806, the second table)', () => {
  it('answers a call Tool did not take as not made, and one whose taking is not known as not known', () => {
    expect([
      answerOf({ kind: 'rejected', failure: { kind: 'denied', action: 'admit' } } as never),
      answerOf({
        kind: 'rejected',
        failure: { kind: 'unavailable', dependency: 'x', diagnostic: 'down' },
      } as never),
      answerOf({ kind: 'commit-unknown', reference: CALL } as never),
      answerOf({ kind: 'association-unknown' }),
      answerOf({ kind: 'accepted', reference: CALL } as never),
    ]).toEqual([
      { kind: 'refused', reason: 'the tool runtime answered denied' },
      { kind: 'unavailable', reason: 'down' },
      { kind: 'unknown', call: CALL },
      { kind: 'unknown', call: null },
      CALL,
    ])
  })

  it('gives the end of a settled call as Tool ended it, and an unknown effect as not known', async () => {
    expect([
      await endOf(reads(settled('completed', 'applied')).runtime, at, CALL),
      await endOf(reads(settled('failed', 'none')).runtime, at, CALL),
      await endOf(reads(settled('failed', 'unknown')).runtime, at, CALL),
      await endOf(reads({ failure: { kind: 'denied' } }).runtime, at, CALL),
      await endOf(reads({ failure: { kind: 'unavailable' } }).runtime, at, CALL),
      await endOf(reads(running).runtime, at, CALL),
    ]).toEqual([
      { kind: 'called', call: CALL, result: { text: 'written p.md' } },
      { kind: 'called', call: CALL, result: { failed: 'failed', effect: 'none' } },
      { kind: 'unknown', call: CALL },
      { kind: 'unknown', call: CALL },
      null,
      null,
    ])
  })

  it('takes the word of a tool that failed for what it did, and not of one that does not know', async () => {
    const ended = (effect: string) => {
      const failure = { kind: 'failed', effect, message: 'p.md already exists' }
      const result = pageOf(failure.message, { kind: 'none', failure })
      return endOf(readsWith(result, settled('failed', 'unknown')).runtime, at, CALL)
    }
    const failed = { kind: 'called', call: CALL, result: { failed: 'p.md already exists' } }
    expect(await Promise.all(['none', 'occurred', 'unknown'].map(ended))).toEqual([
      failed,
      failed,
      { kind: 'unknown', call: CALL },
    ])
  })

  it('waits while the call runs and returns its end once its result arrives', async () => {
    const arrivals = createPersonArrivals()
    const tool = reads(running, settled('completed', 'applied'))
    const ending = untilEnd(tool.runtime, at, CALL, arrivals, 60_000)
    await new Promise(resolve => setTimeout(resolve, 10))
    arrivals.arrived(CALL)
    expect(await ending).toEqual({ kind: 'called', call: CALL, result: { text: 'written p.md' } })
    expect(tool.asked).toEqual(['lookup', 'lookup'])
  })
})

describe('the call of a person is made only for a person', () => {
  const authority = inProcessPrincipalAuthority()
  const entry = okOf(authority.issuer.issueSystem({ component: 'server-entry' }), 'entry')
  const login = (tenant = A) =>
    okOf(
      authority.issuer.issueActingForTenant({
        actor: entry,
        tenant,
        work: { owner: 'identity-login', work: 'lgs_x' },
      }),
      'login',
    )
  const asked: string[] = []
  const ports: PersonCallPorts = {
    verifier: () => authority.verifier,
    issue: () => {
      asked.push('issue')
      return undefined
    },
    places: async () => ({ kind: 'unavailable', diagnostic: 'not asked' }),
    catalog: () => undefined,
    runtime: () => undefined,
    release: () => ({ kind: 'unavailable' }) as never,
    operatorSettings: () => undefined,
    tenantSettings: async () => succeed({}),
    arrivals: createPersonArrivals(),
  }
  const calls = createPersonCalls(ports)
  const target = { tool: 'Files', command: 'write' }
  const on = { drb: 'drb_1' as never }
  const text = (tenant: typeof A) => {
    const encoded = tenantCodec.encode(tenant)
    if (!encoded.ok) throw new Error('fixture tenant')
    return encoded.value as never
  }

  it('answers no route for an asker that is not a person logged in for that tenant, and issues nothing', async () => {
    const system = okOf(authority.issuer.issueSystem({ component: 'drb' }), 'system')
    expect([
      await calls.call({ tenant: text(A), principal: system }, target, {}, on),
      await calls.call({ tenant: text(A), principal: login(B) }, target, {}, on),
      await calls.call({ tenant: text(A), principal: { ...login(A) } }, target, {}, on),
    ]).toEqual([
      { kind: 'unavailable', reason: NO_ROUTE },
      { kind: 'unavailable', reason: NO_ROUTE },
      { kind: 'unavailable', reason: NO_ROUTE },
    ])
    expect(asked).toEqual([])
    expect(await calls.call({ tenant: text(A), principal: login(A) }, target, {}, on)).toEqual({
      kind: 'unavailable',
      reason: 'the call of a person cannot be made now',
    })
    expect(asked).toEqual(['issue'])
  })

  it('refuses a delivery it cannot judge, and wakes no request', async () => {
    const arrivals = createPersonArrivals()
    const receiver = personCallReceiver(arrivals)
    const actor = okOf(authority.issuer.issueSystem({ component: PERSON_CALLS_COMPONENT }), 'actor')
    const person = okOf(
      authority.issuer.issueActingForTenant({
        actor,
        tenant: A,
        work: { owner: PERSON_CALLS_OWNER, work: accountTextOf(A)! },
      }),
      'person',
    )
    let woken = false
    void arrivals.wait(CALL, 60_000).then(() => (woken = true))
    const delivery = { kind: 'result', key: { kind: 'result', reference: CALL } } as never
    const push = (principal: unknown) =>
      receiver.push({
        access: { principal, tenant: A },
        delivery,
        signal: new AbortController().signal,
      })
    const judged = await push(person)
    expect(judged).toMatchObject({ failure: { kind: 'invalid' } })
    expect(woken).toBe(false)
  })
})
