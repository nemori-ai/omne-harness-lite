// What throws while a request is prepared never left the process. It gets a few more tries, for a fault
// that passes, and then the call ends with it; a dependency that says it is not there is waited for.
import { expect, it } from 'vitest'
import type { CallState, ModelFailure } from '@omne-harness/model-contract'
import type { ModelDriveInput } from '@omne-harness/model-contract/provider'
import { createDefaultRetryPolicy, verifyRetryDecision } from '../src/retry-policy.ts'
import { createModelRuntime } from '../src/runtime.ts'
import { createTestModelDependencies } from '../src/testing/index.ts'
import { configuration } from '../acceptance/fixtures/runtime.ts'
import { op, instance, proof, unbox } from './memory-fixture.ts'
import { sendFixture, signal } from './send-fixture.ts'

const CANARY = 'what the person wrote'
const ATTEMPTS = 3
type Stage = 'acquire' | 'prepare' | 'materialize'
type Fault = () => ModelFailure | null

/**
 * A call whose send fails at one stage: `fault` throws, or gives a failure to answer with, or null to go on.
 * When `outdated`, the store answers the write of a prepared request with a conflict.
 */
async function failing(stage: Stage, fault: Fault, outdated = false) {
  const f = await sendFixture()
  const [evidence] = f.options.evidence
  if (evidence === undefined) throw new Error('missing evidence adapter')
  evidence.retry = verifyRetryDecision
  const at = (here: Stage) => (here === stage ? fault() : null)
  const resources: typeof f.resources = {
    async acquire(input) {
      const away = at('acquire')
      if (away !== null) return { failure: away }
      const resource = unbox(await f.resources.acquire(input))
      return {
        ok: {
          ...resource,
          transport: {
            async prepare(...given) {
              const refused = at('prepare')
              if (refused !== null) return { failure: refused as never }
              const prepared = unbox(await resource.transport.prepare(...given))
              return {
                ok: {
                  ...prepared,
                  async materialize(abort: AbortSignal) {
                    const failed = at('materialize')
                    if (failed !== null) return { failure: failed as never }
                    return prepared.materialize(abort)
                  },
                },
              }
            },
          },
        },
      }
    },
  }
  const assembly = createTestModelDependencies({
    ...f.options,
    start: '2026-10-19T00:00:00Z',
    maxWaiters: 2,
    maxQueued: 10,
    sends: [],
    sending: { credentials: f.credentials, sources: [f.source] },
  })
  const stored = assembly.dependencies.commands
  const send = assembly.controls.send.createSender({
    resources,
    prepareAttempts: ATTEMPTS,
    commands: {
      ...stored,
      async recordMaterialization(input) {
        if (!outdated) return stored.recordMaterialization(input)
        const { operation, expected: revision } = input
        return { failure: { kind: 'conflict', operation, revision } }
      },
    },
  })
  const retry = createDefaultRetryPolicy<typeof f.principal>({
    adoption: f.request.retryPolicy,
    policy: { maxAttempts: 8, maxElapsedMs: 600_000, delaysMs: [1], jitter: 0 },
    replayResend: { max: 1 },
    sizeResend: { max: 1 },
    clock: assembly.dependencies.clock,
    random: () => 0,
  })
  const provider = createModelRuntime({ ...assembly.dependencies, send, retry }, configuration)
  unbox(await provider.runtime.calls.admit(f.admit))
  const claim = (name = 'claim'): ModelDriveInput<typeof f.principal> => ({
    ...f.admit,
    operation: op(name),
    instance: instance(),
    continuity: proof(f.admit.call),
  })
  const { commands } = assembly.dependencies
  return {
    f,
    drive: (abort = signal()) => provider.driver.drive(claim(), abort),
    state: async (): Promise<CallState> => unbox(await commands.loadRecovery(f.admit)).state,
    dispatches: async () => unbox(await commands.dispatches(f.admit)),
  }
}

const AWAY: ModelFailure = { kind: 'unavailable', dependency: 'media', diagnostic: 'away' }

const thrown = (): never => {
  throw new RangeError(`Invalid count value: ${CANARY}\n    at ${CANARY} (secret.ts:1:2)`)
}

