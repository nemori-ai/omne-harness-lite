import { setImmediate as nextTurn } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { createModelRuntime } from '@omne-harness/model'
import type { ModelCommands, TransportFact } from '@omne-harness/model-contract/provider'
import { runtimeFixture, configuration, eventually } from './runtime-fixture.ts'
import { callId, instance, op, proof, unbox } from './memory-fixture.ts'

setFlagsFromString('--expose-gc')
const gc: unknown = runInNewContext('gc')
async function collect() {
  if (typeof gc !== 'function') throw new Error('GC is required for the lifetime assertion')
  for (let round = 0; round < 4; round++) {
    await nextTurn()
    gc()
  }
}

it.each(['completed', 'stream-lost'] as const)(
  'releases the %s send stream while its public observation remains alive',
  async ending => {
    const f = runtimeFixture()
    const streams: WeakRef<AsyncIterable<TransportFact>>[] = []
    const provider = createModelRuntime(
      {
        ...f.dependencies,
        send: {
          async send(demand, signal) {
            const sent = await f.dependencies.send.send(demand, signal)
            if (sent.kind !== 'started') return sent
            const facts: AsyncIterable<TransportFact> = {
              [Symbol.asyncIterator]: () => sent.facts[Symbol.asyncIterator](),
            }
            streams.push(new WeakRef(facts))
            return { ...sent, facts }
          },
        },
      },
      configuration,
    )
    try {
      unbox(await f.dependencies.commands.admit(f.admit))
      const stream = f.channel(f.admit.call)
      stream.ready.resolve()
      stream.push([
        { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
        { kind: 'block-delta', index: '0', delta: 'complete' },
      ])
      if (ending === 'completed')
        stream.push([
          {
            kind: 'ended',
            termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
          },
        ])
      else stream.finish()
      const claim = {
        principal: f.principal,
        tenant: f.tenant,
        call: f.admit.call,
        operation: op('material-lifetime'),
        instance: instance(f.admit.call),
        continuity: proof(f.admit.call),
      }
      const expected =
        ending === 'completed'
          ? { ok: undefined }
          : { failure: { kind: 'unavailable', diagnostic: 'fact-stream-failed' } }
      expect(await provider.driver.drive(claim, new AbortController().signal)).toMatchObject(
        expected,
      )
      expect(stream.returns).toBe(ending === 'completed' ? 1 : 0)
      expect(stream.closes).toBe(1)
      expect(streams).toHaveLength(1)
      await collect()
      expect(streams[0]?.deref()).toBeUndefined()
      expect(await provider.driver.drive(claim, new AbortController().signal)).toMatchObject(
        expected,
      )
      expect(stream.starts).toBe(1)
      expect(stream.returns).toBe(ending === 'completed' ? 1 : 0)
      const route = unbox(
        await provider.runtime.instances.connect({
          principal: f.principal,
          tenant: f.tenant,
          reference: f.reference,
        }),
      )
      if (route.kind !== 'live') throw new Error('completed observation is unavailable')
      const observer = route.handle
        .observe({ ...f.admit, signal: new AbortController().signal })
        [Symbol.asyncIterator]()
      try {
        expect(await observer.next()).toMatchObject({
          value: {
            kind: 'snapshot',
            value: { blocks: [{ value: 'complete' }], state: { phase: 'settled' } },
          },
        })
      } finally {
        await observer.return?.()
      }
    } finally {
      await f.dispose()
    }
  },
)

type Recovery = Awaited<ReturnType<ModelCommands<unknown>['loadRecovery']>>

/** A call whose send record went unknown after the request started: the send is held for the original operation. */
async function heldOnUnknownRecord() {
  let original: Parameters<ModelCommands<unknown>['recordSend']>[0] | undefined
  const recovery: { next: Recovery | undefined } = { next: undefined }
  const f = runtimeFixture({}, commands => ({
    ...commands,
    async loadRecovery(input) {
      const answer = recovery.next
      recovery.next = undefined
      return answer ?? commands.loadRecovery(input)
    },
    async recordSend(input) {
      if (!original) {
        original = input
        f.controls.commands.injectUnknown({ ...input, method: 'recordSend', effect: 'applied' })
      }
      return commands.recordSend(input)
    },
  }))
  unbox(await f.provider.runtime.calls.admit(f.admit))
  await f.start(f.admit.call)
  await eventually(() => f.results.has(f.admit.call))
  expect(f.results.get(f.admit.call)).toMatchObject({
    failure: { kind: 'unavailable', diagnostic: 'send-record-unconfirmed' },
  })
  expect(f.channel(f.admit.call)).toMatchObject({ starts: 1, returns: 0, closes: 0 })
  return { f, recovery, original: () => original }
}

it('lets go of a send left on an unknown write once its call is no longer driven, and gives its resources back (#2398)', async () => {
  const { f } = await heldOnUnknownRecord()
  try {
    f.denied.add('send')
    expect(await f.drive()).toMatchObject({ failure: { kind: 'denied' } })
    expect(f.channel(f.admit.call)).toMatchObject({ starts: 1, returns: 1, closes: 1 })
    f.denied.delete('send')
    const next = { ...f.admit, call: callId('next'), operation: op('admit-next') }
    unbox(await f.provider.runtime.calls.admit(next))
    await f.start(next.call)
    expect(f.channel(next.call).starts).toBe(1)
  } finally {
    await f.dispose()
  }
})

it('lets go of a held send when the next drive cannot read the call and will not be woken again (#2398)', async () => {
  const { f, recovery } = await heldOnUnknownRecord()
  try {
    recovery.next = { failure: { kind: 'denied', action: 'recovery' } }
    expect(await f.drive()).toEqual({ failure: { kind: 'denied', action: 'recovery' } })
    expect(f.channel(f.admit.call)).toMatchObject({ starts: 1, returns: 1, closes: 1 })
  } finally {
    await f.dispose()
  }
})

it('keeps a held send when the next drive cannot read the call for now, and the drive after it recognizes the original write (#2398)', async () => {
  const { f, recovery, original } = await heldOnUnknownRecord()
  try {
    const busy = { kind: 'unavailable', dependency: 'store', diagnostic: 'busy' } as const
    recovery.next = { failure: busy }
    expect(await f.drive()).toEqual({ failure: busy })
    expect(f.channel(f.admit.call)).toMatchObject({ starts: 1, returns: 0, closes: 0 })
    const sent = original()
    if (sent === undefined) throw new Error('no original send record')
    f.controls.commands.reveal({ ...f.admit, operation: sent.operation, result: 'committed' })
    f.channel(f.admit.call).push([
      { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
      { kind: 'block-delta', index: '0', delta: 'complete' },
      {
        kind: 'ended',
        termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
      },
    ])
    expect(await f.drive()).toEqual({ ok: undefined })
    expect(f.channel(f.admit.call)).toMatchObject({ starts: 1, returns: 1, closes: 1 })
  } finally {
    await f.dispose()
  }
})

it('lets go of a held send, its activity and its route when the host will not drive the call again until a new wake (#2404)', async () => {
  const { f } = await heldOnUnknownRecord()
  try {
    const access = { principal: f.principal, tenant: f.tenant, reference: f.reference }
    expect(unbox(await f.provider.runtime.instances.connect(access)).kind).toBe('live')
    await f.provider.driver.letGo?.({ tenant: f.tenant, call: f.admit.call })
    expect(f.channel(f.admit.call)).toMatchObject({ starts: 1, returns: 1, closes: 1 })
    expect(unbox(await f.provider.runtime.instances.connect(access))).toEqual({
      kind: 'no-live-route',
    })
  } finally {
    await f.dispose()
  }
})
