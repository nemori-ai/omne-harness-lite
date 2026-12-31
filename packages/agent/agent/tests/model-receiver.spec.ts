import { describe, expect, it } from 'vitest'
import {
  createAgentModelReceiver as assembleReceiver,
  createModelReceiverState,
  type ModelReceiverDependencies,
  type ModelReceiverState,
  readModelDeliveryMaterial,
} from '@omne-harness/agent'
import {
  OVER_LIMIT_METRICS,
  decodeDispatchId,
  decodeModelCallId,
  decodeModelOperationId,
  decodeResultVersion,
  encodeModelInvocationRef,
  receiptMismatch,
  resolveModelInvocationRef,
  type ModelDelivery,
  type ModelFault,
  type ModelFaultCause,
} from '@omne-harness/model-contract'
import { decodeAgentExecutionId } from '@omne-harness/agent-contract'
import { canonical } from '../src/canonical.ts'
import { modelDeliveryMaterial, modelReceivedDraft } from '../src/receiving-material.ts'
import {
  acceptedInput,
  consumption,
  evidence,
  execution,
  instance,
  ok,
  operation,
  otherTenant,
  seedInput,
  tenantB,
  viewWithEntries,
} from './journal-support.ts'
import { alice } from './loop-support.ts'
import { settledModelResult } from './model-call-support.ts'

function createAgentModelReceiver<P>(
  dependencies: ModelReceiverDependencies<P>,
  state: ModelReceiverState<P>,
) {
  return ok(assembleReceiver(dependencies, state))
}

async function setup() {
  const { assembly, waiting, delivery } = await settledModelResult()
  const { pending, authority } = waiting
  const dependencies: ModelReceiverDependencies<string> = {
    provider: assembly.controls.journal.provider,
    access: assembly.controls.access.port,
    targets: assembly.controls.journal.targets,
    models: assembly.dependencies.models.calls,
    capacity: () => ({ records: 10, bytes: 1000000, attachments: 10, inFlight: 2 }),
  }
  const state = createModelReceiverState<string>()
  const receiver = createAgentModelReceiver(dependencies, state)
  const push = () =>
    receiver.push({ access: alice, delivery, signal: new AbortController().signal })
  return {
    assembly,
    authority,
    pending,
    delivery,
    dependencies,
    state,
    receiver,
    push,
  }
}

