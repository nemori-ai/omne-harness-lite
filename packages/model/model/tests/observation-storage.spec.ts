import { expect, it, vi } from 'vitest'
import { decodeDispatchId, encodeModelInvocationRef } from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { digest } from '../src/commands/value.ts'
import {
  createModelCommandsCore,
  createModelObservationStorage,
  modelCommands,
} from '../src/commands/index.ts'
import { MemoryState } from '../src/testing/state.ts'
import { callId, fixture, instance, op, proof, unbox } from './memory-fixture.ts'

function observed() {
  const f = fixture()
  const memory = new MemoryState(f.options)
  const bridge = createModelObservationStorage({
    storage: memory,
    authority: f.options.authority,
    report: () => {},
    observation: {
      limits: {
        maxSnapshotBytes: 100000,
        maxDeltaBytes: 100000,
        maxQueuedFrames: 16,
        maxQueuedBytes: 500000,
        maxObserversPerTenant: 4,
        maxObservers: 4,
        maxPendingSourceOperations: 4,
        maxRetainedCalls: 8,
        maxRetainedBytes: 1000000,
        maxTotalBytes: 5000000,
        maxQueueResidenceMs: 10000,
        checkIntervalMs: 1000,
      },
      timing: { nowMs: () => 0, waitUntil: () => new Promise(() => {}) },
    },
  })
  if (!bridge.observations) throw new Error('fixture observations')
  const commands = modelCommands(createModelCommandsCore(f.options, bridge.storage))
  const host = unbox(bridge.observations.openHost())
  const access = { tenant: f.tenant, principal: f.principal }
  const referenceOf = (call = f.admit.call, admission = f.admit.operation) =>
    unbox(encodeModelInvocationRef({ tenant: f.tenant, call, admission }))
  const current = (reference = referenceOf()) => host.references.current({ access, reference })
  return {
    f,
    memory,
    commands,
    host,
    current,
    referenceOf,
    close: () => bridge.observations?.close(),
  }
}

it('answers current from a confirmed admit through the facts qualification alone', async () => {
  const t = observed()
  unbox(await t.commands.admit(t.f.admit))
  t.f.denied.add('observe')
  expect(unbox(await t.current()).state).toMatchObject({ call: t.f.admit.call, phase: 'accepted' })
  t.close()
})

it('answers a call that the storage does not hold as not accepted, as the stream conformance asks', async () => {
  const t = observed()
  expect(await t.current(t.referenceOf(callId('two')))).toEqual({
    failure: { kind: 'invalid', field: 'reference', reason: 'not-accepted' },
  })
  t.close()
})

it('refuses a reference whose admission the stored call does not hold', async () => {
  const t = observed()
  unbox(await t.commands.admit(t.f.admit))
  expect(await t.current(t.referenceOf(t.f.admit.call, op('other')))).toEqual({
    failure: { kind: 'invalid', field: 'reference', reason: 'binding' },
  })
  t.close()
})

it('refuses current while a write of the call is unknown and recovers once the cold read confirms again', async () => {
  const t = observed()
  unbox(await t.commands.admit(t.f.admit))
  expect(await t.current()).toHaveProperty('ok')
  const control = { ...t.f.admit, operation: op('unknown-control') }
  t.memory.control.injectUnknown({ ...control, method: 'control', effect: 'not-applied' })
  expect(await t.commands.control({ ...control, intent: 'cancel' })).toMatchObject({
    failure: { kind: 'commit-unknown' },
  })
  expect(await t.current()).toEqual({
    failure: {
      kind: 'unavailable',
      dependency: 'stream-references',
      diagnostic: 'confirmation-unavailable',
    },
  })
  t.memory.control.reveal({ ...control, result: 'rolled-back' })
  expect(unbox(await t.current()).state).toMatchObject({ phase: 'accepted' })
  t.close()
})

it('answers current of a held record without a storage read, and reads another admission cold (#1214; defect: every current queues on the storage of the call)', async () => {
  const t = observed()
  unbox(await t.commands.admit(t.f.admit))
  const runs = vi.spyOn(t.memory, 'run')
  expect(unbox(await t.current()).state).toMatchObject({ call: t.f.admit.call, phase: 'accepted' })
  expect(unbox(await t.current()).state).toMatchObject({ call: t.f.admit.call, phase: 'accepted' })
  expect(runs).not.toHaveBeenCalled()
  expect(await t.current(t.referenceOf(t.f.admit.call, op('other')))).toEqual({
    failure: { kind: 'invalid', field: 'reference', reason: 'binding' },
  })
  expect(runs).toHaveBeenCalledTimes(1)
  t.close()
})

it('streams the last dispatch that answered of a settled call, through a keep-alive that says something of its own: no observer has to subscribe again', async () => {
  const t = observed()
  const { admit } = t.f
  unbox(await t.commands.admit({ ...admit, warmth: { until: '2999-01-01T00:00:00Z' } }))
  const execution = unbox(
    await t.commands.claim({
      ...admit,
      operation: op('claim'),
      instance: instance(),
      continuity: proof(admit.call),
    }),
  )
  let serial = 0
  const write = async () => ({
    ...execution,
    operation: op(`write-${String((serial += 1))}`),
    expected: unbox(await t.commands.loadRecovery(admit)).state.revision,
  })
  const says = async (name: string, delta: string, keepAlive?: true) => {
    const dispatch = unbox(decodeDispatchId(`mdisp_${name}`))
    const [supplier] = admit.request.suppliers
    unbox(
      await t.commands.prepareDispatch({
        ...(await write()),
        dispatch,
        supplier,
        policyDecision: null,
        ...(keepAlive === undefined ? {} : { keepAlive }),
      }),
    )
    const facts: TransportFact[] = [
      { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
      { kind: 'block-delta', index: '0', delta },
      {
        kind: 'ended',
        termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
      },
    ]
    unbox(await t.commands.openReceiveWindow({ ...(await write()), dispatch, window: name }))
    t.f.completeWindows.add(`${admit.call}/${name}/${digest(facts)}`)
    unbox(await t.commands.preserve({ ...(await write()), dispatch, window: name, facts }))
    return dispatch
  }
  const dispatch = await says('answer', 'the answer')
  const termination = { kind: 'completed', reason: 'limit', truncation: 'output-budget' } as const
  unbox(await t.commands.settle({ ...(await write()), termination }))
  t.host.attach({ execution, registration: 'one' })
  const { current } = unbox(await t.current())
  expect(current).toMatchObject({ dispatch })
  await says('kept', 'said to keep it warm', true)
  expect(unbox(await t.current()).current).toEqual(current)
  t.close()
})