it.each([
  ['acquire', []],
  ['prepare', ['resource']],
  ['materialize', ['prepared', 'resource']],
] as const)(
  'a call whose %s always throws ends as failed after the tries it has, and nothing went out',
  async (stage, released) => {
    const w = await failing(stage, thrown)
    const said = expect.stringMatching(
      /^transport-prepare-threw: RangeError at thrown send-prepare-throws\.spec\.ts:\d+$/u,
    )
    for (let tries = 1; tries < ATTEMPTS; tries += 1) {
      expect(await w.drive()).toEqual({
        failure: { kind: 'unavailable', dependency: 'model-send', diagnostic: said },
      })
      expect(w.f.events).toEqual(Array.from({ length: tries }, () => released).flat())
    }
    expect(await w.drive()).toEqual({ ok: undefined })
    const state = await w.state()
    expect(state).toMatchObject({
      phase: 'settled',
      settlement: {
        termination: {
          kind: 'failed',
          fault: { cause: 'unclassified', diagnostic: said, upstreamStatus: null, unsent: true },
        },
      },
    })
    const dispatches = await w.dispatches()
    expect(dispatches).toHaveLength(1)
    expect(dispatches[0]).toMatchObject({ send: 'not-sent', materialization: null })
    expect(JSON.stringify([state, dispatches])).not.toContain(CANARY)
    expect(w.f.counts()).toMatchObject({ starts: 0 })
    expect(w.f.events).toEqual(Array.from({ length: ATTEMPTS }, () => released).flat())
  },
)

it.each(['acquire', 'prepare', 'materialize'] as const)(
  'a dependency that says at %s that it is not there is waited for, however often, and the call completes',
  async stage => {
    let away = 2 * ATTEMPTS
    const w = await failing(stage, () => (away-- > 0 ? AWAY : null))
    for (let tries = 0; tries < 2 * ATTEMPTS; tries += 1)
      expect(await w.drive()).toMatchObject({ failure: { dependency: 'media' } })
    await w.drive()
    expect(await w.state()).toMatchObject({ phase: 'settled' })
    expect(w.f.counts()).toMatchObject({ starts: 1 })
  },
)

it.each(['acquire', 'prepare', 'materialize'] as const)(
  'a dependency that is not there at %s between two throws does not give the send new tries',
  async stage => {
    const faults = [thrown, () => AWAY, thrown, () => AWAY, () => AWAY, thrown]
    const w = await failing(stage, () => faults.shift()?.() ?? null)
    while (faults.length > 1) expect(await w.drive()).toHaveProperty('failure')
    expect(await w.state()).not.toMatchObject({ phase: 'settled' })
    expect(await w.drive()).toEqual({ ok: undefined })
    expect(await w.state()).toMatchObject({
      phase: 'settled',
      settlement: { termination: { kind: 'failed', fault: { cause: 'unclassified' } } },
    })
    expect(w.f.counts()).toMatchObject({ starts: 0 })
  },
)

it('a prepared request that the store finds outdated does not give the send new tries', async () => {
  const faults = [thrown, () => null, thrown, () => null, thrown]
  const w = await failing('materialize', () => faults.shift()?.() ?? null, true)
  while (faults.length > 1) expect(await w.drive()).toHaveProperty('failure')
  expect(await w.drive()).toEqual({ ok: undefined })
  expect(await w.state()).toMatchObject({ phase: 'settled' })
})

it('a send that also fails to give its resources back has the same number of tries', async () => {
  const w = await failing('materialize', thrown)
  w.f.releaseFailures.add('resource')
  for (let tries = 1; tries < ATTEMPTS; tries += 1)
    expect(await w.drive()).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'resource-release-failed' },
    })
  expect(await w.drive()).toEqual({ ok: undefined })
  expect(await w.state()).toMatchObject({ phase: 'settled' })
})

it('a fault that passes within the tries does not end the call', async () => {
  let throws = ATTEMPTS - 1
  const w = await failing('materialize', () => (throws-- > 0 ? thrown() : null))
  for (let tries = 1; tries < ATTEMPTS; tries += 1)
    expect(await w.drive()).toHaveProperty('failure')
  await w.drive()
  expect(w.f.counts()).toMatchObject({ starts: 1 })
})

it('a throw of a send that was stopped does not count', async () => {
  let abort = new AbortController()
  let throws = 2 * ATTEMPTS
  const w = await failing('materialize', () => {
    if (throws-- <= 0) return null
    abort.abort()
    return thrown()
  })
  for (let tries = 0; tries < 2 * ATTEMPTS; tries += 1) {
    abort = new AbortController()
    await w.drive(abort.signal)
    expect(await w.state()).not.toMatchObject({ phase: 'settled' })
  }
  await w.drive()
  expect(w.f.counts()).toMatchObject({ starts: 1 })
})
