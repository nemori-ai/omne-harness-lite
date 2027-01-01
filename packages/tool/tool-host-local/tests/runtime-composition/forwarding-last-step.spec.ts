// The last step of a call that forwarded, when it cannot be done at once: it waits longer each time, it is done once, and
// it stays owed for the process that comes after.
import { expect, it } from 'vitest'
import { canonicalDigest, hostKey, type LedgerCommitInput } from '@omne-harness/tool'
import {
  encodeToolInvocationRef,
  resolveToolInvocationRef,
  type ToolControl,
} from '@omne-harness/tool-contract'
import { forwardingConsumer, isSeal, sourceDomain } from '../../src/invocation-forwarding.ts'
import { leftKey } from '../../src/late-outcomes.ts'
import { invocationSourceIdentities } from '../../src/source-identities.ts'
import { accepted, fixture, unbox } from './fixture.ts'

const WITHDRAWN = { kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** A parent whose target gets its answer from the test, and whose own answer waits for the test. */
async function forwarding(preparation?: () => Promise<void>) {
  const ends = Promise.withResolvers<string>()
  const held = Promise.withResolvers<void>()
  const world = await fixture(() => ends.promise, undefined, 4, true, undefined, preparation)
  world.answering.held = () => held.promise
  const { tenantA: tenant, store } = world
  const parent = accepted(await world.api.invoke(world.forwardInvocation('last-step')))
  const { call } = unbox(resolveToolInvocationRef(parent, tenant))
  const consumer = forwardingConsumer(call)
  const place = sourceDomain(tenant, consumer)
  const target = unbox(
    encodeToolInvocationRef({ tenant, ...invocationSourceIdentities(tenant, consumer) }),
  )
  const { commit } = store
  let isAway = false
  let refused = 0
  store.commit = async (input: LedgerCommitInput) => {
    const isPlace = canonicalDigest(input.domain) === canonicalDigest(place)
    if (!isAway || !isPlace) return commit(input)
    refused += 1
    return { kind: 'unavailable', diagnostic: 'offline' }
  }
  const known = () => world.plugins.diagnostics().executor?.knownCalls
  return {
    world,
    parent,
    target,
    ends,
    known,
    async withdraw(intent: ToolControl = WITHDRAWN) {
      const answer = await world.api.commands.control({ ...world.query(parent), intent })
      expect(answer).toMatchObject({ kind: 'committed' })
      await world.settledState(parent)
    },
    /** The target ended and what came of it is saved, while its parent still waits. */
    async targetIsSaved() {
      await expect.poll(() => world.launches()).toBe(1)
      ends.resolve('came')
      await world.settledState(target)
      await expect.poll(known).toBe(1)
    },
    /** The place of the parent cannot be written from now on, or can again. */
    placeIsAway: () => {
      isAway = true
    },
    /** The last step was tried, by then the consumer of the parent has its result. */
    lastStepIsTried: () => expect.poll(() => refused).toBeGreaterThan(2),
    async isSealed() {
      const read = await store.read(place)
      return read.kind === 'complete' && read.records.some(isSeal)
    },
    async isLeft() {
      const read = await store.readRecord(place, hostKey(leftKey(consumer)))
      return read.kind === 'complete' && read.record !== null
    },
    /** The process ends with what it kept in memory, and another one comes. */
    async restarted() {
      await world.plugins.close()
      isAway = false
      world.telling.heard = true
      const next = await world.newExecutor({ sources: world.makeSources() })
      await next.receive()
      return next
    },
    async close() {
      ends.resolve('cleanup')
      held.resolve()
      isAway = false
      await world.close()
    },
  }
}

it('an outcome nobody can be told of now is tried again after waits that double, and told once when it can', async () => {
  const f = await forwarding()
  try {
    await f.targetIsSaved()
    f.world.telling.heard = false
    await f.withdraw()
    const { outcomes } = f.world
    await expect.poll(() => outcomes.length).toBeGreaterThan(0)
    const before = outcomes.length
    await pause(1_200)
    // From 10 ms, doubled: at most eight waits end in that time.
    expect(outcomes.length - before).toBeLessThanOrEqual(8)
    expect(f.known()).toBe(1)
    const tried = outcomes.length
    f.world.telling.heard = true
    await expect.poll(f.known, { timeout: 5_000 }).toBe(0)
    expect(outcomes).toHaveLength(tried + 1)
    expect(new Set(outcomes.map(({ request }) => request)).size).toBe(1)
    expect(f.world.plugins.diagnostics().executor?.pacedDeliveries).toBe(0)
  } finally {
    await f.close()
  }
})

it('a process that ends before the outcome was told leaves that to the next one, which tells it once', async () => {
  const f = await forwarding()
  try {
    await f.targetIsSaved()
    f.world.telling.heard = false
    await f.withdraw()
    const { outcomes } = f.world
    await expect.poll(() => outcomes.length).toBeGreaterThan(0)
    const tried = outcomes.length
    const next = await f.restarted()
    try {
      await expect.poll(() => outcomes.length, { timeout: 5_000 }).toBe(tried + 1)
      await expect.poll(() => next.plugins.diagnostics().executor?.knownCalls).toBe(0)
      expect(outcomes).toHaveLength(tried + 1)
    } finally {
      await next.close()
    }
  } finally {
    await f.close()
  }
})

it.each([
  ['stopped', true],
  ['not sure', false],
] as const)(
  'a process that ends before the place of a parent that was %s is sealed leaves that to the next one',
  async (_, isStopped) => {
    const gate = Promise.withResolvers<void>()
    const f = await forwarding(() => gate.promise)
    try {
      f.placeIsAway()
      if (isStopped) await f.withdraw()
      else await f.world.settledState(f.parent)
      await f.lastStepIsTried()
      expect(await f.isSealed()).toBe(false)
      const next = await f.restarted()
      try {
        await expect.poll(f.isSealed, { timeout: 5_000 }).toBe(true)
        await expect.poll(() => next.plugins.diagnostics().executor?.knownCalls).toBe(0)
        expect(f.world.launches()).toBe(0)
      } finally {
        await next.close()
      }
    } finally {
      gate.resolve()
      await f.close()
    }
  },
)

it('a process that ends before a parent that was not sure left its running target leaves the mark to the next one', async () => {
  const f = await forwarding()
  try {
    await expect.poll(() => f.world.launches()).toBe(1)
    f.placeIsAway()
    await f.world.settledState(f.parent)
    expect(f.world.forwarded).toMatchObject([{ kind: 'pending' }])
    expect(f.world.forwarded[0]).not.toHaveProperty('told')
    await f.lastStepIsTried()
    expect(await f.isLeft()).toBe(false)
    const next = await f.restarted()
    try {
      await expect.poll(f.isLeft, { timeout: 5_000 }).toBe(true)
    } finally {
      await next.close()
    }
  } finally {
    await f.close()
  }
})

it('a process that ends before the control of a stopped parent was sent on leaves that to the next one', async () => {
  const f = await forwarding()
  try {
    await expect.poll(() => f.world.launches()).toBe(1)
    f.placeIsAway()
    await f.withdraw()
    await f.lastStepIsTried()
    expect(await f.isLeft()).toBe(false)
    const controls = async (api: typeof f.world.api) => {
      const found = unbox(await api.queries.lookup(f.world.query(f.target)))
      return found.kind === 'found' ? found.state.controls.map(({ intent }) => intent) : []
    }
    expect(await controls(f.world.api)).toEqual([])
    const next = await f.restarted()
    try {
      await expect.poll(() => controls(next.api), { timeout: 5_000 }).toEqual([WITHDRAWN])
      expect(await f.isLeft()).toBe(true)
    } finally {
      await next.close()
    }
  } finally {
    await f.close()
  }
})
