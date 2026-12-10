import { describe, expect, it } from 'vitest'
import { createLoopRuntime, type LoopRuntime } from '@omne-harness/agent'
import { createTestAgentDependencies } from '@omne-harness/agent/testing'
import type {
  Access,
  AgentAccessDecision,
  AgentAccessOperation,
  AgentAccessTarget,
  AgentObservation,
  Reply,
} from '@omne-harness/agent-contract'
import { fail } from '@omne-harness/operation-result'
import { options, take, watched } from './factory-support.ts'
import {
  adoptsBare,
  acceptedInput,
  evidence,
  execution,
  failure,
  instance,
  ok,
  operation,
  otherTenant,
  tenantA,
  type Principal,
} from './journal-support.ts'

const alice: Access<Principal> = { principal: 'alice', tenant: tenantA }
const mutation = { execution: execution(), operation: operation('op-1') }

type Operation = Readonly<{
  name: AgentAccessOperation
  target: AgentAccessTarget
  call: (runtime: LoopRuntime<Principal>, access: Access<Principal>) => Reply<unknown>
}>

const onInstance: AgentAccessTarget = { kind: 'instance', instance: instance() }
const onExecution: AgentAccessTarget = { kind: 'execution', execution: execution() }

const operations: readonly Operation[] = [
  {
    name: 'invoke',
    target: onInstance,
    call: (runtime, access) =>
      runtime.invoke({
        ...access,
        ...mutation,
        initial: [acceptedInput('input-1')],
        grant: null,
        attendance: 'attended',
        loop: 'script',
      }),
  },
  {
    name: 'resume',
    target: onExecution,
    call: (runtime, access) =>
      runtime.resume({
        ...access,
        ...mutation,
        recovery: evidence('recovery'),
        grant: null,
      }),
  },
  {
    name: 'detach',
    target: onExecution,
    call: (runtime, access) =>
      runtime.handOver({ ...access, ...mutation, reason: evidence('reason') }),
  },
  {
    name: 'quiesce',
    target: onInstance,
    call: (runtime, access) =>
      runtime.quiesce({
        ...access,
        operation: operation('op-q'),
        reason: evidence('retire'),
      }),
  },
]

const away = { kind: 'unavailable', owner: 'agentLoops', diagnostic: 'not scripted' } as const

// The loop ports answer unavailable, so whatever passes the access check stops at the first of them.
async function setup() {
  const assembly = createTestAgentDependencies<Principal>()
  adoptsBare(assembly.controls)
  const loops = {
    journal: { loadLoop: async () => fail(away) },
    definitions: { resolve: async () => fail(away) },
    runs: {},
  }
  const { dependencies, calls } = watched({ ...assembly.dependencies, loops } as never)
  const reports = { stopped() {}, endedFailed() {}, waiting() {} }
  const runtime = ok(createLoopRuntime(dependencies as never, options(), reports))
  return { runtime, calls, check: assembly.controls.access.check }
}

const withoutTenant = { principal: 'alice' } as unknown as Access<Principal>

const malformedTenants: readonly [string, Access<Principal>][] = [
  ['a copy of a minted tenant', { principal: 'alice', tenant: { ...tenantA } }],
  ['a string', { principal: 'alice', tenant: 'tenant-a' as unknown as typeof tenantA }],
]

const strayDecisions: readonly [string, unknown][] = [
  ['undefined', undefined],
  ['null', null],
  ['a string', 'allowed'],
  ['an unknown kind', { kind: 'granted' }],
  ['unavailable without diagnostic', { kind: 'unavailable' }],
]

const strayAnswer = (value: unknown) => () => value as AgentAccessDecision