describe('host Model receiver', () => {
  it('answers saved in its own name, with the pushed key and a receipt that stands on the settlement, when the consuming execution has settled, without reading or writing, and still refuses an execution it never knew (#2400)', async () => {
    const s = await setup()
    const settlement = evidence('settled')
    const touched: string[] = []
    const received = s.dependencies.provider.received
    if (!received) throw new Error('joint provider expected')
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          materials: {
            ...s.dependencies.provider.materials,
            read: input => {
              touched.push('materials.read')
              return s.dependencies.provider.materials.read(input)
            },
          },
          received: {
            ...received,
            commit: input => {
              touched.push('received.commit')
              return received.commit(input)
            },
            query: input => {
              touched.push('received.query')
              return received.query(input)
            },
          },
        },
        targets: {
          forExecution: input => s.dependencies.targets.forExecution(input),
          resolve: async input =>
            input.execution === execution()
              ? { ok: { kind: 'settled', evidence: settlement } }
              : { failure: { kind: 'denied', action: 'resolve' } },
        },
      },
      createModelReceiverState<string>(),
    )
    const signal = new AbortController().signal
    const saved = await receiver.push({ access: alice, delivery: s.delivery, signal })
    expect(saved).toEqual({
      ok: {
        key: s.delivery.key,
        evidence: {
          owner: s.delivery.consumer.owner,
          record: expect.stringMatching(/^settled:[0-9a-f]{64}$/u),
          revision: settlement.revision,
          digest: expect.stringMatching(/^[0-9a-f]{64}$/u),
        },
      },
    })
    // The settlement is the session's record. Model takes a receipt only from the consumer it delivered to.
    expect(settlement.owner).not.toBe(s.delivery.consumer.owner)
    expect(receiptMismatch(s.delivery, ok(saved))).toBeNull()
    expect(await receiver.push({ access: alice, delivery: s.delivery, signal })).toEqual(saved)
    // An account that comes after the execution settled is answered the same way: nothing is owed to it.
    const account = {
      kind: 'account',
      key: {
        kind: 'account',
        reference: s.delivery.key.reference,
        dispatch: 'mdisp_late',
        revision: '2',
      },
      consumer: s.delivery.consumer,
      account: {},
    } as unknown as ModelDelivery
    const late = await receiver.push({ access: alice, delivery: account, signal })
    expect(late).toEqual({
      ok: {
        key: account.key,
        evidence: {
          owner: account.consumer.owner,
          record: expect.stringMatching(/^settled:[0-9a-f]{64}$/u),
          revision: settlement.revision,
          digest: expect.stringMatching(/^[0-9a-f]{64}$/u),
        },
      },
    })
    expect(receiptMismatch(account, ok(late))).toBeNull()
    expect(ok(late).evidence.record).not.toBe(ok(saved).evidence.record)
    const foreign = { ...s.delivery.consumer, owner: 'another-owner' }
    expect(
      await receiver.push({
        access: alice,
        delivery: { ...s.delivery, consumer: foreign },
        signal,
      }),
    ).toEqual({ failure: { kind: 'denied' } })
    expect(touched).toEqual([])
  })

  it('routes standalone material by explicit execution and retains its access boundary', async () => {
    const s = await setup()
    const consumer = {
      ...s.delivery.consumer,
      work: 'opaque-value-not-an-execution',
      position: 'material',
    }
    const input = {
      ...alice,
      execution: execution(),
      identity: 'standalone-material',
      consumer,
      value: s.assembly.controls.journal.receiving.material('standalone'),
    }
    const source = ok(await s.dependencies.provider.materials.preserve(input))
    expect(ok(await s.dependencies.provider.materials.read({ ...alice, source }))).toEqual(
      input.value,
    )
    s.assembly.controls.journal.receiving.qualify(alice, execution(), 'denied')
    expect(await s.dependencies.provider.materials.read({ ...alice, source })).toHaveProperty(
      'failure.kind',
      'denied',
    )
    expect(await s.dependencies.provider.materials.preserve(input)).toHaveProperty(
      'failure.kind',
      'denied',
    )
  })
  it('jointly saves complete material and recalls it after detach and reassembly', async () => {
    const s = await setup()
    const saved = ok(await s.push())
    const snapshot = await viewWithEntries(s.assembly.controls.journal, {
      ...alice,
      execution: execution(),
    })
    expect(snapshot.entries).toHaveLength(1)
    const entry = snapshot.entries?.[0]
    if (!entry || entry.kind !== 'received') throw new Error('received entry expected')
    expect(
      ok(await s.dependencies.provider.materials.read({ ...alice, source: entry.material })).kind,
    ).toBe('facts')
    ok(
      await s.dependencies.provider.journal.detach({
        ...alice,
        execution: execution(),
        operation: operation('detach-receiver'),
        authority: s.authority,
        reason: evidence('handoff'),
      }),
    )
    const receiver = createAgentModelReceiver(s.dependencies, s.state)
    expect(
      ok(
        await receiver.push({
          access: alice,
          delivery: s.delivery,
          signal: new AbortController().signal,
        }),
      ),
    ).toEqual(saved)
  })
  it.each(['applied', 'pending', 'dropped'] as const)(
    'retains original operation after %s unknown and never sends premature saved',
    async outcome => {
      const s = await setup()
      s.assembly.controls.journal.failNext('received', { kind: 'commit-unknown', outcome })
      expect(await s.push()).toEqual({ failure: { kind: 'outcome-unknown' } })
      const before = await viewWithEntries(s.assembly.controls.journal, {
        ...alice,
        execution: execution(),
      })
      expect(before.entries).toHaveLength(outcome === 'applied' ? 1 : 0)
      if (outcome === 'pending') {
        const operation = before.unresolved[0]
        if (!operation) throw new Error('original operation required')
        expect(
          s.assembly.controls.journal.settle(execution(), operation, 'applied', alice.tenant),
        ).toBe(true)
      }
      const replay = await s.push()
      expect(replay).toHaveProperty('ok')
      const after = await viewWithEntries(s.assembly.controls.journal, {
        ...alice,
        execution: execution(),
      })
      expect(after.entries).toHaveLength(1)
      expect(s.receiver.inspect()).toEqual({ pending: 0, diagnostics: [] })
    },
  )
  it('saves a delivery once however often it is pushed, and a commit that comes late to an excluded operation writes nothing', async () => {
    const s = await setup()
    const journal = s.assembly.controls.journal
    const at = { ...alice, execution: execution() }
    journal.failNext('received', { kind: 'commit-unknown', outcome: 'pending' })
    expect(await s.push()).toEqual({ failure: { kind: 'outcome-unknown' } })
    const [first] = (await viewWithEntries(journal, at)).unresolved
    if (first === undefined) throw new Error('the first operation is in doubt')
    // While it is in doubt no other operation is tried: it may still write.
    expect(await s.push()).toEqual({ failure: { kind: 'outcome-unknown' } })
    expect((await viewWithEntries(journal, at)).unresolved).toEqual([first])

    expect(journal.settle(execution(), first, 'dropped', alice.tenant)).toBe(true)
    const saved = await s.push()
    expect(saved).toHaveProperty('ok')
    expect(journal.settle(execution(), first, 'applied', alice.tenant)).toBe(false)
    expect(await s.push()).toEqual(saved)
    const again = createAgentModelReceiver(s.dependencies, createModelReceiverState<string>())
    const { signal } = new AbortController()
    expect(await again.push({ access: alice, delivery: s.delivery, signal })).toEqual(saved)
    expect((await viewWithEntries(journal, at)).entries).toHaveLength(1)
  })
  it('recognises a delivery saved under a later operation when it is pushed with a wait already stopped, and writes nothing for one that is not saved', async () => {
    const s = await setup()
    const journal = s.assembly.controls.journal
    const at = { ...alice, execution: execution() }
    const stopped = () => {
      const receiver = createAgentModelReceiver(s.dependencies, createModelReceiverState<string>())
      return receiver.push({ access: alice, delivery: s.delivery, signal: AbortSignal.abort() })
    }
    journal.failNext('received', { kind: 'commit-unknown', outcome: 'dropped' })
    expect(await s.push()).toEqual({ failure: { kind: 'outcome-unknown' } })
    // The first operation is excluded for good and nothing is known of the next: there is nothing to recognise.
    expect(await stopped()).toEqual({ failure: { kind: 'cancelled-before-accept' } })
    expect((await viewWithEntries(journal, at)).entries).toEqual([])
    const saved = await s.push()
    expect(saved).toHaveProperty('ok')
    expect(await stopped()).toEqual(saved)
    expect((await viewWithEntries(journal, at)).entries).toHaveLength(1)
  })
  it('rechecks authorization and full dispatch authority before returning cached saved', async () => {
    const s = await setup()
    ok(await s.push())
    s.assembly.controls.access.check.always(() => ({ kind: 'denied' }))
    expect(await s.push()).toEqual({ failure: { kind: 'denied' } })
    s.assembly.controls.access.check.always(() => ({
      kind: 'allowed',
      evidence: evidence('access'),
    }))
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        models: {
          ...s.dependencies.models,
          async dispatches() {
            return {
              failure: { kind: 'unavailable', dependency: 'dispatches', diagnostic: 'offline' },
            }
          },
        },
      },
      s.state,
    )
    expect(
      await receiver.push({
        access: alice,
        delivery: s.delivery,
        signal: new AbortController().signal,
      }),
    ).toEqual({ failure: { kind: 'unavailable', dependency: 'dispatches' } })
  })
  it('validates the original consumer and dispatch set before conflict recognition', async () => {
    const s = await setup()
    const input = { access: alice, signal: new AbortController().signal }
    expect(
      await s.receiver.push({
        ...input,
        delivery: { ...s.delivery, consumer: { ...s.delivery.consumer, purpose: 'forged' } },
      }),
    ).toEqual({ failure: { kind: 'invalid', field: 'consumer', reason: 'not-original' } })
    if (s.delivery.kind !== 'result') throw new Error('result expected')
    expect(await s.receiver.push({ ...input, delivery: { ...s.delivery, accounts: [] } })).toEqual({
      failure: { kind: 'invalid', field: 'accounts', reason: 'dispatch-set-mismatch' },
    })
  })
  it('takes a result that accounts for the dispatches the call asked for while a keep-alive of Model stands beside them', async () => {
    const s = await setup()
    if (s.delivery.kind !== 'result') throw new Error('result expected')
    const beside = async (access: never) => {
      const made = await s.dependencies.models.dispatches(access)
      if ('failure' in made) return made
      const first = made.ok[0]
      if (first === undefined) throw new Error('the call made no dispatch')
      const kept = { ...first, dispatch: 'mdisp_kept' as typeof first.dispatch, keepAlive: true }
      return { ok: [...made.ok, kept] as typeof made.ok }
    }
    const receiver = createAgentModelReceiver(
      { ...s.dependencies, models: { ...s.dependencies.models, dispatches: beside } },
      s.state,
    )
    const input = { access: alice, signal: new AbortController().signal }
    expect(await receiver.push({ ...input, delivery: s.delivery })).toMatchObject({ ok: {} })
    // One account more is still a mismatch: the result must not carry the keep-alive of Model.
    const over = {
      ...s.delivery,
      accounts: [...s.delivery.accounts, { dispatch: 'mdisp_kept', account: null }],
    }
    expect(await receiver.push({ ...input, delivery: over as typeof s.delivery })).toEqual({
      failure: { kind: 'invalid', field: 'accounts', reason: 'dispatch-set-mismatch' },
    })
  })

  it('routes the target query to the execution its own consumer position names', async () => {
    const s = await setup()
    const routes: unknown[] = []
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        targets: {
          forExecution: input => s.dependencies.targets.forExecution(input),
          resolve(input) {
            routes.push(input.execution)
            return s.dependencies.targets.resolve(input)
          },
        },
      },
      createModelReceiverState<string>(),
    )
    const signal = new AbortController().signal
    expect(await receiver.push({ access: alice, delivery: s.delivery, signal })).toHaveProperty(
      'ok',
    )
    expect(routes).toEqual([execution()])
    const foreign = { ...s.delivery.consumer, owner: 'another-owner' }
    await receiver.push({ access: alice, delivery: { ...s.delivery, consumer: foreign }, signal })
    expect(routes).toEqual([execution(), undefined])
    expect(
      await s.dependencies.targets.resolve({
        access: alice,
        consumer: s.delivery.consumer,
        reference: s.delivery.key.reference,
        execution: ok(decodeAgentExecutionId('another-execution')),
      }),
    ).toHaveProperty('failure.kind', 'denied')
  })
  it('takes a frozen input before asynchronous authorization', async () => {
    const s = await setup(),
      wait = Promise.withResolvers<void>()
    s.assembly.controls.access.check.always(async () => {
      await wait.promise
      return { kind: 'allowed', evidence: evidence('access') }
    })
    const delivery = structuredClone(s.delivery)
    const pushed = s.receiver.push({
      access: alice,
      delivery,
      signal: new AbortController().signal,
    })
    Object.assign(delivery.consumer, { purpose: 'mutated' })
    wait.resolve()
    expect(await pushed).toHaveProperty('ok')
    expect(await s.push()).toHaveProperty('ok')
  })
})

