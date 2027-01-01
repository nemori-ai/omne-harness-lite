// How a call that forwards ends reaches the call it forwarded, only by a control and never by the host that stops.
import { expect, it } from 'vitest'
import {
  encodeToolInvocationRef,
  resolveToolInvocationRef,
  type ToolControl,
} from '@omne-harness/tool-contract'
import { forwardingConsumer } from '../../src/invocation-forwarding.ts'
import { invocationSourceIdentities } from '../../src/source-identities.ts'
import { accepted, fixture, unbox } from './fixture.ts'

const WITHDRAWN = { kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const
const STOPPED = { kind: 'stop' } as const
const NEW_INPUT = { kind: 'background', otherwise: 'withdraw', by: 'new-input' } as const

/** A parent that is still in its execute while its target runs. */
async function forwarding(options: { canGoOn?: boolean; limitMs?: number } = {}) {
  const ends = Promise.withResolvers<string>()
  const held = Promise.withResolvers<void>()
  const world = await fixture(
    () => ends.promise,
    undefined,
    4,
    true,
    undefined,
    undefined,
    undefined,
    base => base,
    undefined,
    options.canGoOn === true,
  )
  world.answering.held = () => held.promise
  const asked = world.forwardInvocation('controlled')
  const { limits } = asked.request
  const foregroundMs = options.limitMs ?? limits.foregroundMs
  const request = { ...asked.request, limits: { ...limits, foregroundMs } }
  const parent = accepted(await world.api.invoke({ ...asked, request }))
  const { tenantA: tenant } = world
  const { call } = unbox(resolveToolInvocationRef(parent, tenant))
  const ids = invocationSourceIdentities(tenant, forwardingConsumer(call))
  const target = unbox(encodeToolInvocationRef({ tenant, ...ids }))
  await expect.poll(() => world.launches()).toBe(1)
  const control = async (reference: typeof parent, intent: ToolControl) =>
    expect(await world.api.commands.control({ ...world.query(reference), intent })).toMatchObject({
      kind: 'committed',
    })
  const targetState = async () => {
    const found = unbox(await world.api.queries.lookup(world.query(target)))
    if (found.kind !== 'found') throw new Error('the target is gone')
    return found.state
  }
  const over = () =>
    expect.poll(() => world.plugins.diagnostics().executor?.pacedDeliveries).toBe(0)
  const close = async () => {
    ends.resolve('cleanup')
    held.resolve()
    await world.close()
  }
  const { ref: scope } = world.forwardInvocation('any').request.requesterScope
  const release = () => held.resolve()
  return { world, scope, release, ends, parent, target, control, targetState, over, close }
}

it('a parent withdrawn with its Run withdraws the target that runs in the foreground, once, and nobody is woken', async () => {
  const f = await forwarding()
  try {
    await f.control(f.parent, WITHDRAWN)
    const { terminal, controls } = await f.world.settledState(f.target)
    expect(terminal).toMatchObject({ kind: 'interrupted', cause: { withdrawn: true } })
    expect(controls.map(({ intent }) => intent)).toEqual([WITHDRAWN])
    await expect.poll(() => f.world.outcomes.length).toBe(1)
    expect(f.world.outcomes[0]).toMatchObject({ wake: false })
  } finally {
    await f.close()
  }
})

it.each([
  ['withdrawn', WITHDRAWN, 0],
  ['stopped', STOPPED, 1],
] as const)(
  'a target in the background, its parent %s: it is asked to stop %s',
  async (_, intent, stops) => {
    const f = await forwarding({ canGoOn: true })
    try {
      await f.control(f.target, { kind: 'background', otherwise: 'reject', by: 'person' })
      await f.control(f.parent, intent)
      await expect
        .poll(async () => (await f.targetState()).controls.map(control => control.intent))
        .toContainEqual(intent)
      const { controls, phase } = await f.targetState()
      expect(controls.filter(({ progress }) => progress.kind === 'rejected')).toHaveLength(
        1 - stops,
      )
      if (stops === 0) expect(phase).toBe('running')
      f.ends.resolve('ended')
      const state = await f.world.settledState(f.target)
      expect(state.terminal.kind).toBe(stops === 0 ? 'completed' : 'interrupted')
    } finally {
      await f.close()
    }
  },
)

it('new input while the parent waits: a target that may go on in the background does, and its outcome wakes once', async () => {
  const f = await forwarding({ canGoOn: true })
  try {
    await f.control(f.parent, NEW_INPUT)
    await expect.poll(async () => (await f.targetState()).relation).toBe('background')
    f.ends.resolve('ended')
    expect((await f.world.settledState(f.target)).terminal.kind).toBe('completed')
    await f.over()
    expect(f.world.outcomes).toMatchObject([{ wake: true }])
  } finally {
    await f.close()
  }
})

it('new input while the parent waits: a target that cannot go on is withdrawn, and nobody is woken', async () => {
  const f = await forwarding()
  try {
    await f.control(f.parent, NEW_INPUT)
    expect((await f.world.settledState(f.target)).terminal.kind).toBe('interrupted')
    await expect.poll(() => f.world.outcomes.length).toBe(1)
    await f.over()
    expect(f.world.outcomes).toMatchObject([{ wake: false }])
  } finally {
    await f.close()
  }
})

it('a target that was stopped, and came to its longest time before it ended, wakes nobody', async () => {
  const f = await forwarding({ limitMs: 1_500 })
  try {
    f.release()
    await f.world.settledState(f.parent)
    await f.control(f.target, STOPPED)
    const { terminal, controls } = await f.world.settledState(f.target)
    expect(terminal).toEqual({ kind: 'interrupted', cause: { kind: 'foreground-limit' } })
    expect(controls.map(({ intent }) => intent.kind)).toEqual(['stop', 'background'])
    f.ends.resolve('ended')
    await expect.poll(() => f.world.outcomes.length).toBe(1)
    await f.over()
    expect(f.world.outcomes).toMatchObject([{ wake: false }])
  } finally {
    await f.close()
  }
})

it('a host that stops controls no target', async () => {
  const f = await forwarding()
  try {
    f.world.answering.held = async () => {}
    const closing = f.world.forwarding.close()
    await expect.poll(() => f.world.forwarded.length).toBe(1)
    await f.over()
    expect((await f.targetState()).controls).toEqual([])
    f.ends.resolve('ended')
    await f.world.settledState(f.target)
    void closing
  } finally {
    await f.close()
  }
})

it('the calls of a scope whose parents ended are listed while they go on, read by what goes on and not by what was', async () => {
  const f = await forwarding()
  const { world } = f
  const { scope } = f
  try {
    const listed = async (at = scope) =>
      unbox(await world.api.forwarded!({ ...world.query(f.parent), scope: at }))
    expect(await listed()).toEqual([])
    f.release()
    await world.settledState(f.parent)
    expect(await listed()).toMatchObject([{ reference: f.target, state: { phase: 'running' } }])
    expect(await listed('another-scope' as typeof scope)).toEqual([])
    f.ends.resolve('ended')
    await world.settledState(f.target)
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
    expect(await listed()).toEqual([])

    const reads = async () => {
      let count = 0
      const { readRecord } = world.store
      world.store.readRecord = (domain, key) => ((count += 1), readRecord(domain, key))
      await listed()
      world.store.readRecord = readRecord
      return count
    }
    const before = await reads()
    world.answering.held = async () => {}
    for (let past = 0; past < 3; past++) {
      const parent = accepted(await world.api.invoke(world.forwardInvocation(`past-${past}`)))
      await world.settledState(parent)
    }
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
    expect(await reads()).toBe(before)
  } finally {
    await f.close()
  }
})
