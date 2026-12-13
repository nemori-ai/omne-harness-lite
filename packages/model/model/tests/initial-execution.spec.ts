import { expect, it } from 'vitest'
import { decodeDispatchId } from '@omne-harness/model-contract'
import {
  createModelCommandsCore,
  createModelInitialExecution,
  createModelInitialRun,
  createModelObservationStorage,
  modelCommands,
} from '../src/commands/index.ts'
import type { ModelInitialRunAdopt } from '../src/commands/index.ts'
import { MemoryState } from '../src/testing/state.ts'
import { fixture, instance, op, proof, unbox, callId } from './memory-fixture.ts'

/** `share`: the unacknowledged results a tenant may hold, the bound admission has besides this run. */
function assembly(share?: number) {
  const base = fixture()
  const f =
    share === undefined
      ? base
      : {
          ...base,
          options: {
            ...base.options,
            limits: { ...base.options.limits, unacknowledgedResults: share },
          },
        }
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
  let initial: ReturnType<typeof createModelInitialExecution<typeof f.principal>>
  const core = createModelCommandsCore(
    {
      ...f.options,
      initialRun: run,
      evidence: f.options.evidence.map(e => ({
        ...e,
        continuity: input => initial.continuity(input),
      })),
    },
    bridge.storage,
  )
  initial = createModelInitialExecution({ run, core })
  return { f, run, memory, core, initial, commands: modelCommands(core) }
}

/** A later process over the same records: a new run, core and execution, as after a restart. */
function laterProcess(
  f: ReturnType<typeof fixture>,
  memory: MemoryState<ReturnType<typeof fixture>['principal']>,
  adopt?: ModelInitialRunAdopt,
  name = 'later',
) {
  const run = createModelInitialRun<typeof f.principal>({
    limits: { maxBindings: 2 },
    checkOriginRead: () => ({ ok: undefined }),
    ...(adopt === undefined ? {} : { adopt }),
  })
  const bridge = createModelObservationStorage({
    storage: memory,
    authority: f.options.authority,
    initialRun: run,
    report: () => {},
  })
  let initial: ReturnType<typeof createModelInitialExecution<typeof f.principal>>
  const core = createModelCommandsCore(
    {
      ...f.options,
      initialRun: run,
      evidence: f.options.evidence.map(e => ({
        ...e,
        continuity: input => initial.continuity(input),
      })),
    },
    bridge.storage,
  )
  initial = createModelInitialExecution({ run, core })
  return unbox(initial.openHost({ instance: instance(name) }))
}

it('takes over a call an earlier process claimed only with the evidence that nobody holds it', async () => {
  const { f, memory, initial, commands } = assembly()
  unbox(await commands.admit(f.admit))
  const access = { tenant: f.tenant, principal: f.principal, call: f.admit.call }
  const first = unbox(initial.openHost({ instance: instance('earlier') }))
  const earlier = unbox(await first.commands.claim(unbox(await first.prepare(access))))
  const missing = { failure: { diagnostic: 'initial-record-missing' } }
  expect(await laterProcess(f, memory).prepare(access)).toMatchObject(missing)
  expect(await laterProcess(f, memory, () => null).prepare(access)).toMatchObject(missing)
  const asked: unknown[] = []
  const held = { owner: 'test', record: 'state-lock', revision: '1', digest: 'held' }
  const later = laterProcess(f, memory, target => {
    asked.push(target)
    return held
  })
  const prepared = unbox(await later.prepare(access))
  expect(asked).toEqual([{ tenant: f.tenant, call: f.admit.call }])
  expect(prepared.instance).toBe(instance('later'))
  const execution = unbox(await later.commands.claim(prepared))
  expect(execution.instance).toBe(instance('later'))
  expect(BigInt(execution.generation)).toBeGreaterThan(BigInt(earlier.generation))
  expect(unbox(await later.prepare(access))).toEqual(prepared)
  expect(await first.prepare(access)).toMatchObject({
    failure: { diagnostic: 'successor-unavailable' },
  })
})