function withAccount(delivery: ModelDelivery, revision = '1'): ModelDelivery {
  if (delivery.kind !== 'result' || !delivery.accounts[0])
    throw new Error('one actual dispatch required')
  const call = ok(resolveModelInvocationRef(delivery.key.reference, alice.tenant)).call
  const account = {
    subject: { kind: 'model_call' as const, id: call },
    usage: [{ name: 'input', state: 'known' as const, lexeme: '0', unit: 'token' as const }],
    cost: [],
    trimmed: { state: 'unknown' as const, unit: 'token' as const },
    place: 'suite',
    duration: { state: 'unknown' as const },
    receipt: 'received' as const,
    revision,
  }
  return { ...delivery, accounts: [{ dispatch: delivery.accounts[0].dispatch, account }] }
}

describe('reception capacity', () => {
  it('rejects a partial dispatch set and accepts the complete set after joint publication', async () => {
    const s = await setup(),
      delivery = withAccount(s.delivery)
    if (delivery.kind !== 'result' || !delivery.accounts[0]) throw new Error('result required')
    const call = ok(resolveModelInvocationRef(delivery.key.reference, alice.tenant)).call
    const original = ok(await s.dependencies.models.dispatches({ ...alice, call }))[0]
    if (!original) throw new Error('actual first dispatch required')
    const dispatch = ok(decodeDispatchId('mdisp_second'))
    s.assembly.controls.models.recordDispatch({
      tenant: alice.tenant,
      call,
      record: { ...original, dispatch, account: null },
    })
    const input = { access: alice, signal: new AbortController().signal }
    expect(await s.receiver.push({ ...input, delivery })).toMatchObject({
      failure: { kind: 'invalid', field: 'accounts' },
    })
    const complete = {
      ...delivery,
      accounts: [...delivery.accounts, { dispatch, account: delivery.accounts[0].account }],
    }
    expect(await s.receiver.push({ ...input, delivery: complete })).toHaveProperty('ok')
    await drainTasks(s.state)
    expect(
      (await viewWithEntries(s.assembly.controls.journal, { ...alice, execution: execution() }))
        .entries,
    ).toHaveLength(1)
  })
  it.each(['records', 'bytes'] as const)(
    'refuses new custody when its retained %s capacity is exhausted',
    async resource => {
      const s = await setup()
      const receiver = createAgentModelReceiver(
        {
          ...s.dependencies,
          capacity: () => ({
            records: 10,
            bytes: 1000000,
            attachments: 10,
            inFlight: 2,
            [resource]: 0,
          }),
        },
        s.state,
      )
      expect(
        await receiver.push({
          access: alice,
          delivery: s.delivery,
          signal: new AbortController().signal,
        }),
      ).toEqual({ failure: { kind: 'backpressured', resource } })
      expect(
        (await viewWithEntries(s.assembly.controls.journal, { ...alice, execution: execution() }))
          .entries,
      ).toEqual([])
    },
  )
  it('keeps no record of a saved result, so saved results never fill the record capacity', async () => {
    const s = await setup()
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        capacity: () => ({ records: 1, bytes: 1000000, attachments: 10, inFlight: 2 }),
      },
      s.state,
    )
    const push = () =>
      receiver.push({ access: alice, delivery: s.delivery, signal: new AbortController().signal })
    const saved = await push()
    expect(saved).toHaveProperty('ok')
    await Promise.all(s.state.tasks)
    expect(s.state.receptions.size).toBe(0)
    expect(await push()).toEqual(saved)
    expect(s.state.receptions.size).toBe(0)
    expect(
      (await viewWithEntries(s.assembly.controls.journal, { ...alice, execution: execution() }))
        .entries,
    ).toHaveLength(1)
  })
  it('counts retained attachment references before accepting custody', async () => {
    const s = await setup()
    if (s.delivery.kind !== 'result' || s.delivery.parts[0]?.kind !== 'sealed')
      throw new Error('sealed result required')
    const delivery: ModelDelivery = {
      ...s.delivery,
      parts: [
        {
          kind: 'sealed',
          trims: [],
          block: {
            kind: 'image',
            id: s.delivery.parts[0].block.id,
            visibility: { toHuman: true, toModel: true },
            transcript: null,
            ref: {
              storage: 'assets',
              key: 'one',
              mediaType: 'image/png',
              bytes: '100',
              digest: 'sha256:one',
            },
          },
        },
      ],
    }
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        capacity: () => ({ records: 10, bytes: 1000000, attachments: 0, inFlight: 2 }),
      },
      s.state,
    )
    expect(
      await receiver.push({ access: alice, delivery, signal: new AbortController().signal }),
    ).toEqual({ failure: { kind: 'backpressured', resource: 'attachments' } })
    expect(
      (await viewWithEntries(s.assembly.controls.journal, { ...alice, execution: execution() }))
        .entries,
    ).toEqual([])
  })
  describe('counting what is already in custody', () => {
    type Capacity = ReturnType<ModelReceiverDependencies<string>['capacity']>
    const ROOMY: Capacity = { records: 10, bytes: 1000000, attachments: 10, inFlight: 2 }
    async function retainedOne(s: Awaited<ReturnType<typeof setup>>) {
      const received = s.dependencies.provider.received
      if (!received) throw new Error('joint required')
      const state = createModelReceiverState<string>()
      const receiver = createAgentModelReceiver(
        {
          ...s.dependencies,
          provider: {
            ...s.dependencies.provider,
            received: {
              ...received,
              async commit() {
                throw new Error('the store does not answer')
              },
            },
          },
        },
        state,
      )
      const signal = new AbortController().signal
      expect(await receiver.push({ access: alice, delivery: s.delivery, signal })).toEqual({
        failure: { kind: 'outcome-unknown' },
      })
      await drainTasks(state)
      const [kept] = state.receptions.values()
      if (kept === undefined) throw new Error('a retained reception expected')
      return kept
    }
    async function pushOver(
      s: Awaited<ReturnType<typeof setup>>,
      held: readonly Parameters<ModelReceiverState<string>['receptions']['set']>[1][],
      capacity: Partial<Capacity>,
      delivery: ModelDelivery = s.delivery,
    ) {
      const state = createModelReceiverState<string>()
      held.forEach((reception, index) => state.receptions.set(`held-${index}`, reception))
      const receiver = createAgentModelReceiver(
        { ...s.dependencies, capacity: () => ({ ...ROOMY, ...capacity }) },
        state,
      )
      return receiver.push({ access: alice, delivery, signal: new AbortController().signal })
    }

    it('keeps what a new custody takes: its bytes and its attachment references', async () => {
      const s = await setup()
      const kept = await retainedOne(s)
      expect(kept).toMatchObject({
        bytes: Buffer.byteLength(canonical(s.delivery)),
        attachments: 0,
      })
    })

    it('counts the custody of its own tenant only', async () => {
      const s = await setup()
      const kept = await retainedOne(s)
      const theirs = { ...kept, access: otherTenant }
      expect(await pushOver(s, [theirs], { records: 1 })).toHaveProperty('ok')
      expect(await pushOver(s, [kept], { records: 1 })).toEqual({
        failure: { kind: 'backpressured', resource: 'records' },
      })
    })

    it('takes a custody that fills the bytes exactly, and refuses one byte more', async () => {
      const s = await setup()
      const kept = await retainedOne(s)
      const own = Buffer.byteLength(canonical(s.delivery))
      const full = { ...kept, bytes: 500 }
      expect(await pushOver(s, [full], { bytes: 500 + own })).toHaveProperty('ok')
      expect(await pushOver(s, [full, { ...kept, bytes: 1 }], { bytes: 500 + own })).toEqual({
        failure: { kind: 'backpressured', resource: 'bytes' },
      })
    })

    it('takes a custody that fills the attachments exactly, and refuses one more', async () => {
      const s = await setup()
      const kept = await retainedOne(s)
      const holding = { ...kept, attachments: 3 }
      expect(await pushOver(s, [holding], { attachments: 3 })).toHaveProperty('ok')
      expect(await pushOver(s, [holding, { ...kept, attachments: 1 }], { attachments: 3 })).toEqual(
        { failure: { kind: 'backpressured', resource: 'attachments' } },
      )
    })
  })
  it('cancels before acceptance without a write and retains actual in-flight capacity after an aborted wait', async () => {
    const s = await setup(),
      stop = new AbortController()
    stop.abort()
    expect(
      await s.receiver.push({ access: alice, delivery: s.delivery, signal: stop.signal }),
    ).toEqual({ failure: { kind: 'cancelled-before-accept' } })
    const began = Promise.withResolvers<void>(),
      released = Promise.withResolvers<void>()
    const received = s.dependencies.provider.received
    if (!received) throw new Error('joint capability required')
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        capacity: () => ({ records: 10, bytes: 1000000, attachments: 10, inFlight: 1 }),
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            async commit(input) {
              began.resolve()
              await released.promise
              return received.commit(input)
            },
          },
        },
      },
      s.state,
    )
    const controller = new AbortController()
    const pending = receiver.push({
      access: alice,
      delivery: s.delivery,
      signal: controller.signal,
    })
    await began.promise
    controller.abort()
    expect(await pending).toEqual({ failure: { kind: 'outcome-unknown' } })
    expect(
      await receiver.push({
        access: alice,
        delivery: s.delivery,
        signal: new AbortController().signal,
      }),
    ).toEqual({ failure: { kind: 'backpressured', resource: 'in-flight' } })
    released.resolve()
    for (let i = 0; i < 50 && s.state.writing.size; i++)
      await new Promise(resolve => setTimeout(resolve, 0))
    expect(
      await receiver.push({
        access: alice,
        delivery: s.delivery,
        signal: new AbortController().signal,
      }),
    ).toHaveProperty('ok')
    expect(
      (await viewWithEntries(s.assembly.controls.journal, { ...alice, execution: execution() }))
        .entries,
    ).toHaveLength(1)
  })
})

