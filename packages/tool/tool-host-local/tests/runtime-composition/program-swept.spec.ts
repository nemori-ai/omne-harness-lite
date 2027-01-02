import { expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import { fail } from '@omne-harness/operation-result'
import { createToolSweep } from '@omne-harness/tool'
import type {
  DurableEvidence,
  ProgramTools,
  ToolCallId,
  ToolInvocationRef,
} from '@omne-harness/tool-contract'
import type { ToolInstant } from '@omne-harness/tool-contract/provider'
import { createLocalCallRecords } from '../../src/call-records.ts'
import { CONVERGES_MS, configuration } from './fixture.ts'
import { programWorld } from './program-fixture.ts'

type World = Awaited<ReturnType<typeof programWorld>>

const object = (fields: Readonly<Record<string, string | boolean>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(fields).map(([key, value]) => ({
    key,
    value: typeof value === 'string' ? { kind: 'string', value } : { kind: 'boolean', value },
  })),
})
/** Goes on when it is asked to stop, until the gate `late` opens. */
const sayDeaf = (tools: ProgramTools) =>
  tools.call({
    ordinal: 1,
    entry: 'Echo.say',
    arguments: object({ text: 'slow', hold: 'late', deaf: true }),
  })

const proof = (instance: string): DurableEvidence => ({
  owner: 'program-swept-spec',
  record: 'state-lock',
  revision: '1',
  digest: `instance:${instance}`,
})

const graceMs = configuration.offloading.orphanGraceMs
/** Sweeps as often as a deployment would over an hour, and says which calls still have a record. */
function sweeping(world: World, hostRecords = createLocalCallRecords(world.store)) {
  const sweep = createToolSweep(
    world.store,
    { store: world.bodies, clock: world.clock, permitKey: null } as never,
    8,
    { graceMs, hostRecords },
  )
  let hours = 0
  return async () => {
    const from = Date.now() + hours * 3_600_000
    hours += 1
    for (let at = 1; at <= 60; at += 1) {
      const now = new Date(from + at * graceMs).toISOString() as ToolInstant
      const swept = await sweep.sweep(world.tenant, now, 100)
      if ('failure' in swept) throw new Error(JSON.stringify(swept.failure))
    }
  }
}
type Call = ToolCallId
const recordsOf = async (world: World, call: Call) => {
  const read = await world.store.read({ kind: 'call', tenant: world.tenant, call })
  if (read.kind !== 'complete') throw new Error('unreadable')
  return read.records
}
/** The call is over and its end was taken: what is left of it is for the sweep. */
const isTaken = async (world: World, call: Call) => {
  const records = await recordsOf(world, call)
  const found = records.find(row => row.kind === 'call')
  const state = found?.kind === 'call' ? found.call.state : undefined
  return (
    state?.phase === 'settled' &&
    state.execution.kind !== 'live' &&
    [state.delivery, ...state.supplements.map(({ delivery }) => delivery)].every(
      delivery => delivery?.kind === 'released',
    ) &&
    !records.some(row => row.kind === 'task' && row.task.state === 'pending')
  )
}
const taken = (world: World, call: Call) =>
  expect.poll(() => isTaken(world, call), { timeout: CONVERGES_MS }).toBe(true)
const firstOf = async (world: World, reference: ToolInvocationRef) => {
  const [position] = (await world.table(reference)).positions
  if (position === undefined) throw new Error('no position')
  return position
}

const ENDS = {
  'throws after the call was made': null,
  'is stopped': { kind: 'stop' },
  'is withdrawn with its turn': { kind: 'withdraw', reach: 'all' },
} as const

it.each(Object.entries(ENDS))(
  'the record of a program that %s stays while a call of it still runs, and both go once that call ended',
  async (_how, intent) => {
    const world: World = await programWorld({
      script: async tools => {
        const answer = sayDeaf(tools)
        await expect.poll(() => world.said).toEqual(['slow'])
        if (intent === null) throw new Error('the program gave up')
        await answer
        return 'not reached as a completion'
      },
      settle: false,
    })
    try {
      const reference = await world.start('ends-first')
      const parent = world.callOf(reference)
      await expect.poll(() => world.said).toEqual(['slow'])
      if (intent !== null)
        expect(
          await world.api.commands.control({ ...world.query(reference), intent }),
        ).toMatchObject({ kind: 'committed' })
      await taken(world, parent)
      const { child } = await firstOf(world, reference)
      const sweep = sweeping(world)
      await sweep()
      expect(await firstOf(world, reference)).toMatchObject({ state: 'handed' })
      world.gate('late').resolve()
      await taken(world, child)
      expect(await firstOf(world, reference)).toMatchObject({ state: 'retained' })
      await sweep()
      expect([await recordsOf(world, parent), await recordsOf(world, child)]).toEqual([[], []])
    } finally {
      await world.close()
    }
  },
)

/** A program that completes: the call it made was ended for it after a moment in front, and goes on. */
async function completedOver(world: World) {
  const { reference } = await world.run('completes')
  const parent = world.callOf(reference)
  await taken(world, parent)
  const { child, ...position } = await firstOf(world, reference)
  expect(position).toMatchObject({ state: 'retained', terminal: { kind: 'interrupted' } })
  return { parent, child }
}
const inFront = () =>
  programWorld({
    childForegroundMs: 50,
    script: async tools => JSON.stringify(await sayDeaf(tools)),
  })

it('the record of a program that completed stays while a call it was told the end of still runs, and both go once that call ended', async () => {
  const world: World = await inFront()
  try {
    const { parent, child } = await completedOver(world)
    const sweep = sweeping(world)
    await sweep()
    expect((await recordsOf(world, parent)).length).toBeGreaterThan(0)
    world.gate('late').resolve()
    await taken(world, child)
    await sweep()
    expect([await recordsOf(world, parent), await recordsOf(world, child)]).toEqual([[], []])
  } finally {
    await world.close()
  }
})

it('the record of a program goes, too, once such a call is lost with its process: no later end comes to its position', async () => {
  const world: World = await inFront()
  let next: Awaited<ReturnType<World['newExecutor']>> | null = null
  try {
    const { parent, child } = await completedOver(world)
    await world.plugins.close()
    next = await world.newExecutor({ lostContact: proof })
    await taken(world, child)
    const places = (await recordsOf(world, parent)).filter(row => row.kind === 'position')
    expect(places).toMatchObject([{ position: { late: false } }])
    await sweeping(world)()
    expect([await recordsOf(world, parent), await recordsOf(world, child)]).toEqual([[], []])
  } finally {
    await next?.close()
    await world.close()
  }
})

it('a call whose records at the host cannot be read keeps no other from going', async () => {
  const world: World = await programWorld({ script: async () => 'done' })
  try {
    const calls: Call[] = []
    for (const position of ['first', 'second']) {
      calls.push(world.callOf((await world.run(position)).reference))
      await taken(world, calls.at(-1)!)
    }
    const [first, second] = calls as [Call, Call]
    const remove = createLocalCallRecords(world.store)
    let isBroken = true
    const sweep = sweeping(world, (tenant, call, request) =>
      isBroken && call === first
        ? Promise.resolve(
            fail({ kind: 'unavailable' as const, dependency: 'ledger-store', diagnostic: 'down' }),
          )
        : remove(tenant, call, request),
    )
    await sweep()
    expect((await recordsOf(world, first)).length).toBeGreaterThan(0)
    expect(await recordsOf(world, second)).toEqual([])
    isBroken = false
    await sweep()
    expect(await recordsOf(world, first)).toEqual([])
  } finally {
    await world.close()
  }
})