it('takes over a call an earlier process left settled with its body released: what is left of it needs no execution', async () => {
  const { f, memory, core, initial, commands } = assembly()
  unbox(await commands.admit(f.admit))
  const access = { tenant: f.tenant, principal: f.principal, call: f.admit.call }
  const first = unbox(initial.openHost({ instance: instance('earlier') }))
  unbox(await first.commands.claim(unbox(await first.prepare(access))))
  const key = core.identity(access)
  if (typeof key !== 'string') throw new Error('fixture tenant')
  const call = memory.documents(key).calls.get(access.call)
  if (!call) throw new Error('fixture call')
  const held = { owner: 'test', record: 'state-lock', revision: '1', digest: 'held' }
  const released = { ...call, request: null }

  memory.publish(key, released)
  expect(await laterProcess(f, memory, () => held).prepare(access)).toMatchObject({
    failure: { diagnostic: 'successor-unavailable' },
  })

  memory.publish(key, { ...released, state: { ...call.state, phase: 'settled' } as never })
  const prepared = unbox(await laterProcess(f, memory, () => held).prepare(access))
  expect(prepared.instance).toBe(instance('later'))
})

it('takes over every call an earlier process left, however many', async () => {
  const { f, memory, commands } = assembly(100)
  const admits = Array.from({ length: 40 }, (_, index) => ({
    ...f.admit,
    call: callId(`left-${String(index)}`),
    operation: op(`admit-left-${String(index)}`),
  }))
  for (const admit of admits) unbox(await commands.admit(admit))
  const held = () => ({ owner: 'test', record: 'state-lock', revision: '1', digest: 'held' })
  const later = laterProcess(f, memory, held, 'small')
  for (const admit of admits)
    unbox(await later.prepare({ tenant: f.tenant, principal: f.principal, call: admit.call }))
})

it('refuses the claim of a second taker once the first took the call over', async () => {
  const { f, memory, initial, commands } = assembly()
  unbox(await commands.admit(f.admit))
  const access = { tenant: f.tenant, principal: f.principal, call: f.admit.call }
  const earlier = unbox(initial.openHost({ instance: instance('earlier') }))
  unbox(await earlier.commands.claim(unbox(await earlier.prepare(access))))
  const held = () => ({ owner: 'test', record: 'state-lock', revision: '1', digest: 'held' })
  const one = laterProcess(f, memory, held, 'one')
  const two = laterProcess(f, memory, held, 'two')
  const first = unbox(await one.prepare(access))
  const second = unbox(await two.prepare(access))
  unbox(await one.commands.claim(first))
  expect(await two.commands.claim(second)).toMatchObject({ failure: {} })
})

it('a confirmed new admit supplies a narrow origin and one stable private claim, even after body release', async () => {
  const { f, memory, core, initial, commands } = assembly()
  const channel = unbox(initial.openHost({ instance: instance() }))
  const access = { tenant: f.tenant, principal: f.principal, call: f.admit.call }
  expect(await channel.prepare(access)).toMatchObject({
    failure: { diagnostic: 'initial-record-missing' },
  })
  unbox(await commands.admit(f.admit))
  expect(unbox(await initial.readAcceptance(access))).toEqual({
    tenant: f.tenant,
    call: f.admit.call,
    initiator: { owner: 'identity', subject: 'trusted', revision: '1' },
    consumer: f.admit.consumer,
  })
  const prepared = unbox(await channel.prepare(access))
  expect(await commands.claim(prepared)).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
  const execution = unbox(await channel.commands.claim(prepared))
  expect(channel.qualifyExecution({ ...execution })).toHaveProperty('ok')
  const key = core.identity(access)
  if (typeof key !== 'string') throw new Error('tenant')
  const original = memory.documents(key).calls.get(access.call)
  if (!original) throw new Error('call')
  memory.publish(key, { ...original, request: null })
  expect(unbox(await channel.prepare(access))).toEqual(prepared)
  expect(await channel.commands.claim(prepared)).toEqual({ ok: execution })
  const other = unbox(initial.openHost({ instance: instance('other') }))
  expect(await other.prepare(access)).toMatchObject({ failure: { kind: 'unavailable' } })
  expect(await other.commands.claim(prepared)).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
  channel.close()
  expect(channel.qualifyExecution(execution)).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
})