describe('receiver failure boundaries', () => {
  it('refuses a provider without the joint capability', async () => {
    const s = await setup()
    expect(
      assembleReceiver(
        { ...s.dependencies, provider: { ...s.dependencies.provider, received: null } },
        s.state,
      ),
    ).toEqual({ failure: { kind: 'unsupported' } })
  })
  it.each(['unsupported', 'invalid', 'stale-advance', 'terminal', 'unavailable'] as const)(
    'does not expose internal %s as a producer input failure',
    async kind => {
      const s = await setup(),
        received = s.dependencies.provider.received
      if (!received) throw new Error('joint required')
      const internal =
        kind === 'invalid'
          ? ({ kind, field: 'secret-internal-path', reason: 'bad' } as const)
          : kind === 'unavailable'
            ? ({ kind, owner: 'database', diagnostic: 'offline' } as const)
            : { kind }
      const receiver = createAgentModelReceiver(
        {
          ...s.dependencies,
          provider: {
            ...s.dependencies.provider,
            received: {
              ...received,
              async commit() {
                return { failure: internal }
              },
            },
          },
        },
        s.state,
      )
      expect(
        await receiver.push({
          access: alice,
          delivery: s.delivery,
          signal: new AbortController().signal,
        }),
      ).toEqual({ failure: { kind: 'unavailable', dependency: 'responsibility' } })
      expect(receiver.inspect().diagnostics).toHaveLength(1)
    },
  )
  it('takes the events of a live call through the checks of a result, and saves them as received', async () => {
    const s = await setup()
    const touched: string[] = []
    const received = s.dependencies.provider.received
    if (!received) throw new Error('joint required')
    const state = createModelReceiverState<string>()
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            commit: input => (touched.push('received.commit'), received.commit(input)),
            query: input => (touched.push('received.query'), received.query(input)),
          },
        },
        targets: {
          forExecution: input => s.dependencies.targets.forExecution(input),
          resolve: input => (
            touched.push('targets.resolve'),
            s.dependencies.targets.resolve(input)
          ),
        },
      },
      state,
    )
    const live: ModelDelivery = {
      kind: 'live',
      key: { kind: 'live', reference: s.delivery.key.reference, from: 1, to: 1 },
      consumer: s.delivery.consumer,
      frames: [{ seq: 1, at: '2026-11-27T00:00:00.000Z', event: { t: 'asleep', on: true } }],
    }
    expect(
      await receiver.push({ access: alice, delivery: live, signal: new AbortController().signal }),
    ).toMatchObject({ ok: { key: live.key } })
    expect(touched).toEqual(['targets.resolve', 'received.commit'])
    expect(state.receptions.size).toBe(0)
  })
  it('refuses the late products of a generation, which an Agent call never makes, and keeps nothing of them', async () => {
    const s = await setup()
    const { key, consumer } = s.delivery
    if (key.kind !== 'result') throw new Error('a result expected')
    const dispatch = ok(decodeDispatchId('mdisp_late'))
    const delivery: ModelDelivery = {
      kind: 'products',
      key: { kind: 'products', reference: key.reference, dispatch },
      consumer,
      products: [],
    }
    expect(
      await s.receiver.push({ access: alice, delivery, signal: new AbortController().signal }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'kind' } })
    expect(s.state.receptions.size).toBe(0)
  })

  it('recognizes saved under an already cancelled signal and verifies the original readable material', async () => {
    const s = await setup(),
      saved = ok(await s.push()),
      controller = new AbortController()
    controller.abort()
    expect(
      ok(await s.receiver.push({ access: alice, delivery: s.delivery, signal: controller.signal })),
    ).toEqual(saved)
    const snapshot = await viewWithEntries(s.assembly.controls.journal, {
      ...alice,
      execution: execution(),
    })
    const entry = snapshot.entries?.[0]
    if (!entry || entry.kind !== 'received') throw new Error('received required')
    s.assembly.controls.journal.receiving.loseMaterial(entry.material)
    expect(
      await s.receiver.push({ access: alice, delivery: s.delivery, signal: controller.signal }),
    ).toEqual({ failure: { kind: 'outcome-unknown' } })
  })
})