describe.each(operations)('C2 $name', ({ name, target, call }) => {
  it('another tenant is denied before access.check', async () => {
    const { runtime, calls } = await setup()
    expect(failure(await call(runtime, otherTenant)).kind).toBe('denied')
    expect(calls).toEqual([])
  })

  it('an Access without tenant is invalid before access.check', async () => {
    const { runtime, calls } = await setup()
    expect(failure(await call(runtime, withoutTenant))).toMatchObject({
      kind: 'invalid',
      field: 'tenant',
    })
    expect(calls).toEqual([])
  })

  it.each(malformedTenants)(
    'an Access whose tenant is %s is invalid before access.check',
    async (_, access) => {
      const { runtime, calls } = await setup()
      expect(failure(await call(runtime, access))).toEqual({
        kind: 'invalid',
        field: 'tenant',
        reason: 'type',
      })
      expect(calls).toEqual([])
    },
  )

  it.each(strayDecisions)(
    'a check that answers %s returns unavailable and does not pass',
    async (_, answer) => {
      const { runtime, calls, check } = await setup()
      check.always(strayAnswer(answer))
      expect(failure(await call(runtime, alice))).toMatchObject({
        kind: 'unavailable',
        owner: 'agentAccessCheck',
      })
      expect(calls).toEqual(['access.check'])
    },
  )

  it('check denied returns denied', async () => {
    const { runtime, calls, check } = await setup()
    check.always(() => ({ kind: 'denied' }))
    expect(failure(await call(runtime, alice))).toEqual({ kind: 'denied', action: name })
    expect(calls).toEqual(['access.check'])
  })

  it('check unavailable returns unavailable and does not pass', async () => {
    const { runtime, calls, check } = await setup()
    check.always(() => ({ kind: 'unavailable', diagnostic: 'authorization offline' }))
    expect(failure(await call(runtime, alice))).toEqual({
      kind: 'unavailable',
      owner: 'agentAccessCheck',
      diagnostic: 'authorization offline',
    })
    expect(calls).toEqual(['access.check'])
  })

  it('a check that rejects returns unavailable and does not pass', async () => {
    const { runtime, calls, check } = await setup()
    check.always(() => Promise.reject(new Error('boom')))
    expect(failure(await call(runtime, alice))).toMatchObject({
      kind: 'unavailable',
      owner: 'agentAccessCheck',
    })
    expect(calls).toEqual(['access.check'])
  })

  it('checks the principal once with the operation name and its target', async () => {
    const { runtime, check } = await setup()
    await call(runtime, alice)
    expect(check.calls).toEqual([{ access: alice, operation: name, target }])
  })

  it('does not cache allowed: two calls check twice', async () => {
    const { runtime, check } = await setup()
    await call(runtime, alice)
    check.always(() => ({ kind: 'denied' }))
    expect(failure(await call(runtime, alice)).kind).toBe('denied')
    expect(check.calls).toHaveLength(2)
  })
})

describe('C2 after allowed', () => {
  it('invoke reads the definition it runs for, then resolves the loop; unresolved, it answers that and opens nothing', async () => {
    const { runtime, calls } = await setup()
    expect(failure(await operations[0]!.call(runtime, alice))).toEqual(away)
    expect(calls).toEqual(['access.check', 'adoptions.resolve', 'loops.definitions.resolve'])
  })

  it('resume reads the execution record first; unread, it answers that and attaches nothing', async () => {
    const { runtime, calls } = await setup()
    expect(failure(await operations[1]!.call(runtime, alice))).toEqual(away)
    expect(calls).toEqual(['access.check', 'loops.journal.loadLoop'])
  })

  it('a hand-over of an execution not driven here calls nothing but the check', async () => {
    const { runtime, calls } = await setup()
    await operations[2]!.call(runtime, alice)
    expect(calls).toEqual(['access.check'])
  })

  it('quiesce drains an idle runtime without a registration handle and calls nothing but the check', async () => {
    const { runtime, calls } = await setup()
    expect(await operations[3]!.call(runtime, alice)).toMatchObject({
      ok: { kind: 'drained', remaining: [] },
    })
    expect(calls).toEqual(['access.check'])
  })
})