it('ends a keep-alive through the channel the execution holds, where a claim under another operation is refused', async () => {
  const { f, initial, commands } = assembly()
  const channel = unbox(initial.openHost({ instance: instance() }))
  const access = { tenant: f.tenant, principal: f.principal, call: f.admit.call }
  unbox(await commands.admit(f.admit))
  const prepared = unbox(await channel.prepare(access))
  const execution = unbox(await channel.commands.claim(prepared))
  expect(await channel.commands.claim({ ...prepared, operation: op('claim-anew') })).toEqual({
    failure: { kind: 'denied', action: 'execution-channel' },
  })
  const dispatch = unbox(decodeDispatchId('mdisp_left'))
  expect(
    await channel.commands.endKeepAlive({ ...execution, operation: op('end'), dispatch }),
  ).toEqual({ failure: { kind: 'invalid', field: 'dispatch', reason: 'not-found' } })
  expect(
    await commands.endKeepAlive({ ...execution, operation: op('end-unbound'), dispatch }),
  ).toEqual({ failure: { kind: 'denied', action: 'execution-channel' } })
})

it('unknown admission is not first-run authority until the original operation really confirms', async () => {
  const { f, memory, initial, commands } = assembly()
  const channel = unbox(initial.openHost({ instance: instance() }))
  const access = { tenant: f.tenant, principal: f.principal, call: f.admit.call }
  memory.control.injectUnknown({ ...f.admit, method: 'admit', effect: 'applied' })
  expect(await commands.admit(f.admit)).toMatchObject({ failure: { kind: 'commit-unknown' } })
  expect(await channel.prepare(access)).toMatchObject({ failure: { kind: 'unavailable' } })
  memory.control.reveal({ ...f.admit, result: 'committed' })
  unbox(await commands.query({ ...access, operation: f.admit.operation }))
  expect(await channel.prepare(access)).toHaveProperty('ok')
})

it('admits however many calls are in flight, and replay cannot manufacture a missing process record', async () => {
  const { f, memory, commands } = assembly(2000)
  for (let index = 0; index < 1100; index += 1)
    unbox(
      await commands.admit({
        ...f.admit,
        call: callId(`flight-${String(index)}`),
        operation: op(`flight-${String(index)}`),
      }),
    )
  unbox(await commands.admit(f.admit))
  const run = createModelInitialRun<typeof f.principal>({
    limits: { maxBindings: 1 },
    checkOriginRead: () => ({ ok: undefined }),
  })
  const bridge = createModelObservationStorage({
    storage: memory,
    authority: f.options.authority,
    initialRun: run,
    report: () => {},
  })
  const core = createModelCommandsCore({ ...f.options, initialRun: run }, bridge.storage)
  const restarted = createModelInitialExecution({ run, core })
  unbox(await modelCommands(core).admit(f.admit))
  expect(await unbox(restarted.openHost({ instance: instance() })).prepare(f.admit)).toMatchObject({
    failure: { diagnostic: 'initial-record-missing' },
  })
})

