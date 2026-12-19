import { expect, it } from 'vitest'
import {
  createModelCommandsCore,
  createModelInitialExecution,
  createModelInitialRun,
  createModelObservationStorage,
  modelCommands,
} from '../src/commands/index.ts'
import { MemoryState } from '../src/testing/state.ts'
import { adoption, fixture, identity, instance, op, unbox } from './memory-fixture.ts'

type Continuity = Parameters<ReturnType<typeof createModelInitialExecution>['continuity']>[0]

function claimed() {
  const f = fixture()
  const run = createModelInitialRun<typeof f.principal>({
    limits: { maxBindings: 2 },
    checkOriginRead: () => ({ ok: undefined }),
  })
  const memory = new MemoryState(f.options)
  const bridge = createModelObservationStorage({
    storage: memory,
    authority: f.options.authority,
    initialRun: run,
    report: () => {},
  })
  const seen: Continuity[] = []
  let initial: ReturnType<typeof createModelInitialExecution<typeof f.principal>>
  const core = createModelCommandsCore(
    {
      ...f.options,
      initialRun: run,
      evidence: f.options.evidence.map(e => ({
        ...e,
        continuity: input => {
          seen.push({ ...input })
          return initial.continuity(input)
        },
      })),
    },
    bridge.storage,
  )
  initial = createModelInitialExecution({ run, core })
  const access = { tenant: f.tenant, principal: f.principal, call: f.admit.call }
  const key = core.identity(access)
  if (typeof key !== 'string') throw new Error('fixture tenant')
  return { f, memory, initial, commands: modelCommands(core), access, key, seen }
}

async function boundContinuity() {
  const t = claimed()
  unbox(await t.commands.admit(t.f.admit))
  const channel = unbox(t.initial.openHost({ instance: instance() }))
  unbox(await channel.commands.claim(unbox(await channel.prepare(t.access))))
  const input = t.seen.at(-1)
  if (!input) throw new Error('fixture continuity')
  return { ...t, channel, input }
}

it('confirms the continuity that the bound claim itself presented', async () => {
  const t = await boundContinuity()
  expect(t.initial.continuity(t.input)).toEqual({ ok: t.input.source })
})

it.each([
  ['another successor', (i: Continuity) => ({ ...i, successor: instance('other') })],
  ['another source record', (i: Continuity) => ({ ...i, source: { ...i.source, record: 'x' } })],
  [
    'an execution already named',
    (i: Continuity) => ({
      ...i,
      execution: { tenant: i.tenant, call: i.call, instance: instance(), generation: '1' },
    }),
  ],
  ['another consumer', (i: Continuity) => ({ ...i, consumer: { ...i.consumer, work: 'other' } })],
  [
    'another request',
    (i: Continuity) => ({
      ...i,
      requestDigest: 'f'.repeat(64),
    }),
  ],
])('denies continuity for %s', async (_name, vary) => {
  const t = await boundContinuity()
  expect(t.initial.continuity(vary(t.input))).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
})

it('denies continuity once the binding closed', async () => {
  const t = await boundContinuity()
  t.channel.close()
  expect(t.initial.continuity(t.input)).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
})

it.each([
  ['another admission', { admission: op('other') }],
  ['another evidence adoption', { owner: { evidence: { ...adoption, revision: 'other' } } }],
] as const)('denies continuity when the stored call has %s', async (_name, change) => {
  const t = await boundContinuity()
  const call = t.memory.documents(t.key).calls.get(t.access.call)
  if (!call) throw new Error('fixture call')
  const owner = 'owner' in change ? { ...call.owner, ...change.owner } : call.owner
  const admission = 'admission' in change ? change.admission : call.admission
  t.memory.publish(t.key, { ...call, owner, admission })
  expect(t.initial.continuity(t.input)).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
})

it('denies continuity of a tenant that does not hold the record', async () => {
  const t = await boundContinuity()
  expect(t.initial.continuity({ ...t.input, tenant: identity('6') })).toMatchObject({
    failure: { kind: 'denied' },
  })
})

it('refuses to bind a first execution when the stored call already names one or lost its body', async () => {
  for (const change of ['execution', 'request'] as const) {
    const t = claimed()
    unbox(await t.commands.admit(t.f.admit))
    const call = t.memory.documents(t.key).calls.get(t.access.call)
    if (!call) throw new Error('fixture call')
    t.memory.publish(
      t.key,
      change === 'execution'
        ? {
            ...call,
            execution: {
              tenant: t.f.tenant,
              call: call.state.call,
              instance: instance(),
              generation: '1',
            },
          }
        : { ...call, request: null },
    )
    const channel = unbox(t.initial.openHost({ instance: instance() }))
    expect(await channel.prepare(t.access)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'successor-unavailable' },
    })
  }
})

it('binds every first call a channel prepares and keeps refusing once the binding closed', async () => {
  const t = claimed()
  const calls = [t.f.admit.call, ...['two', 'three'].map(s => `mcall_${s}`)]
  const channel = unbox(t.initial.openHost({ instance: instance() }))
  const results = []
  for (const [index, call] of calls.entries()) {
    const admit =
      index === 0
        ? t.f.admit
        : { ...t.f.admit, call: call as typeof t.f.admit.call, operation: op(`n${index}`) }
    unbox(await t.commands.admit(admit))
    results.push(await channel.prepare({ ...t.access, call: admit.call }))
  }
  for (const result of results) expect(result).toHaveProperty('ok')
  channel.close()
  expect(await channel.prepare(t.access)).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
})

// maxBindings is a held limit: a channel takes one binding when it opens and gives it back when it closes.
it('takes a binding for each open channel up to the limit, refuses one more, and takes one again after a close', () => {
  const f = fixture()
  const run = createModelInitialRun<typeof f.principal>({
    limits: { maxBindings: 2 },
    checkOriginRead: () => ({ ok: undefined }),
  })
  const memory = new MemoryState(f.options)
  const bridge = createModelObservationStorage({
    storage: memory,
    authority: f.options.authority,
    initialRun: run,
    report: () => {},
  })
  const core = createModelCommandsCore({ ...f.options, initialRun: run }, bridge.storage)
  const initial = createModelInitialExecution({ core, run })
  const full = { failure: { kind: 'unavailable', diagnostic: 'binding-capacity' } }
  const one = unbox(initial.openHost({ instance: instance('one') }))
  const two = unbox(initial.openHost({ instance: instance('two') }))
  expect(initial.openHost({ instance: instance('three') })).toMatchObject(full)
  one.close()
  // A second close of the same channel gives nothing more back.
  one.close()
  const three = unbox(initial.openHost({ instance: instance('three') }))
  expect(initial.openHost({ instance: instance('four') })).toMatchObject(full)
  two.close()
  three.close()
  // Every binding is back: the limit can be filled again, by an instance that was bound before too.
  unbox(initial.openHost({ instance: instance('one') }))
  unbox(initial.openHost({ instance: instance('four') }))
  expect(initial.openHost({ instance: instance('five') })).toMatchObject(full)
})