it('refuses a non-original admission, result relation, tenant, and authoritative not-accepted before saving', async () => {
  const s = await setup(),
    reference = ok(resolveModelInvocationRef(s.delivery.key.reference, alice.tenant))
  const input = { access: alice, signal: new AbortController().signal }
  if (s.delivery.kind !== 'result') throw new Error('result required')
  const otherReference = ok(
    encodeModelInvocationRef({
      ...reference,
      tenant: alice.tenant,
      admission: ok(decodeModelOperationId('mop_other')),
    }),
  )
  expect(
    await s.receiver.push({
      ...input,
      delivery: { ...s.delivery, key: { ...s.delivery.key, reference: otherReference } },
    }),
  ).toEqual({ failure: { kind: 'invalid', field: 'key.reference', reason: 'not-original' } })
  if (s.delivery.kind !== 'result') throw new Error('result required')
  expect(
    await s.receiver.push({
      ...input,
      delivery: {
        ...s.delivery,
        key: { ...s.delivery.key, result: ok(decodeResultVersion('mrver_other')) },
      },
    }),
  ).toEqual({ failure: { kind: 'invalid', field: 'key.result', reason: 'version-mismatch' } })
  expect(
    await s.receiver.push({
      ...input,
      access: { ...alice, tenant: tenantB },
      delivery: s.delivery,
    }),
  ).toEqual({ failure: { kind: 'denied' } })
  const notAccepted = createAgentModelReceiver(
    {
      ...s.dependencies,
      models: {
        ...s.dependencies.models,
        async inspect() {
          return { ok: { kind: 'not-accepted', operation: reference.admission } }
        },
      },
    },
    s.state,
  )
  expect(await notAccepted.push({ ...input, delivery: s.delivery })).toEqual({
    failure: { kind: 'invalid', field: 'key.reference', reason: 'not-accepted' },
  })
  expect(
    (await viewWithEntries(s.assembly.controls.journal, { ...alice, execution: execution() }))
      .entries,
  ).toEqual([])
})

it.each(['same', 'different'] as const)(
  'retains the original target when another execution claims the call with %s admission',
  async admission => {
    const s = await setup()
    const original = ok(resolveModelInvocationRef(s.pending.reference, alice.tenant))
    const laterReference = ok(
      encodeModelInvocationRef({
        ...original,
        tenant: alice.tenant,
        admission:
          admission === 'same' ? original.admission : ok(decodeModelOperationId('mop_later')),
      }),
    )
    const later = {
      ...s.pending,
      reference: laterReference,
      consumption: consumption('later-consumption'),
      position: { ...s.pending.position, work: 'later-execution', purpose: 'forged' },
    }
    const foreign = { ...alice, tenant: tenantB }
    const foreignReference = ok(encodeModelInvocationRef({ ...original, tenant: tenantB }))
    for (const [who, id, pending] of [
      [alice, execution('later-execution'), later],
      [foreign, execution(), { ...later, reference: foreignReference }],
    ] as const)
      s.assembly.controls.journal.seed(
        seedInput({
          ...who,
          execution: id,
          operation: operation(`open-${id}`),
          instance: instance(),
          grant: null,
          initial: [acceptedInput(`input-${id}`)],
          calls: [pending],
        }),
      )
    const target = ok(
      await s.dependencies.targets.resolve({
        access: alice,
        reference: laterReference,
        consumer: later.position,
      }),
    )
    if ('kind' in target) throw new Error('a target expected')
    expect(target.execution).toBe(execution())
    expect(target.pending).toEqual(s.pending)
    const foreignTarget = ok(
      await s.dependencies.targets.resolve({
        access: foreign,
        reference: foreignReference,
        consumer: later.position,
      }),
    )
    if ('kind' in foreignTarget) throw new Error('a target expected')
    expect(foreignTarget.pending.reference).toBe(foreignReference)
    expect(foreignTarget.pending.consumption).toBe(later.consumption)
    expect(foreignReference).toBe(s.pending.reference)
    expect(foreignTarget.pending.consumption).not.toBe(s.pending.consumption)
    expect(
      await s.receiver.push({
        access: alice,
        delivery: { ...s.delivery, consumer: later.position },
        signal: new AbortController().signal,
      }),
    ).toEqual({ failure: { kind: 'invalid', field: 'consumer', reason: 'not-original' } })
    ok(await s.push())
    expect(
      (await viewWithEntries(s.assembly.controls.journal, { ...alice, execution: execution() }))
        .entries,
    ).toHaveLength(1)
    for (const [who, id] of [
      [alice, execution('later-execution')],
      [foreign, execution()],
    ] as const)
      expect(
        (await viewWithEntries(s.assembly.controls.journal, { ...who, execution: id })).entries,
      ).toEqual([])
  },
)

it('does not return a saved receipt whose owner is unrelated to the frozen consumer', async () => {
  const s = await setup(),
    received = s.dependencies.provider.received
  if (!received) throw new Error('joint required')
  const receiver = createAgentModelReceiver(
    {
      ...s.dependencies,
      provider: {
        ...s.dependencies.provider,
        received: {
          ...received,
          async commit(input) {
            const result = await received.commit(input)
            if ('failure' in result || result.ok.kind !== 'committed') return result
            return {
              ok: {
                kind: 'committed',
                value: {
                  ...result.ok.value,
                  saved: { ...result.ok.value.saved, owner: 'foreign-owner' },
                },
              },
            }
          },
        },
      },
    },
    s.state,
  )
  expect(
    await receiver.push({
      access: alice,
      delivery: s.delivery,
      signal: new AbortController().signal,
    }),
  ).toEqual({ failure: { kind: 'outcome-unknown' } })
  expect(receiver.inspect().diagnostics).toHaveLength(1)
})