type Watching = Access<Principal> & Readonly<{ signal: AbortSignal }>
const STREAMS = [
  {
    name: 'observe',
    open: (runtime: LoopRuntime<Principal>, input: Watching): AsyncIterable<unknown> =>
      runtime.observation.observe(input),
    first: { kind: 'state', value: { kind: 'idle', instance: instance() } },
  },
  {
    name: 'the standing of an execution',
    open: (runtime: LoopRuntime<Principal>, input: Watching): AsyncIterable<unknown> =>
      runtime.observation.standing({ ...input, execution: execution() }),
    first: { kind: 'absent' },
  },
]

describe.each(STREAMS)('C2 $name', ({ open, first }) => {
  const observe = (
    runtime: LoopRuntime<Principal>,
    access: Access<Principal>,
    signal = new AbortController().signal,
  ) => open(runtime, { ...access, signal })

  const ended = (reason: Extract<AgentObservation, { kind: 'ended' }>['reason']) => ({
    kind: 'ended',
    reason,
  })

  it('another tenant ends with denied before access.check', async () => {
    const { runtime, calls } = await setup()
    expect(await take(observe(runtime, otherTenant), 5)).toEqual([ended('denied')])
    expect(calls).toEqual([])
  })

  it('check denied ends with denied', async () => {
    const { runtime, calls, check } = await setup()
    check.always(() => ({ kind: 'denied' }))
    expect(await take(observe(runtime, alice), 5)).toEqual([ended('denied')])
    expect(calls).toEqual(['access.check'])
  })

  it('check unavailable ends with unavailable', async () => {
    const { runtime, calls, check } = await setup()
    check.always(() => ({ kind: 'unavailable', diagnostic: 'authorization offline' }))
    expect(await take(observe(runtime, alice), 5)).toEqual([ended('unavailable')])
    expect(calls).toEqual(['access.check'])
  })

  it('a check that rejects ends with unavailable', async () => {
    const { runtime, check } = await setup()
    check.always(() => Promise.reject(new Error('boom')))
    expect(await take(observe(runtime, alice), 5)).toEqual([ended('unavailable')])
  })

  it.each(strayDecisions)('a check that answers %s ends with unavailable', async (_, answer) => {
    const { runtime, calls, check } = await setup()
    check.always(strayAnswer(answer))
    expect(await take(observe(runtime, alice), 5)).toEqual([ended('unavailable')])
    expect(calls).toEqual(['access.check'])
  })

  it.each(malformedTenants)(
    '待拥有者: an Access whose tenant is %s ends with denied before access.check',
    async (_, access) => {
      const { runtime, calls } = await setup()
      expect(await take(observe(runtime, access), 5)).toEqual([ended('denied')])
      expect(calls).toEqual([])
    },
  )

  it('allowed shows what there is at once, and the signal closes the observation', async () => {
    const { runtime, calls, check } = await setup()
    const controller = new AbortController()
    const sequence = observe(runtime, alice, controller.signal)[Symbol.asyncIterator]()
    expect((await sequence.next()).value).toEqual(first)
    const next = sequence.next()
    controller.abort()
    expect((await next).value).toEqual(ended('closed'))
    expect((await sequence.next()).done).toBe(true)
    expect(check.calls).toEqual([{ access: alice, operation: 'observe', target: onInstance }])
    expect(calls).toEqual(['access.check'])
  })

  it('an aborted signal closes without a state', async () => {
    const { runtime } = await setup()
    const controller = new AbortController()
    controller.abort()
    expect(await take(observe(runtime, alice, controller.signal), 5)).toEqual([ended('closed')])
  })

  it('does not cache allowed: each observation checks once', async () => {
    const { runtime, check } = await setup()
    await take(observe(runtime, alice), 1)
    check.always(() => ({ kind: 'denied' }))
    expect(await take(observe(runtime, alice), 5)).toEqual([ended('denied')])
    expect(check.calls).toHaveLength(2)
  })

  it('待拥有者: an Access without tenant ends without a state and without access.check', async () => {
    const { runtime, calls } = await setup()
    const seen = await take(observe(runtime, withoutTenant), 5)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ kind: 'ended' })
    expect(calls).toEqual([])
  })
})