it('parallel channels retain separate claim inputs and cloned gates never grant execution writes', async () => {
  const { f, core, initial, commands } = assembly()
  const a = unbox(initial.openHost({ instance: instance('a') }))
  const b = unbox(initial.openHost({ instance: instance('b') }))
  const second = { ...f.admit, call: callId('two'), operation: op('two') }
  await Promise.all([commands.admit(f.admit), commands.admit(second)])
  const [first, next] = await Promise.all([a.prepare(f.admit), b.prepare(second)])
  const [x, y] = await Promise.all([a.commands.claim(unbox(first)), b.commands.claim(unbox(next))])
  const left = unbox(x)
  const right = unbox(y)
  expect(a.qualifyExecution({ ...left })).toHaveProperty('ok')
  expect(a.qualifyExecution(right)).toMatchObject({ failure: { kind: 'denied' } })
  expect(b.qualifyExecution({ ...right })).toHaveProperty('ok')
  const forged = modelCommands(core, {
    claim: () => ({ ok: undefined }),
    execution: () => ({ ok: { owner: 'forged', subject: 'forged', revision: '1' } }),
  })
  expect(await forged.claim(unbox(first))).toMatchObject({
    failure: { action: 'execution-channel' },
  })
  expect(await forged.advanceCleanup({ ...left, operation: op('forged') })).toMatchObject({
    failure: { action: 'execution-channel' },
  })
  f.denied.add('recovery')
  expect(await a.prepare(f.admit)).toEqual({ failure: { kind: 'denied', action: 'recovery' } })
  expect(await a.commands.claim(unbox(first))).toEqual({
    failure: { kind: 'denied', action: 'recovery' },
  })
})

it('only the original run object and explicit positive limits are accepted', () => {
  const { f, run, memory } = assembly()
  expect(() =>
    createModelCommandsCore({ ...f.options, initialRun: structuredClone(run) }, memory),
  ).toThrow(TypeError)
  for (const maxBindings of [0, -1, Infinity, 1.5])
    expect(() =>
      createModelInitialRun({
        limits: { maxBindings },
        checkOriginRead: () => ({ ok: undefined }),
      }),
    ).toThrow(RangeError)
})

it('cannot turn a stored old call into a first admission through run or constructor reflection', async () => {
  const f = fixture()
  const memory = new MemoryState(f.options)
  unbox(await modelCommands(memory.core).admit(f.admit))
  const options = {
    limits: { maxBindings: 1 },
    checkOriginRead: () => ({ ok: undefined }),
  }
  const run = createModelInitialRun<typeof f.principal>(options)
  const bridge = createModelObservationStorage({
    storage: memory,
    authority: f.options.authority,
    initialRun: run,
    report: () => {},
  })
  const core = createModelCommandsCore({ ...f.options, initialRun: run }, bridge.storage)
  const initial = createModelInitialExecution({ run, core })
  const channel = unbox(initial.openHost({ instance: instance() }))
  const tenant = core.identity(f.admit)
  if (typeof tenant !== 'string') throw new Error('tenant')
  const call = memory.documents(tenant).calls.get(f.admit.call)
  if (!call) throw new Error('stored call')
  const fingerprint = 'chosen-by-reflection'
  const begin = Reflect.get(run, 'beginAdmission')
  const finish = Reflect.get(run, 'finishConfirmation')
  if (typeof begin === 'function' && typeof finish === 'function') {
    Reflect.apply(begin, run, [
      {
        tenant,
        call: f.admit.call,
        admission: f.admit.operation,
        admissionFingerprint: fingerprint,
      },
    ])
    Reflect.apply(finish, run, [
      {
        scope: { tenant, call: f.admit.call, operation: f.admit.operation },
        seen: null,
        staged: {
          kind: 'write',
          tenant,
          write: {
            operation: f.admit.operation,
            call,
            binding: { call: f.admit.call, method: 'admit', fingerprint },
          },
        },
      },
      { kind: 'confirmed' },
    ])
  }
  expect(await channel.prepare(f.admit)).toMatchObject({
    failure: { diagnostic: 'initial-record-missing' },
  })
  const prototype = Object.getPrototypeOf(run)
  expect(Reflect.ownKeys(run)).toEqual([])
  expect(Reflect.ownKeys(prototype)).toEqual(['constructor'])
  const constructor = Reflect.get(prototype, 'constructor')
  if (typeof constructor !== 'function') throw new Error('run constructor')
  const access = Reflect.get(constructor, 'access')
  let stolen: unknown
  if (typeof access === 'function') {
    const replaced = Reflect.set(constructor, 'access', (...args: unknown[]) => {
      stolen = args[0]
      return Reflect.apply(access, constructor, args)
    })
    try {
      createModelCommandsCore({ ...f.options, initialRun: run }, bridge.storage)
    } finally {
      if (replaced) Reflect.set(constructor, 'access', access)
    }
    expect(stolen).toBeUndefined()
  }
  for (const guessed of [undefined, null, {}, run, prototype, constructor, Symbol()]) {
    expect(() => Reflect.construct(constructor, [guessed, options])).toThrow(TypeError)
    for (const property of Reflect.ownKeys(constructor)) {
      const member = Reflect.get(constructor, property)
      if (typeof member === 'function')
        expect(() => Reflect.apply(member, constructor, [guessed, run])).toThrow(TypeError)
    }
  }
  expect(() =>
    createModelCommandsCore({ ...f.options, initialRun: Object.create(prototype) }, memory),
  ).toThrow(TypeError)
  channel.close()
})