it('retains the access identity of the push while asynchronous checks run', async () => {
  const s = await setup(),
    reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  const receiver = createAgentModelReceiver(
    {
      ...s.dependencies,
      access: {
        async check(input) {
          reached.resolve()
          await release.promise
          return input.access.principal === 'alice'
            ? { kind: 'allowed', evidence: evidence('access') }
            : { kind: 'denied' }
        },
      },
    },
    s.state,
  )
  const access = { ...alice, principal: 'alice' }
  const result = receiver.push({
    access,
    delivery: s.delivery,
    signal: new AbortController().signal,
  })
  await reached.promise
  access.principal = 'bob'
  release.resolve()
  expect(await result).toHaveProperty('ok')
})

describe('maintenance isolation and independent saved', () => {
  it.each(['retry', 'recover'] as const)(
    'denies %s for a foreign tenant, revoked principal, or absent execution',
    async method => {
      const s = await setup()
      ok(
        await s.receiver.push({
          access: alice,
          delivery: withAccount(s.delivery),
          signal: new AbortController().signal,
        }),
      )
      const before = s.receiver.inspect()
      s.assembly.controls.access.check.always(input =>
        input.access.principal === 'revoked'
          ? { kind: 'denied' }
          : { kind: 'allowed', evidence: evidence('access') },
      )
      for (const input of [
        { access: { ...alice, tenant: tenantB }, execution: execution() },
        { access: { ...alice, principal: 'revoked' }, execution: execution() },
        { access: alice, execution: execution('absent') },
      ]) {
        expect(
          await s.receiver[method]({ ...input, signal: new AbortController().signal }),
        ).toMatchObject({ failure: { kind: 'denied' } })
        expect(s.receiver.inspect()).toEqual(before)
      }
    },
  )
  it.each(['targets', 'access', 'inspect', 'dispatches'] as const)(
    'names the actual throwing %s dependency',
    async dependency => {
      const s = await setup()
      const throws = async (): Promise<never> => {
        throw new Error(`private-${dependency}`)
      }
      const receiver = createAgentModelReceiver(
        {
          ...s.dependencies,
          targets:
            dependency === 'targets'
              ? { ...s.dependencies.targets, resolve: throws }
              : s.dependencies.targets,
          access: dependency === 'access' ? { check: throws } : s.dependencies.access,
          models: {
            ...s.dependencies.models,
            ...(dependency === 'inspect'
              ? { inspect: throws }
              : dependency === 'dispatches'
                ? { dispatches: throws }
                : {}),
          },
        },
        s.state,
      )
      expect(
        await receiver.push({
          access: alice,
          delivery: s.delivery,
          signal: new AbortController().signal,
        }),
      ).toEqual({ failure: { kind: 'unavailable', dependency } })
      expect(receiver.inspect().diagnostics).toHaveLength(1)
    },
  )
})

const signal = () => new AbortController().signal
async function drainTasks(state: ModelReceiverState<string>) {
  while (state.tasks.size) await Promise.all(state.tasks)
}

it('accepts every metric an over-limit failure may report, the file one and none included', async () => {
  const s = await setup()
  if (s.delivery.kind !== 'result') throw new Error('result required')
  const base = s.delivery
  for (const metric of [...OVER_LIMIT_METRICS, null]) {
    const delivery: ModelDelivery = {
      ...base,
      settlement: {
        ...base.settlement,
        termination: {
          kind: 'failed',
          fault: {
            cause: 'input-over-limit',
            diagnostic: 'too-large',
            upstreamStatus: null,
            reported: { metric, limit: '4', actual: '5' },
          },
        },
      },
    }
    const material = modelDeliveryMaterial(alice, delivery)
    const expected = modelReceivedDraft(delivery, s.pending.consumption)
    expect(readModelDeliveryMaterial(alice, material, expected)).not.toBeNull()
  }
  expect(OVER_LIMIT_METRICS).toContain('file-bytes')
})

// Typed by the union of the Model contract: a cause it gains fails typecheck here until this table has it.
const PLAIN_CAUSES: Record<
  Exclude<ModelFaultCause, 'input-over-limit' | 'replay-rejected'>,
  true
> = {
  'profile-withdrawn': true,
  excluded: true,
  modality: true,
  credential: true,
  'input-rejected': true,
  'upstream-unavailable': true,
  'stream-lost': true,
  'runtime-lost': true,
  persistence: true,
  'policy-unavailable': true,
  'upstream-protocol': true,
  'output-unavailable': true,
  unclassified: true,
}

it('reads back a result that failed for every cause the Model contract describes', async () => {
  const s = await setup()
  if (s.delivery.kind !== 'result') throw new Error('result required')
  const base = s.delivery
  const unreadable = Object.keys(PLAIN_CAUSES).filter(cause => {
    const fault = { cause, diagnostic: 'job-failed', upstreamStatus: null } as ModelFault
    const delivery: ModelDelivery = {
      ...base,
      settlement: { ...base.settlement, termination: { kind: 'failed', fault } },
    }
    const material = modelDeliveryMaterial(alice, delivery)
    const expected = modelReceivedDraft(delivery, s.pending.consumption)
    return readModelDeliveryMaterial(alice, material, expected) === null
  })
  expect(unreadable).toEqual([])
})

it('rejects an arbitrary OverLimitMetric in persisted received facts', async () => {
  const s = await setup()
  if (s.delivery.kind !== 'result') throw new Error('result required')
  const delivery: ModelDelivery = {
    ...s.delivery,
    settlement: {
      ...s.delivery.settlement,
      termination: {
        kind: 'failed',
        fault: {
          cause: 'input-over-limit',
          diagnostic: 'too large',
          upstreamStatus: null,
          reported: { metric: 'input-tokens', limit: '4', actual: '5' },
        },
      },
    },
  }
  const material = modelDeliveryMaterial(alice, delivery)
  const expected = modelReceivedDraft(delivery, s.pending.consumption)
  expect(readModelDeliveryMaterial(alice, material, expected)).not.toBeNull()
  const malformed = JSON.parse(JSON.stringify(material).replace('input-tokens', 'banana'))
  expect(readModelDeliveryMaterial(alice, malformed, expected)).toBeNull()
})

