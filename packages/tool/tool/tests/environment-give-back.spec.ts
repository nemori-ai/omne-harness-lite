import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import type { DecisionValue, ToolWaitId } from '@omne-harness/tool-contract'
import { asking, askingAuthor, checkpointBinding, scriptedBridge } from './checkpoint-values.ts'
import { callId, evidence, ok, operationId, principalA, tenantA } from './runtime-values.ts'
import {
  admitCall,
  auditQueues,
  startHarness,
  testAuthority,
  type StartOptions,
  type TestEnvironments,
} from './start-values.ts'

// TL-80, TL-81: every environment a call takes is given back once the call is done with it; a full quota is waited out.

afterEach(auditQueues)

const FIRST = 'op-c1/start/wait' as ToolWaitId
const ACCESS = { principal: principalA, tenant: tenantA, call: callId('c1') }
const ANSWER: DecisionValue = { kind: 'answer', value: { kind: 'string', value: 'a.txt' } }

type Refuse = (preparation: string, purpose: string) => string | null

// Like the execution environment, a preparation is answered once: asking again under the same operation gets the same answer.
function counted(refuse: Refuse) {
  const prepared = new Set<string>()
  const released = new Set<string>()
  const decided = new Map<string, string | null>()
  const byCall = new Map<string, string>()
  const port = (base: TestEnvironments) => {
    const answerOf = (input: Parameters<TestEnvironments['prepare']>[0]) => {
      const { operation, purpose } = input.preparation
      const key = String(operation)
      if (!decided.has(key)) decided.set(key, refuse(key, purpose))
      const reason = decided.get(key) ?? null
      if (reason !== null)
        return Promise.resolve(
          succeed({
            kind: 'rejected' as const,
            reason,
            evidence: evidence(`refused-${operation}`),
          }),
        )
      prepared.add(String(operation))
      byCall.set(String(input.call), String(operation))
      return succeed({
        kind: 'prepared' as const,
        environment: {
          value: { preparedFor: input.call },
          evidence: evidence(`environment-${operation}`),
          preparation: input.preparation,
        },
      })
    }
    const done = { kind: 'released', evidence: evidence('environment-released') } as const
    return Object.assign(base, {
      prepare: (input: Parameters<TestEnvironments['prepare']>[0]) =>
        Promise.resolve(answerOf(input)),
      inspectPreparation: (input: Parameters<TestEnvironments['prepare']>[0]) =>
        Promise.resolve(answerOf(input)),
      release: (input: Parameters<TestEnvironments['release']>[0]) => {
        released.add(String(input.release.preparation))
        return Promise.resolve(succeed(done))
      },
      inspectRelease: (input: Parameters<TestEnvironments['release']>[0]) =>
        Promise.resolve(
          succeed(
            released.has(String(input.release.preparation))
              ? done
              : ({ kind: 'pending', diagnostic: 'not yet' } as const),
          ),
        ),
    })
  }
  return { prepared, released, byCall, port }
}

function setup(refuse: Refuse = () => null, options: StartOptions = {}) {
  const authority = testAuthority()
  const author = askingAuthor()
  const checkpoint = checkpointBinding(authority, author)
  const bridge = scriptedBridge('registers')
  const environments = counted(refuse)
  const harness = startHarness({
    authority,
    bindingsPort: () => checkpoint.bindings,
    decisions: bridge,
    driverRetryDelayMs: 5,
    environmentsPort: environments.port,
    ...options,
  })
  return { harness, bridge, environments }
}

type Built = ReturnType<typeof setup>

async function settle(harness: Built['harness']): Promise<void> {
  for (let quiet = 0, round = 0; quiet < 3 && round < 300; round += 1) {
    await new Promise(resolve => setTimeout(resolve, 2))
    quiet = (await harness.host.runScheduled()) === 0 ? quiet + 1 : 0
  }
}

async function suspended(built: Built) {
  await admitCall(built.harness, 'c1')
  await built.harness.drive('c1')
  await settle(built.harness)
  expect((await built.harness.state('c1')).phase).toBe('suspended')
}