const ENDED = {
  kind: 'failed',
  fault: { cause: 'persistence', diagnostic: 'ended by the test', upstreamStatus: null },
} as const

/** One call through this channel up to the end of its work, or to `until` when given. */
async function oneCall(
  { f, commands }: ReturnType<typeof assembly>,
  channel: ReturnType<typeof laterProcess>,
  name: string,
  until: 'acknowledged' | 'released' = 'released',
) {
  const admit = { ...f.admit, call: callId(name), operation: op(`admit-${name}`) }
  unbox(await commands.admit(admit))
  const access = { tenant: f.tenant, principal: f.principal, call: admit.call }
  const execution = unbox(await channel.commands.claim(unbox(await channel.prepare(access))))
  const expected = unbox(await commands.loadRecovery(admit)).state.revision
  const settlement = unbox(
    await channel.commands.settle({
      ...execution,
      operation: op(`settle-${name}`),
      expected,
      termination: ENDED,
    }),
  )
  unbox(
    await commands.handoff({
      ...admit,
      operation: op(`ack-${name}`),
      result: settlement.version,
      evidence: {
        kind: 'processed',
        completion: proof(`${admit.call}/${settlement.version}`, 'consumer'),
      },
    }),
  )
  const release = async () =>
    unbox(await channel.commands.advanceCleanup({ ...execution, operation: op(`clean-${name}`) }))
  if (until === 'released') expect(await release()).toMatchObject({ cleanup: 'released' })
  return { access, release }
}

it('lets a call go once its work is done, so the records follow the calls in flight', async () => {
  const world = assembly()
  const channel = unbox(world.initial.openHost({ instance: instance('long') }))
  for (const name of ['first', 'second', 'third', 'fourth']) await oneCall(world, channel, name)
  const { access } = await oneCall(world, channel, 'fifth')
  expect(await channel.prepare(access)).toEqual(
    await laterProcess(world.f, world.memory).prepare(access),
  )
})

it('keeps the record of a call that still has work after it settled and was acknowledged', async () => {
  const world = assembly()
  const channel = unbox(world.initial.openHost({ instance: instance('busy') }))
  const busy = await oneCall(world, channel, 'busy', 'acknowledged')
  const kept = unbox(await channel.prepare(busy.access))
  expect(unbox(await channel.prepare(busy.access))).toEqual(kept)
  expect(await laterProcess(world.f, world.memory).prepare(busy.access)).toMatchObject({
    failure: { diagnostic: 'initial-record-missing' },
  })
  expect(await busy.release()).toMatchObject({ cleanup: 'released' })
  expect(await channel.prepare(busy.access)).toEqual(
    await laterProcess(world.f, world.memory, undefined, 'after').prepare(busy.access),
  )
})