it.each(['retry', 'recover'] as const)(
  'keeps %s reports within two tenants with the same execution and another execution in one tenant',
  async method => {
    const s = await setup()
    s.assembly.controls.journal.failNext('received', { kind: 'commit-unknown', outcome: 'applied' })
    expect(await s.push()).toHaveProperty('failure.kind', 'outcome-unknown')
    expect(s.receiver.inspect().pending).toBe(1)
    const original = ok(resolveModelInvocationRef(s.pending.reference, alice.tenant))
    for (const [access, id, suffix] of [
      [{ ...alice, tenant: tenantB }, execution(), 'tenant-b'],
      [alice, execution('other-execution'), 'other-execution'],
    ] as const) {
      const pending = {
        ...s.pending,
        reference: ok(
          encodeModelInvocationRef({
            tenant: access.tenant,
            admission: original.admission,
            call: ok(decodeModelCallId(`mcall_${suffix}`)),
          }),
        ),
        position: { ...s.pending.position, work: suffix },
      }
      s.assembly.controls.journal.seed(
        seedInput({
          ...access,
          execution: id,
          operation: operation(`open-${suffix}`),
          instance: instance(suffix),
          grant: null,
          initial: [acceptedInput(suffix)],
          calls: [pending],
        }),
      )
      expect(ok(await s.receiver[method]({ access, execution: id, signal: signal() }))).toEqual({
        pending: 0,
        diagnostics: [],
      })
    }
    expect(
      ok(await s.receiver[method]({ access: alice, execution: execution(), signal: signal() })),
    ).toEqual({ pending: 0, diagnostics: [] })
  },
)

it.each(['targets', 'access', 'journal'] as const)(
  'does not turn a maintenance %s failure into an empty success',
  async dependency => {
    const s = await setup()
    const throws = async (): Promise<never> => {
      throw new Error('offline')
    }
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        targets:
          dependency === 'targets'
            ? { ...s.dependencies.targets, forExecution: throws }
            : s.dependencies.targets,
        access: dependency === 'access' ? { check: throws } : s.dependencies.access,
        provider:
          dependency === 'journal'
            ? {
                ...s.dependencies.provider,
                entries: { ...s.dependencies.provider.entries, receivedOf: throws },
              }
            : s.dependencies.provider,
      },
      s.state,
    )
    expect(
      await receiver.recover({ access: alice, execution: execution(), signal: signal() }),
    ).toEqual({
      failure: { kind: 'unavailable', owner: 'agent-model-receiver', diagnostic: dependency },
    })
  },
)

it('preserves explicit denied from the Journal entries read of maintenance without changing retained state', async () => {
  const s = await setup()
  const receiver = createAgentModelReceiver(
    {
      ...s.dependencies,
      provider: {
        ...s.dependencies.provider,
        entries: {
          ...s.dependencies.provider.entries,
          async receivedOf() {
            return { failure: { kind: 'denied', action: 'read' } }
          },
        },
      },
    },
    s.state,
  )
  expect(
    await receiver.recover({ access: alice, execution: execution(), signal: signal() }),
  ).toHaveProperty('failure.kind', 'denied')
  expect(receiver.inspect()).toEqual({ pending: 0, diagnostics: [] })
})

it.each(['targets', 'access', 'final-access'] as const)(
  'cancels an unresolved %s check without leaking a report or starting further reads',
  async phase => {
    const s = await setup(),
      entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>()
    let checks = 0,
      reads = 0
    const wait = async () => {
      entered.resolve()
      await release.promise
    }
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        targets: {
          ...s.dependencies.targets,
          async forExecution(input) {
            if (phase === 'targets') await wait()
            return s.dependencies.targets.forExecution(input)
          },
        },
        access: {
          async check(input) {
            checks++
            if ((phase === 'access' && checks === 1) || (phase === 'final-access' && checks === 2))
              await wait()
            return s.dependencies.access.check(input)
          },
        },
        provider: {
          ...s.dependencies.provider,
          materials: {
            ...s.dependencies.provider.materials,
            async read(input) {
              reads++
              return s.dependencies.provider.materials.read(input)
            },
          },
        },
      },
      s.state,
    )
    const stop = new AbortController()
    const pending = receiver.retry({ access: alice, execution: execution(), signal: stop.signal })
    await entered.promise
    stop.abort()
    expect(await pending).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'agent-model-receiver',
        diagnostic: 'maintenance-cancelled',
      },
    })
    expect(reads).toBe(0)
    expect(s.state.tasks.size).toBeGreaterThan(0)
    release.resolve()
    await drainTasks(s.state)
    expect(reads).toBe(0)
    expect(s.state.tasks.size).toBe(0)
  },
)

it('rechecks qualification after an awaited entries read and denies the final report after revocation', async () => {
  const s = await setup(),
    entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  let revoked = false
  const receiver = createAgentModelReceiver(
    {
      ...s.dependencies,
      access: {
        async check() {
          return revoked ? { kind: 'denied' } : { kind: 'allowed', evidence: evidence('access') }
        },
      },
      provider: {
        ...s.dependencies.provider,
        entries: {
          ...s.dependencies.provider.entries,
          async receivedOf(input) {
            entered.resolve()
            await release.promise
            return s.dependencies.provider.entries.receivedOf(input)
          },
        },
      },
    },
    s.state,
  )
  const pending = receiver.recover({ access: alice, execution: execution(), signal: signal() })
  await entered.promise
  revoked = true
  release.resolve()
  expect(await pending).toHaveProperty('failure.kind', 'denied')
})

it('freezes the original binding workset before authorization and excludes a concurrently added instance', async () => {
  const s = await setup(),
    entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  const originalRef = ok(resolveModelInvocationRef(s.pending.reference, alice.tenant))
  const laterRef = ok(
    encodeModelInvocationRef({
      ...originalRef,
      tenant: alice.tenant,
      call: ok(decodeModelCallId('mcall_concurrent')),
    }),
  )
  const laterPending = {
    ...s.pending,
    reference: laterRef,
    consumption: consumption('later'),
    position: { ...s.pending.position, work: 'later-binding' },
  }
  const inspected = ok(
    await s.dependencies.models.inspect({ ...alice, reference: s.pending.reference }),
  )
  if (inspected.kind !== 'found') throw new Error('original call required')
  const foreignReads: string[] = [],
    limitedTargets: unknown[] = []
  let first = true
  const receiver = createAgentModelReceiver(
    {
      ...s.dependencies,
      access: {
        async check(input) {
          if (input.access.principal !== 'limited')
            return { kind: 'allowed', evidence: evidence('access') }
          limitedTargets.push(input.target)
          if (input.target.kind !== 'execution' || input.target.execution !== execution())
            return { kind: 'denied' }
          if (first) {
            first = false
            entered.resolve()
            await release.promise
          }
          return { kind: 'allowed', evidence: evidence('access') }
        },
      },
      models: {
        async inspect(input) {
          return input.reference === laterRef
            ? {
                ok: {
                  kind: 'found',
                  state: {
                    ...inspected.state,
                    call: ok(decodeModelCallId('mcall_concurrent')),
                    consumer: laterPending.position,
                  },
                },
              }
            : s.dependencies.models.inspect(input)
        },
        dispatches: () => s.dependencies.models.dispatches({ ...alice, call: originalRef.call }),
      },
      provider: {
        ...s.dependencies.provider,
        materials: {
          ...s.dependencies.provider.materials,
          async read(input) {
            const result = await s.dependencies.provider.materials.read(input)
            if (input.principal === 'limited' && JSON.stringify(result).includes('later-binding'))
              foreignReads.push('later')
            return result
          },
        },
      },
    },
    s.state,
  )
  s.assembly.controls.journal.failNext('received', { kind: 'commit-unknown', outcome: 'applied' })
  expect(
    await receiver.push({ access: alice, delivery: s.delivery, signal: signal() }),
  ).toHaveProperty('failure.kind', 'outcome-unknown')
  await drainTasks(s.state)
  const maintaining = receiver.retry({
    access: { ...alice, principal: 'limited' },
    execution: execution(),
    signal: signal(),
  })
  await entered.promise
  ok(
    await s.dependencies.provider.journal.attach({
      ...alice,
      execution: execution(),
      operation: operation('later-attach'),
      instance: instance('later'),
      grant: null,
      takeover: evidence('later-takeover'),
      recovery: evidence('later-recovery'),
    }),
  )
  expect(s.assembly.controls.journal.issue(execution(), [laterPending], alice.tenant)).toBe(true)
  const prior = withAccount(s.delivery)
  if (prior.kind !== 'result' || !prior.accounts[0]?.account) throw new Error('account required')
  const delivery: ModelDelivery = {
    ...prior,
    consumer: laterPending.position,
    key: { ...prior.key, reference: laterRef },
    accounts: prior.accounts.map(item => ({
      ...item,
      account:
        item.account === null
          ? null
          : {
              ...item.account,
              subject: { kind: 'model_call', id: ok(decodeModelCallId('mcall_concurrent')) },
            },
    })),
  }
  ok(await receiver.push({ access: alice, delivery, signal: signal() }))
  release.resolve()
  const report = ok(await maintaining)
  expect(report.diagnostics).toEqual([])
  expect(foreignReads).toEqual([])
  ok(
    await receiver.retry({
      access: { ...alice, principal: 'limited' },
      execution: execution(),
      signal: signal(),
    }),
  )
  expect(new Set(limitedTargets.map(target => JSON.stringify(target)))).toEqual(
    new Set([JSON.stringify({ kind: 'execution', execution: execution() })]),
  )
})