async function answered(built: Built) {
  built.bridge.decide(FIRST, ANSWER)
  await built.harness.drive('c1')
  await settle(built.harness)
}

describe('the environments of a call that suspends (TL-80)', () => {
  it('gives back the environment of a segment when it suspends, before any answer comes', async () => {
    const built = setup()
    await suspended(built)
    expect([...built.environments.prepared]).toHaveLength(1)
    expect([...built.environments.released]).toEqual([...built.environments.prepared])
  })

  it('gives back the environment of each segment: once the call ends, none it took is still held', async () => {
    const built = setup()
    await suspended(built)
    await answered(built)
    expect((await built.harness.state('c1')).phase).toBe('settled')
    expect(built.environments.prepared.size).toBe(2)
    expect([...built.environments.released].sort()).toEqual([...built.environments.prepared].sort())
  })

  it('gives back the environment of a call stopped while it waits', async () => {
    const built = setup()
    await suspended(built)
    ok(
      await built.harness.commands.control({
        ...ACCESS,
        operation: operationId('stop-c1'),
        intent: { kind: 'stop' },
      }),
    )
    await built.harness.drive('c1')
    await settle(built.harness)
    expect([...built.environments.released].sort()).toEqual([...built.environments.prepared].sort())
  })
})

describe('the environment of a call that ends before it starts (TL-80)', () => {
  it('gives back the environment of a call whose start is refused for good', async () => {
    const authority = testAuthority()
    authority.refuse('c1')
    const environments = counted(() => null)
    const harness = startHarness({
      authority,
      driverRetryDelayMs: 5,
      environmentsPort: environments.port,
    })
    await admitCall(harness, 'c1')
    await harness.drive('c1')
    await settle(harness)
    expect(await harness.state('c1')).toMatchObject({
      phase: 'settled',
      execution: { kind: 'not-started' },
    })
    expect(environments.prepared.size).toBe(1)
    expect([...environments.released]).toEqual([...environments.prepared])
  })

  it('gives back the environment of a call stopped while it waits in the queue, and not the one still running', async () => {
    const environments = counted(() => null)
    const harness = startHarness({ driverRetryDelayMs: 5, environmentsPort: environments.port })
    await admitCall(harness, 'c1')
    await admitCall(harness, 'c2')
    await harness.drive('c1', 'c2')
    expect((await harness.state('c2')).phase).toBe('queued')
    ok(
      await harness.commands.control({
        ...ACCESS,
        call: callId('c2'),
        operation: operationId('stop-c2'),
        intent: { kind: 'stop' },
      }),
    )
    await harness.drive('c2')
    await settle(harness)
    expect((await harness.state('c1')).phase).toBe('running')
    expect((await harness.state('c2')).phase).toBe('settled')
    expect([...environments.released]).toEqual([environments.byCall.get('c2')])
  })
})

describe('a resume segment there is no environment for now (TL-81)', () => {
  it.each([
    'quotaExceeded',
    'globalCapacityExceeded',
    'unavailable',
    'providerUnavailable',
    'ownerStopped',
    'recoveryUnready',
  ] as const)(
    'waits under a new preparation and resumes once there is an environment, not held for ever: %s',
    resumesAfter,
  )

  it('stops at a refusal until the driver comes back to it: one preparation is refused a turn', async () => {
    let refusals = 0
    const built = setup((_operation, purpose) =>
      purpose === 'resume' ? ((refusals += 1), 'quotaExceeded') : null,
    )
    await suspended(built)
    built.bridge.decide(FIRST, ANSWER)
    await built.harness.drive('c1')
    expect(refusals).toBe(1)
  })

  async function resumesAfter(reason: string) {
    let refusals = 0
    const built = setup((_operation, purpose) =>
      purpose === 'resume' && (refusals += 1) <= 2 ? reason : null,
    )
    await suspended(built)
    await answered(built)
    for (
      let round = 0;
      round < 20 && (await built.harness.state('c1')).phase !== 'settled';
      round += 1
    ) {
      await built.harness.drive('c1')
      await settle(built.harness)
    }
    expect(refusals).toBeGreaterThanOrEqual(2)
    expect(await built.harness.state('c1')).toMatchObject({
      phase: 'settled',
      terminal: { kind: 'completed' },
    })
    expect([...built.environments.released].sort()).toEqual([...built.environments.prepared].sort())
  }

  it('ends a resume refused for another reason, asked once, and keeps nothing it took', async () => {
    const asked = new Set<string>()
    const built = setup((operation, purpose) => {
      if (purpose !== 'resume') return null
      asked.add(operation)
      return 'notAuthorized'
    })
    await suspended(built)
    await answered(built)
    for (let round = 0; round < 3; round += 1) {
      await built.harness.drive('c1')
      await settle(built.harness)
    }
    expect(await built.harness.state('c1')).toMatchObject({
      phase: 'settled',
      terminal: { kind: 'interrupted', cause: { kind: 'resume-rejected' } },
    })
    expect(asked.size).toBe(1)
    expect([...built.environments.released]).toEqual([...built.environments.prepared])
  })
})