it('does not report success when retry cannot read original Model authority for an unknown commit', async () => {
  const s = await setup()
  s.assembly.controls.journal.failNext('received', { kind: 'commit-unknown', outcome: 'pending' })
  expect(await s.push()).toHaveProperty('failure.kind', 'outcome-unknown')
  const receiver = createAgentModelReceiver(
    {
      ...s.dependencies,
      models: {
        ...s.dependencies.models,
        async inspect() {
          return { failure: { kind: 'unavailable', dependency: 'model', diagnostic: 'offline' } }
        },
      },
    },
    s.state,
  )
  expect(await receiver.retry({ access: alice, execution: execution(), signal: signal() })).toEqual(
    { failure: { kind: 'unavailable', owner: 'agent-model-receiver', diagnostic: 'inspect' } },
  )
  expect(receiver.inspect().pending).toBe(1)
})

it('does not start the next binding qualification after cancellation of the first check', async () => {
  const s = await setup(),
    entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  const targets = ok(
    await s.dependencies.targets.forExecution({ access: alice, execution: execution() }),
  )
  const first = targets[0]
  if (!first) throw new Error('original target required')
  let checks = 0
  const receiver = createAgentModelReceiver(
    {
      ...s.dependencies,
      targets: {
        ...s.dependencies.targets,
        async forExecution() {
          return { ok: [first, { ...first, instance: instance('other') }] }
        },
      },
      access: {
        async check() {
          checks++
          entered.resolve()
          await release.promise
          return { kind: 'allowed', evidence: evidence('allowed') }
        },
      },
    },
    s.state,
  )
  const stop = new AbortController()
  const pending = receiver.retry({ access: alice, execution: execution(), signal: stop.signal })
  await entered.promise
  stop.abort()
  expect(await pending).toHaveProperty('failure.diagnostic', 'maintenance-cancelled')
  release.resolve()
  await drainTasks(s.state)
  expect(checks).toBe(1)
})

it.each(['unknown', 'saved'] as const)(
  'does not start material verification after cancelling an already issued %s maintenance query',
  async initial => {
    const s = await setup(),
      entered = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>()
    if (initial === 'unknown') {
      s.assembly.controls.journal.failNext('received', {
        kind: 'commit-unknown',
        outcome: 'applied',
      })
      expect(await s.push()).toHaveProperty('failure.kind', 'outcome-unknown')
    } else ok(await s.push())
    const received = s.dependencies.provider.received
    if (!received) throw new Error('received provider required')
    let reads = 0
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        provider: {
          ...s.dependencies.provider,
          received: {
            ...received,
            async query(input) {
              entered.resolve()
              await release.promise
              return received.query(input)
            },
          },
          materials: {
            ...s.dependencies.provider.materials,
            async read(input) {
              reads++
              return s.dependencies.provider.materials.read(input)
            },
          },
        },
      },
      s.state,
    )
    const stop = new AbortController()
    const pending = receiver[initial === 'unknown' ? 'retry' : 'recover']({
      access: alice,
      execution: execution(),
      signal: stop.signal,
    })
    await entered.promise
    stop.abort()
    expect(await pending).toHaveProperty('failure.diagnostic', 'maintenance-cancelled')
    release.resolve()
    await drainTasks(s.state)
    expect(reads).toBe(initial === 'unknown' ? 0 : 1)
    expect(receiver.inspect().pending).toBe(1)
    expect([...s.state.receptions.values()][0]?.commit.kind).toBe('unknown')
    expect(
      ok(await receiver.retry({ access: alice, execution: execution(), signal: signal() })).pending,
    ).toBe(0)
    expect(reads).toBe(initial === 'unknown' ? 1 : 2)
  },
)

it.each(['retry', 'recover'] as const)(
  '%s of an execution whose record is settled has nothing pending: nothing is owed to it any more (AG-59)',
  async method => {
    const s = await setup()
    const settled = async () => ({ failure: { kind: 'terminal' } }) as const
    const receiver = createAgentModelReceiver(
      { ...s.dependencies, targets: { ...s.dependencies.targets, forExecution: settled } },
      createModelReceiverState<string>(),
    )
    const answer = await receiver[method]({
      access: alice,
      execution: execution(),
      signal: signal(),
    })
    expect(answer).toMatchObject({ ok: { pending: 0 } })
  },
)
it.each(['retry', 'recover'] as const)(
  '%s of an execution whose calls all have their results has nothing pending',
  async method => {
    const s = await setup()
    let checks = 0
    const receiver = createAgentModelReceiver(
      {
        ...s.dependencies,
        targets: { ...s.dependencies.targets, forExecution: async () => ({ ok: [] }) },
        access: {
          async check() {
            checks++
            return { kind: 'allowed', evidence: evidence('allowed') }
          },
        },
      },
      createModelReceiverState<string>(),
    )
    const answer = await receiver[method]({
      access: alice,
      execution: execution(),
      signal: new AbortController().signal,
    })
    expect(answer).toEqual({ ok: expect.objectContaining({ pending: 0 }) })
    expect(checks).toBe(0)
  },
)