// TL-80 and TL-81 as one property: whatever a call lives through, once it ended with text output only, nothing it took is still held.
type Life = Readonly<{
  asks: number
  refusals: readonly number[]
  stopAt: number | null
  refuseStart: boolean
}>

const lives = fc.record({
  asks: fc.integer({ min: 1, max: 3 }),
  refusals: fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 3, maxLength: 3 }),
  stopAt: fc.option(fc.integer({ min: 1, max: 3 }), { nil: null }),
  refuseStart: fc.boolean(),
})

async function lived(life: Life) {
  const authority = testAuthority()
  if (life.refuseStart) authority.refuse('c1')
  const author = askingAuthor(undefined, (_input, count) =>
    Promise.resolve(
      count < life.asks
        ? asking(`{"asked":"again ${count}"}`)
        : succeed({ kind: 'completed', value: 'done' }),
    ),
  )
  const checkpoint = checkpointBinding(authority, author)
  const bridge = scriptedBridge('registers')
  const left = new Map<string, number>()
  const environments = counted((operation, purpose) => {
    if (purpose !== 'resume') return null
    const [wait = operation] = operation.split('/resume/prepare')
    const still = left.get(wait) ?? life.refusals[left.size % life.refusals.length] ?? 0
    left.set(wait, Math.max(0, still - 1))
    return still > 0 ? 'quotaExceeded' : null
  })
  const harness = startHarness({
    authority,
    bindingsPort: () => checkpoint.bindings,
    decisions: bridge,
    driverRetryDelayMs: 5,
    environmentsPort: environments.port,
  })
  await admitCall(harness, 'c1')
  await harness.drive('c1')
  await settle(harness)
  for (let ask = 1; ask <= 4 && (await harness.state('c1')).phase === 'suspended'; ask += 1) {
    const asked = bridge.ensured.length
    const wait = bridge.ensured.at(-1)?.wait
    if (wait === undefined) throw new Error('a suspended call registered no wait')
    if (life.stopAt === ask)
      ok(
        await harness.commands.control({
          ...ACCESS,
          operation: operationId(`stop-at-${ask}`),
          intent: { kind: 'stop' },
        }),
      )
    else bridge.decide(wait as ToolWaitId, ANSWER)
    for (let round = 0; round < 30; round += 1) {
      await harness.drive('c1')
      await settle(harness)
      if ((await harness.state('c1')).phase === 'settled' || bridge.ensured.length > asked) break
    }
  }
  return { harness, environments }
}

describe('any life of a call (TL-80, TL-81)', () => {
  it('ends with every environment it took given back, whatever it asked, was refused and was stopped at', async () => {
    await fc.assert(
      fc.asyncProperty(lives, async life => {
        const { harness, environments } = await lived(life)
        expect((await harness.state('c1')).phase).toBe('settled')
        expect([...environments.released].sort()).toEqual([...environments.prepared].sort())
        await auditQueues()
      }),
      { numRuns: 40 },
    )
  })
})
