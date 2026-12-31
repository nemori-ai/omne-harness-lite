import { expect, it, vi } from 'vitest'
import { judgeContentBlock } from '@omne-harness/content-block'
import type { SendStart } from '@omne-harness/model'
import type { ModelFailure } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  judgeFixedModelRequest,
  type CredentialFailure,
  type CredentialResolution,
  type ModelCommands,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import {
  credentialPort,
  sendFixture,
  signal,
  synthetic,
  secrets,
  collect,
  faultCommands,
} from './send-fixture.ts'
import { instance, op, proof, unbox } from './memory-fixture.ts'

it('refuses the official layer of a source that is not an official profile before resolving or starting', async () => {
  let resolved = 0
  const f = await sendFixture({
    configureSource(source) {
      Reflect.set(source, 'official', false)
    },
    credentials: {
      layerOf: () => fail({ kind: 'unavailable' }),
      resolve() {
        resolved += 1
        return succeed(secrets)
      },
    },
  })
  expect(await f.makeSender().send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: {
      kind: 'unavailable',
      dependency: 'model-send-source',
      diagnostic: 'official-layer-not-official',
    },
  })
  expect(resolved).toBe(0)
  expect(f.counts().starts).toBe(0)
})

it('sends with the tenant layer of a source that is not an official profile', async () => {
  const f = await sendFixture({
    tenant: true,
    configureSource(source) {
      Reflect.set(source, 'official', false)
    },
    credentials: {
      layerOf: () => fail({ kind: 'unavailable' }),
      resolve: () => succeed(secrets),
    },
  })
  const result = await f.makeSender().send(f.demand, signal())
  expect(result.kind).toBe('started')
  if (result.kind !== 'started') throw new Error('send fixture')
  await collect(result.facts)
})

it('sends a request the judge has judged without copying it, and reads it once', async () => {
  const f = await sendFixture()
  const judged = judgeFixedModelRequest(f.demand.request)
  if (!('ok' in judged)) throw new Error('send fixture')
  const copies = vi.spyOn(globalThis, 'structuredClone')
  const reads = [vi.spyOn(Reflect, 'ownKeys'), vi.spyOn(Object, 'keys')]
  try {
    const result = await f.makeSender().send({ ...f.demand, request: judged.ok }, signal())
    expect(result.kind).toBe('started')
    const copied = copies.mock.calls.some(
      ([value]) => (value as { request?: unknown } | null)?.request === judged.ok,
    )
    expect(copied).toBe(false)
    const read = reads.flatMap(spy => spy.mock.calls).filter(([of]) => of === judged.ok)
    expect(read).toHaveLength(1)
  } finally {
    copies.mockRestore()
    for (const spy of reads) spy.mockRestore()
  }
})

it('holds a request the judge refuses apart from the caller, and names its fault', async () => {
  const f = await sendFixture()
  const request = { ...f.demand.request, kind: 'image' }
  const result = await f.makeSender().send({ ...f.demand, request: request as never }, signal())
  expect(result).toEqual({
    kind: 'not-started',
    failure: { kind: 'invalid', field: '/kind', reason: 'value' },
  })
})

for (const tenant of [false, true])
  it(`reads the fixed ${tenant ? 'tenant' : 'official'} layer of the supplier's provider at the send`, async () => {
    const observed: unknown[] = []
    const f = await sendFixture({
      tenant,
      credentials: {
        layerOf: () => fail({ kind: 'unavailable' }),
        resolve(input) {
          observed.push(input)
          return succeed(secrets)
        },
      },
    })
    const result = await f.makeSender().send(f.demand, signal())
    expect(observed).toEqual([
      {
        provider: f.request.suppliers[0].provider,
        layer: { layer: tenant ? 'tenant' : 'official' },
        purpose: 'model-send',
        access: { principal: f.principal, tenant: f.tenant },
      },
    ])
    expect(f.counts()).toMatchObject({ starts: 1, valueMatches: true })
    if (result.kind !== 'started') throw new Error('send fixture')
    await collect(result.facts)
  })

for (const [stage, acquired, released] of [
  ['acquire', 0, []],
  ['prepare', 1, ['resource']],
  ['materialize', 1, ['prepared', 'resource']],
] as const)
  it(`reports a safe not-started failure and releases owned resources when ${stage} throws`, async () => {
    const f = await sendFixture()
    const sender = f.makeSender({
      resources: {
        async acquire(input) {
          if (stage === 'acquire') throw new Error(synthetic)
          const resource = unbox(await f.resources.acquire(input))
          return {
            ok: {
              ...resource,
              transport: {
                async prepare(request, supplier, dispatch) {
                  if (stage === 'prepare') throw new Error(synthetic)
                  const prepared = unbox(
                    await resource.transport.prepare(request, supplier, dispatch),
                  )
                  return {
                    ok: {
                      ...prepared,
                      async materialize() {
                        throw new Error(synthetic)
                      },
                    },
                  }
                },
              },
            },
          }
        },
      },
    })
    expect(await sender.send(f.demand, signal())).toEqual({
      kind: 'not-started',
      failure: {
        kind: 'unavailable',
        dependency: 'model-send',
        diagnostic: expect.stringMatching(
          /^transport-prepare-threw: Error at [\w.]+ send\.spec\.ts:\d+$/u,
        ),
      },
    })
    expect(f.counts()).toMatchObject({ acquired, starts: 0, pulls: 0, returns: 0 })
    expect(f.events).toEqual(released)
  })

it.each([
  ['request/parameters', 'media-not-read', 'input-rejected'],
  ['supplier.adoption', 'not-installed', 'profile-withdrawn'],
])(
  'a request the transport refuses says which field and why, not only that it was invalid (#5b): %s',
  async (field, reason, cause) => {
    const f = await sendFixture()
    const refused = { kind: 'invalid', field, reason } as const
    const sender = f.makeSender({
      resources: {
        async acquire(input) {
          const resource = unbox(await f.resources.acquire(input))
          return {
            ok: {
              ...resource,
              transport: {
                async prepare(request, supplier, dispatch) {
                  const prepared = unbox(
                    await resource.transport.prepare(request, supplier, dispatch),
                  )
                  return { ok: { ...prepared, materialize: async () => ({ failure: refused }) } }
                },
              },
            },
          }
        },
      },
    })
    await sender.send(f.demand, signal())
    expect(unbox(await f.dependencies.commands.dispatches(f.admit))[0]).toMatchObject({
      send: 'not-sent',
      terminal: {
        kind: 'failed',
        fault: {
          cause,
          diagnostic:
            reason === 'not-installed'
              ? expect.stringMatching(/was not sent and is not charged; make the call again$/u)
              : `transport-invalid: field=${field} reason=${reason}`,
        },
      },
    })
  },
)

it('preserves two original receive windows using only public send results and rejects crossed bindings', async () => {
  const judged = judgeContentBlock({
    kind: 'text',
    id: 'send-text',
    visibility: { toHuman: true, toModel: true },
    text: 'received from the original stream',
  })
  if ('rejected' in judged) throw new Error('text fixture')
  const f = await sendFixture({
    facts: [
      { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
      { kind: 'block-delta', index: '0', delta: 'received from the original stream' },
      { kind: 'block-seal', index: '0', block: judged.ok },
    ],
  })
  const other = await f.additionalDemand()
  const sender = f.makeSender()
  const first = await sender.send(f.demand, signal())
  const second = await sender.send(other, signal())
  if (first.kind !== 'started' || second.kind !== 'started') throw new Error('send fixture')
  expect(first.window).not.toBe(second.window)
  const firstFacts = await collect(first.facts)
  const secondFacts = await collect(second.facts)
  const commands = f.dependencies.commands
  const firstInput = {
    ...f.demand.execution,
    operation: op('preserve-first'),
    expected: unbox(await commands.loadRecovery(f.demand)).state.revision,
    dispatch: f.demand.dispatch,
    window: first.window,
    facts: firstFacts,
  }
  const secondInput = {
    ...other.execution,
    operation: op('preserve-second'),
    expected: unbox(await commands.loadRecovery(other)).state.revision,
    dispatch: other.dispatch,
    window: second.window,
    facts: secondFacts,
  }
  expect(firstInput.instance).not.toBe(secondInput.instance)
  for (const [change, binding] of [
    ['tenant', { tenant: f.otherTenant }],
    ['call', { call: other.call }],
    ['execution', { generation: other.execution.generation, instance: other.execution.instance }],
    ['dispatch', { dispatch: other.dispatch }],
    ['window', { window: second.window }],
  ] as const) {
    expect(
      await commands.preserve({ ...firstInput, ...binding, operation: op(`wrong-${change}`) }),
    ).toHaveProperty('failure')
  }
  const savedFirst = unbox(await commands.preserve(firstInput))
  const savedSecond = unbox(await commands.preserve(secondInput))
  expect(savedFirst.call).toBe(f.demand.call)
  expect(savedSecond.call).toBe(other.call)
  for (const saved of [savedFirst, savedSecond]) {
    expect(saved.blocks).toEqual([{ kind: 'sealed', index: '0', block: judged.ok }])
  }
  expect(f.counts()).toMatchObject({ starts: 2, acquired: 2 })
  expect(f.events).toEqual([
    'materialized',
    'prepared',
    'resource',
    'materialized',
    'prepared',
    'resource',
  ])
})

for (const effect of ['applied', 'not-applied'] as const)
  it(`hands back the confirmed original window and untouched stream after recordSend ${effect}`, async () => {
    const f = await sendFixture()
    const fault = faultCommands(f, 'recordSend', effect)
    const materialize = fault.commands.recordMaterialization
    const opened: string[] = []
    fault.commands.recordMaterialization = input => {
      opened.push(input.window)
      return materialize(input)
    }
    const sender = f.makeSender({ commands: fault.commands })
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    expect(opened).toHaveLength(1)
    expect(f.counts()).toMatchObject({ starts: 1, acquired: 1, pulls: 0, returns: 0 })
    expect(f.events).toEqual([])
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    fault.reveal()
    const recovered = await sender.send(f.demand, signal())
    if (recovered.kind !== 'started') throw new Error('send fixture')
    expect(recovered.window).toBe(opened[0])
    expect(f.counts().pulls).toBe(0)
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    const facts = await collect(recovered.facts)
    expect(facts).toEqual([
      { kind: 'block-open', index: 'one', mode: 'append', content: 'text' },
      { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
    ])
    expect(facts).toHaveLength(f.delivered.length)
    facts.forEach((fact, index) => expect(fact).toBe(f.delivered[index]))
    expect(() => recovered.facts[Symbol.asyncIterator]()).toThrow('facts-already-consumed')
    expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    expect(f.counts()).toMatchObject({ starts: 1, acquired: 1 })
    expect(fault.inputs).toHaveLength(2)
    expect(fault.inputs[1]).toEqual(fault.inputs[0])
  })

it('commits once before sending: the materialization write opens the receive window', async () => {
  const f = await sendFixture()
  const writes: string[] = []
  const base = f.dependencies.commands
  const sender = f.makeSender({
    commands: {
      ...base,
      recordMaterialization(input) {
        writes.push('recordMaterialization')
        return base.recordMaterialization(input)
      },
      openReceiveWindow(input) {
        writes.push('openReceiveWindow')
        return base.openReceiveWindow(input)
      },
      recordSend(input) {
        writes.push(`recordSend after ${String(f.counts().starts)} start`)
        return base.recordSend(input)
      },
    },
  })
  const sent = await sender.send(f.demand, signal())
  expect(sent.kind).toBe('started')
  if (sent.kind === 'started') await collect(sent.facts)
  expect(writes).toEqual(['recordMaterialization', 'recordSend after 1 start'])
})

for (const method of ['recordMaterialization', 'recordSend'] as const)
  for (const effect of ['applied', 'not-applied'] as const)
    for (const queryFailure of ['denied', 'throw', 'unknown'] as const)
      it(`retains ${method} ${effect} through query ${queryFailure} and resumes the original write`, async () => {
        const f = await sendFixture()
        const other = await f.additionalDemand()
        const fault = faultCommands(f, method, effect)
        let querying = false
        const sender = f.makeSender({
          commands: {
            ...fault.commands,
            query(input) {
              if (querying && queryFailure === 'throw') throw new Error(synthetic)
              if (querying && queryFailure === 'unknown')
                return Promise.resolve({ ok: { kind: 'unknown' } })
              return fault.commands.query(input)
            },
          },
        })
        expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
        querying = true
        if (queryFailure === 'denied') f.denied.add('facts')
        expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
        expect(fault.inputs).toHaveLength(1)
        expect(f.counts()).toMatchObject({
          acquired: 1,
          starts: method === 'recordSend' ? 1 : 0,
          pulls: 0,
          returns: 0,
        })
        expect(f.events).toEqual([])
        querying = false
        f.denied.delete('facts')
        fault.reveal()
        const recovered = await sender.send(f.demand, signal())
        expect(recovered.kind).toBe('started')
        expect(fault.inputs).toHaveLength(2)
        expect(fault.inputs[1]).toEqual(fault.inputs[0])
        expect(f.counts()).toMatchObject({ acquired: 1, starts: 1, pulls: 0, returns: 0 })
        if (recovered.kind !== 'started') throw new Error('send fixture')
        await collect(recovered.facts)
        expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
        const next = await sender.send(other, signal())
        expect(next.kind).toBe('started')
        if (next.kind === 'started') await collect(next.facts)
      })

for (const method of ['recordMaterialization', 'recordSend'] as const)
  it(`retains committed ${method} when replay cannot yet return its original receipt`, async () => {
    const f = await sendFixture()
    const fault = faultCommands(f, method, 'applied')
    let denyReplay = false
    if (method === 'recordMaterialization') {
      const run = fault.commands.recordMaterialization
      fault.commands.recordMaterialization = input =>
        denyReplay
          ? Promise.resolve({ failure: { kind: 'denied', action: 'receipt' } })
          : run(input)
    } else {
      const run = fault.commands.recordSend
      fault.commands.recordSend = input =>
        denyReplay
          ? Promise.resolve({ failure: { kind: 'denied', action: 'receipt' } })
          : run(input)
    }
    const sender = f.makeSender({ commands: fault.commands })
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    fault.reveal()
    denyReplay = true
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    expect(f.counts()).toMatchObject({
      acquired: 1,
      starts: method === 'recordSend' ? 1 : 0,
      pulls: 0,
      returns: 0,
    })
    expect(f.events).toEqual([])
    denyReplay = false
    const recovered = await sender.send(f.demand, signal())
    expect(recovered.kind).toBe('started')
    expect(fault.inputs).toHaveLength(2)
    expect(fault.inputs[1]).toEqual(fault.inputs[0])
    if (recovered.kind !== 'started') throw new Error('send fixture')
    await collect(recovered.facts)
    expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
  })

for (const boundary of ['resolve', 'start'] as const)
  it(`a synchronously reentered product closure at ${boundary} resolves and starts once and preserves its original stream`, async () => {
    const f = await sendFixture()
    const coordinator = f.controls.send.coordinator
    let reenter: (() => SendStart) | undefined
    let nested: SendStart | undefined
    let resolutions = 0
    const sender = f.makeSender({
      coordinator: {
        ...coordinator,
        withinCurrent(input, receipt, window, start) {
          return coordinator.withinCurrent(input, receipt, window, selection => {
            reenter = () => start(selection)
            return start(selection)
          })
        },
      },
      credentials: {
        layerOf: () => fail({ kind: 'unavailable' }),
        resolve() {
          resolutions += 1
          if (boundary === 'resolve' && resolutions === 1) nested = reenter?.()
          return succeed(secrets)
        },
      },
      resources: {
        async acquire(input) {
          const resource = unbox(await f.resources.acquire(input))
          return {
            ok: {
              ...resource,
              startWithCredential(...args) {
                if (boundary === 'start') nested = reenter?.()
                return resource.startWithCredential(...args)
              },
            },
          }
        },
      },
    })
    const result = await sender.send(f.demand, signal())
    expect(resolutions).toBe(1)
    expect(nested?.kind).toBe('unknown')
    expect(result.kind).toBe('started')
    expect(f.counts()).toMatchObject({ starts: 1, pulls: 0, returns: 0 })
    expect(f.events).toEqual([])
    if (result.kind !== 'started') throw new Error('send fixture')
    expect(await collect(result.facts)).toHaveLength(2)
    expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    expect(f.counts().starts).toBe(1)
  })

for (const method of ['recordMaterialization'] as const)
  it(`releases ${method} after authoritative not-committed and a definite write rejection`, async () => {
    const f = await sendFixture()
    const other = await f.additionalDemand()
    const fault = faultCommands(f, method, 'not-applied')
    const sender = f.makeSender({ commands: fault.commands })
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    fault.reveal()
    unbox(await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel-unwritten') }))
    expect((await sender.send(f.demand, signal())).kind).toBe('not-started')
    expect(fault.inputs).toHaveLength(2)
    expect(fault.inputs[1]).toEqual(fault.inputs[0])
    expect(f.counts().starts).toBe(0)
    expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
    const next = await sender.send(other, signal())
    expect(next.kind).toBe('started')
    if (next.kind === 'started') await collect(next.facts)
  })

const FAILURES: Readonly<Record<string, CredentialFailure>> = {
  missing: { kind: 'missing' },
  incomplete: { kind: 'incomplete', missing: ['apiKey'] },
  revoked: { kind: 'revoked' },
  unreadable: { kind: 'unreadable' },
  denied: { kind: 'denied' },
  unavailable: { kind: 'unavailable' },
}
const FINAL = ['missing', 'incomplete', 'revoked', 'unreadable']
for (const kind of ['value', ...Object.keys(FAILURES)]) {
  it(`resolves tenant ${kind} only at the actual send boundary`, async () => {
    const failure = FAILURES[kind]
    const resolution: CredentialResolution =
      failure === undefined ? succeed(secrets) : fail(failure)
    const observed: unknown[] = []
    const credentials = credentialPort(resolution)
    const resolve = credentials.resolve
    credentials.resolve = input => {
      observed.push(input)
      return resolve(input)
    }
    const f = await sendFixture({ tenant: true, credentials })
    const result = await f.makeSender().send(f.demand, signal())
    expect(observed).toEqual([
      {
        provider: f.request.suppliers[0].provider,
        layer: { layer: 'tenant' },
        purpose: 'model-send',
        access: { principal: f.principal, tenant: f.tenant },
      },
    ])
    expect(f.counts().starts).toBe(kind === 'value' ? 1 : 0)
    const recorded = unbox(await f.dependencies.commands.dispatches(f.admit))[0]
    expect(recorded?.send).toBe(kind === 'value' ? 'started' : 'not-sent')
    expect(recorded?.terminal ?? null).toEqual(
      FINAL.includes(kind)
        ? {
            kind: 'failed',
            fault: {
              cause: 'credential',
              diagnostic: `credential-${kind}`,
              upstreamStatus: null,
              unsent: true,
            },
          }
        : null,
    )
    if (result.kind === 'started') {
      expect(f.counts().valueMatches).toBe(true)
      await collect(result.facts)
    } else {
      expect(result).toMatchObject(
        kind === 'denied'
          ? { kind: 'not-started', failure: { kind: 'denied', action: 'model-credential' } }
          : {
              kind: 'not-started',
              failure: {
                kind: 'unavailable',
                dependency: 'model-credential',
                diagnostic: `credential-${kind}`,
              },
            },
      )
      expect(JSON.stringify(result)).not.toContain(synthetic)
    }
  })
}
for (const method of ['recordSend', 'preserve'] as const)
  for (const kind of ['denied', 'stale-instance', 'conflict'] as const)
    it(`answers a definite ${kind} of ${method} for a missing credential`, async () => {
      const f = await sendFixture({
        tenant: true,
        credentials: credentialPort(fail({ kind: 'missing' })),
      })
      const rejection = (input: { instance: unknown; operation: unknown; expected: unknown }) =>
        (kind === 'denied'
          ? { kind, action: 'record-refused' }
          : kind === 'stale-instance'
            ? { kind, instance: input.instance }
            : { kind, operation: input.operation, revision: input.expected }) as ModelFailure
      const commands: typeof f.dependencies.commands = { ...f.dependencies.commands }
      if (method === 'recordSend')
        commands.recordSend = async input => ({ failure: rejection(input) })
      else commands.preserve = async input => ({ failure: rejection(input) })
      const sender = f.makeSender({ commands })
      const result = await sender.send(f.demand, signal())
      expect(result).toMatchObject({ kind: 'not-started', failure: { kind } })
      const recorded = unbox(await f.dependencies.commands.dispatches(f.admit))[0]
      expect(recorded?.send).toBe(method === 'recordSend' ? 'prepared' : 'not-sent')
      expect(recorded?.terminal ?? null).toBeNull()
      expect(f.counts().starts).toBe(0)
    })
for (const method of ['recordSend', 'preserve'] as const)
  it(`keeps a definite ${method} rejection when the release then fails, and answers again from the records`, async () => {
    const f = await sendFixture({
      tenant: true,
      credentials: credentialPort(fail({ kind: 'missing' })),
    })
    const commands: typeof f.dependencies.commands = { ...f.dependencies.commands }
    const denied = { failure: { kind: 'denied', action: 'record-refused' } } as const
    if (method === 'recordSend') commands.recordSend = async () => denied
    else commands.preserve = async () => denied
    f.releaseFailures.add('resource')
    const sender = f.makeSender({ commands })
    expect(await sender.send(f.demand, signal())).toMatchObject({
      kind: 'not-started',
      failure: { kind: 'denied', action: 'record-refused' },
    })
    expect(await sender.send(f.demand, signal())).toMatchObject({
      kind: 'unknown',
      diagnostic: 'original-send-already-attempted',
    })
    expect(f.counts()).toMatchObject({ acquired: 1, starts: 0 })
  })
it('retries an unconfirmed credential terminal with the same operation', async () => {
  const f = await sendFixture({
    tenant: true,
    credentials: credentialPort(fail({ kind: 'missing' })),
  })
  const inputs: Parameters<typeof f.dependencies.commands.preserve>[0][] = []
  const sender = f.makeSender({
    commands: {
      ...f.dependencies.commands,
      async preserve(input) {
        inputs.push(input)
        const applied = await f.dependencies.commands.preserve(input)
        return inputs.length === 1 && 'ok' in applied
          ? { failure: { kind: 'commit-unknown', operation: input.operation } }
          : applied
      },
    },
  })
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'credential-terminal-unconfirmed',
  })
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { dependency: 'model-credential', diagnostic: 'credential-missing' },
  })
  expect(inputs).toHaveLength(2)
  expect(inputs[1]).toEqual(inputs[0])
  expect(unbox(await f.dependencies.commands.dispatches(f.admit))[0]).toMatchObject({
    send: 'not-sent',
    terminal: { kind: 'failed', fault: { cause: 'credential' } },
  })
  expect(f.counts().starts).toBe(0)
})
it('requires a registered send source', async () => {
  const missing = await sendFixture({ registered: false })
  expect(await missing.makeSender().send(missing.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { dependency: 'model-send-source' },
  })
  expect(missing.counts().starts).toBe(0)
})
it('normalizes credential exceptions without storing their secret text', async () => {
  const f = await sendFixture({
    credentials: {
      layerOf: () => fail({ kind: 'unavailable' }),
      resolve: () => {
        throw new Error(synthetic)
      },
    },
  })
  expect(await f.makeSender().send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { diagnostic: 'credential-unavailable' },
  })
  expect(JSON.stringify(await f.dependencies.commands.loadRecovery(f.admit))).not.toContain(
    synthetic,
  )
  expect(f.counts().starts).toBe(0)
})
for (const method of ['recordMaterialization', 'recordSend'] as const)
  for (const effect of ['applied', 'not-applied'] as const) {
    it(`recovers ${method} ${effect} with exactly the original write and original facts`, async () => {
      const f = await sendFixture()
      const fault = faultCommands(f, method, effect)
      const sender = f.makeSender({ commands: fault.commands })
      expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
      expect(f.counts()).toMatchObject({
        starts: method === 'recordSend' ? 1 : 0,
        pulls: 0,
        returns: 0,
      })
      expect(f.events).toEqual([])
      expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
      expect(fault.inputs).toHaveLength(1)
      fault.reveal()
      const sent = await sender.send(f.demand, signal())
      expect(sent.kind).toBe('started')
      expect(fault.inputs).toHaveLength(2)
      expect(fault.inputs[1]).toEqual(fault.inputs[0])
      expect(fault.references[1]).toBe(fault.references[0])
      expect(f.counts()).toMatchObject({ starts: 1, acquired: 1, pulls: 0, returns: 0 })
      if (sent.kind !== 'started') throw new Error('send fixture')
      const iterator = sent.facts[Symbol.asyncIterator]()
      expect(() => sent.facts[Symbol.asyncIterator]()).toThrow('facts-already-consumed')
      expect((await iterator.next()).done).toBe(false)
      await iterator.return?.()
      await iterator.return?.()
      expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
      expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
      expect(f.counts().starts).toBe(1)
    })
  }
it('keeps original expected on a conflicting unresolved write rather than rebasing it', async () => {
  const f = await sendFixture()
  const fault = faultCommands(f, 'recordMaterialization', 'not-applied')
  const sender = f.makeSender({ commands: fault.commands })
  await sender.send(f.demand, signal())
  fault.reveal()
  await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel') })
  const denied = await sender.send(f.demand, signal())
  expect(denied.kind).toBe('not-started')
  expect(fault.inputs).toHaveLength(2)
  expect(fault.inputs[1]).toEqual(fault.inputs[0])
  expect(f.counts().starts).toBe(0)
})
it('two independent senders sharing a backend cannot start a dispatch twice while recordSend is unknown', async () => {
  const f = await sendFixture()
  const fault = faultCommands(f, 'recordSend', 'applied')
  const first = f.makeSender({ commands: fault.commands })
  const second = f.makeSender()
  const [a, b] = await Promise.all([
    first.send(f.demand, signal()),
    second.send(f.demand, signal()),
  ])
  expect([a.kind, b.kind]).not.toContain('started')
  expect(f.counts().starts).toBe(1)
  expect(f.events.filter(e => e === 'resource')).toHaveLength(1)
  fault.reveal()
  const original = await first.send(f.demand, signal())
  expect(original.kind).toBe('started')
  if (original.kind !== 'started') throw new Error('send fixture')
  await collect(original.facts)
  expect(f.counts().starts).toBe(1)
})
it('a backend dispatch claim survives a thrown start and blocks another coordinator', async () => {
  const f = await sendFixture()
  f.throwStart()
  const fault = faultCommands(f, 'recordSend', 'not-applied')
  const sender = f.makeSender({ commands: fault.commands })
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'send-record-unconfirmed',
  })
  const receipt = unbox(await f.dependencies.commands.dispatches(f.admit))[0]?.materialization
    ?.receipt
  const record = unbox(await f.dependencies.commands.loadRecovery(f.admit))
  expect(receipt).toBeDefined()
  const write = fault.inputs[0]
  expect(write).toBeDefined()
  expect(record.unresolved).toHaveLength(1)
  expect((await f.makeSender().send(f.demand, signal())).kind).toBe('unknown')
  expect(f.counts().starts).toBe(1)
  fault.reveal()
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'transport-start-unknown',
  })
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
})
it('final revocation, control, stale generation and source denial each prevent start', async () => {
  for (const action of ['revoke', 'cancel', 'generation', 'source'] as const) {
    const f = await sendFixture()
    const materialize = f.dependencies.commands.recordMaterialization
    const commands: ModelCommands<typeof f.principal> = {
      ...f.dependencies.commands,
      async recordMaterialization(input) {
        const result = await materialize(input)
        if (action === 'revoke') f.denied.add('send')
        if (action === 'source') f.setSourceAuthorized(false)
        if (action === 'cancel')
          unbox(await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel') }))
        if (action === 'generation')
          unbox(
            await f.dependencies.commands.claim({
              ...f.admit,
              operation: op('successor'),
              instance: instance('successor'),
              continuity: proof(f.admit.call),
            }),
          )
        return result
      },
    }
    expect((await f.makeSender({ commands }).send(f.demand, signal())).kind).toBe('not-started')
    expect(f.counts().starts).toBe(0)
  }
})
for (const mismatch of ['receipt', 'window', 'supplier', 'model'] as const)
  it(`the final send fence rejects a mismatched ${mismatch} and preserves committed bindings`, async () => {
    const f = await sendFixture({
      configureSource(source) {
        if (mismatch === 'supplier')
          Reflect.set(source, 'supplier', { ...source.supplier, revision: 'other' })
        if (mismatch === 'model') Reflect.set(source, 'model', 'other-model')
      },
    })
    const commands = f.dependencies.commands
    const coordinator = f.controls.send.coordinator
    let committed:
      | {
          input: Parameters<typeof commands.recordMaterialization>[0]
          receipt: Awaited<ReturnType<typeof commands.recordMaterialization>>
          dispatches: Awaited<ReturnType<typeof commands.dispatches>>
        }
      | undefined
    let fences = 0
    let resolutions = 0
    const sender = f.makeSender({
      commands: {
        ...commands,
        async recordMaterialization(input) {
          const result = await commands.recordMaterialization(input)
          committed = { input, receipt: result, dispatches: await commands.dispatches(f.admit) }
          return result
        },
      },
      coordinator: {
        ...coordinator,
        withinCurrent(input, receipt, window, start) {
          fences += 1
          return coordinator.withinCurrent(
            input,
            mismatch === 'receipt' ? { ...receipt, payloadDigest: 'b'.repeat(64) } : receipt,
            mismatch === 'window' ? `${window}-other` : window,
            start,
          )
        },
      },
      credentials: {
        layerOf: () => fail({ kind: 'unavailable' }),
        resolve() {
          resolutions += 1
          return succeed(secrets)
        },
      },
    })
    expect(await sender.send(f.demand, signal())).toMatchObject({
      kind: 'not-started',
      failure:
        mismatch === 'receipt' || mismatch === 'window'
          ? { kind: 'invalid', field: 'dispatch', reason: 'send-not-prepared' }
          : {
              kind: 'unavailable',
              dependency: 'model-send-source',
              diagnostic: 'source-not-registered',
            },
    })
    expect(fences).toBe(1)
    expect(resolutions).toBe(0)
    expect(f.counts()).toMatchObject({ starts: 0, acquired: 1, pulls: 0, returns: 0 })
    if (!committed) throw new Error('committed window fixture')
    const before = unbox(committed.dispatches)
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ dispatch: f.demand.dispatch, send: 'prepared' })
    expect(before[0]?.materialization).not.toBeNull()
    expect(unbox(await commands.dispatches(f.admit))).toEqual(
      before.map(dispatch => ({ ...dispatch, send: 'not-sent' })),
    )
    expect(await commands.recordMaterialization(committed.input)).toEqual(committed.receipt)
    expect(
      await commands.query({ ...f.admit, operation: committed.input.operation }),
    ).toMatchObject({
      ok: { kind: 'committed' },
    })
    expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
  })

it('start wins before a later control and preserves its interruption for the sole consumer', async () => {
  const f = await sendFixture()
  const abort = new AbortController()
  const record = f.dependencies.commands.recordSend
  const sender = f.makeSender({
    commands: {
      ...f.dependencies.commands,
      async recordSend(input) {
        const result = await record(input)
        unbox(await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel') }))
        abort.abort()
        return result
      },
    },
  })
  const result = await sender.send(f.demand, abort.signal)
  if (result.kind !== 'started') throw new Error('send fixture')
  expect(f.counts()).toMatchObject({
    starts: 1,
    pulls: 0,
    returns: 0,
    receivedSignal: abort.signal,
  })
  expect(f.events).toEqual([])
  expect(await collect(result.facts)).toEqual([
    { kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } },
  ])
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
})
for (const action of ['done', 'return', 'throw', 'error'] as const)
  it(`releases resources once in reverse order after ${action}`, async () => {
    const f = await sendFixture()
    if (action === 'error') f.throwStream()
    const sent = await f.makeSender().send(f.demand, signal())
    if (sent.kind !== 'started') throw new Error('send fixture')
    const iterator = sent.facts[Symbol.asyncIterator]()
    if (action === 'done') {
      while (!(await iterator.next()).done) {}
    }
    if (action === 'return') await iterator.return?.()
    if (action === 'throw')
      await expect(iterator.throw?.(new Error(synthetic))).rejects.toThrow('consumer-closed')
    if (action === 'error') await expect(iterator.next()).rejects.toThrow('fact-stream-failed')
    await iterator.return?.()
    expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
  })
for (const action of ['done', 'return', 'throw'] as const)
  for (const optional of ['no-return', 'no-throw', 'neither'] as const)
    it(`closes a legal iterator with ${optional} after ${action} without reading again`, async () => {
      const f = await sendFixture()
      const sender = f.makeSender({
        resources: {
          async acquire(input) {
            const resource = unbox(await f.resources.acquire(input))
            return {
              ok: {
                ...resource,
                startWithCredential(...args) {
                  const facts = resource.startWithCredential(...args)
                  return {
                    [Symbol.asyncIterator](): AsyncIterator<TransportFact> {
                      const source = facts[Symbol.asyncIterator]()
                      return {
                        next: () => source.next(),
                        ...(optional === 'no-throw'
                          ? {
                              return: () =>
                                source.return
                                  ? source.return()
                                  : Promise.resolve({ done: true as const, value: undefined }),
                            }
                          : {}),
                        ...(optional === 'no-return'
                          ? { throw: (error: unknown) => Promise.reject(error) }
                          : {}),
                      }
                    },
                  }
                },
              },
            }
          },
        },
      })
      const sent = await sender.send(f.demand, signal())
      if (sent.kind !== 'started') throw new Error('send fixture')
      const iterator = sent.facts[Symbol.asyncIterator]()
      expect(() => sent.facts[Symbol.asyncIterator]()).toThrow('facts-already-consumed')
      expect((await iterator.next()).done).toBe(false)
      if (action === 'done') while (!(await iterator.next()).done) {}
      if (action === 'return') await iterator.return?.()
      if (action === 'throw')
        await expect(iterator.throw?.(new Error(synthetic))).rejects.toThrow('consumer-closed')
      const pulls = f.counts().pulls
      expect(await iterator.next()).toEqual({ done: true, value: undefined })
      expect(await iterator.next()).toEqual({ done: true, value: undefined })
      await iterator.return?.()
      expect(f.counts()).toMatchObject({
        starts: 1,
        acquired: 1,
        pulls,
        returns: optional === 'no-throw' && action !== 'done' ? 1 : 0,
      })
      expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
    })

it('keeps release failure observable and attempts later releases despite earlier failure', async () => {
  const f = await sendFixture()
  f.releaseFailures.add('materialized')
  f.releaseFailures.add('resource')
  const sent = await f.makeSender().send(f.demand, signal())
  if (sent.kind !== 'started') throw new Error('send fixture')
  const iterator = sent.facts[Symbol.asyncIterator]()
  await expect(iterator.return?.()).rejects.toThrow('resource-release-failed')
  await expect(iterator.return?.()).rejects.toThrow('resource-release-failed')
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
  expect(f.counts().starts).toBe(1)
})
it('a repeated coordinator closure still starts only once and hands out the first stream', async () => {
  const f = await sendFixture()
  const original = f.controls.send.coordinator
  const sender = f.makeSender({
    coordinator: {
      ...original,
      withinCurrent(input, receipt, window, start) {
        return original.withinCurrent(input, receipt, window, selection => {
          start(selection)
          return start(selection)
        })
      },
    },
  })
  const sent = await sender.send(f.demand, signal())
  expect(f.counts().starts).toBe(1)
  if (sent.kind !== 'started') throw new Error('send fixture')
  await collect(sent.facts)
})
for (const aftermath of ['throws', 'returns-refusal'] as const)
  it(`returns the original started stream when the coordinator ${aftermath} after successful start`, async () => {
    const f = await sendFixture()
    const coordinator = f.controls.send.coordinator
    let fences = 0
    let started: SendStart | undefined
    const sender = f.makeSender({
      coordinator: {
        ...coordinator,
        withinCurrent(input, receipt, window, start) {
          fences += 1
          coordinator.withinCurrent(input, receipt, window, selection => {
            started = start(selection)
            return started
          })
          if (started?.kind !== 'started') throw new Error('successful start fixture')
          if (aftermath === 'throws') throw new Error(synthetic)
          return { kind: 'refused', failure: { kind: 'denied', action: 'later-result' } }
        },
      },
    })
    const sent = await sender.send(f.demand, signal())
    expect(sent.kind).toBe('started')
    expect(started?.kind).toBe('started')
    expect(unbox(await f.dependencies.commands.dispatches(f.admit))[0]?.send).toBe('started')
    expect(f.counts()).toMatchObject({ starts: 1, acquired: 1, pulls: 0, returns: 0 })
    expect(f.events).toEqual([])
    if (sent.kind !== 'started') throw new Error('send fixture')
    const facts = await collect(sent.facts)
    expect(facts).toEqual([
      { kind: 'block-open', index: 'one', mode: 'append', content: 'text' },
      { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
    ])
    expect(facts).toHaveLength(f.delivered.length)
    facts.forEach((fact, index) => expect(fact).toBe(f.delivered[index]))
    expect(() => sent.facts[Symbol.asyncIterator]()).toThrow('facts-already-consumed')
    expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    expect(fences).toBe(1)
    expect(f.counts()).toMatchObject({ starts: 1, acquired: 1 })
  })

for (const defect of ['official', 'adoption', 'provider'] as const)
  it(`the source ${defect} cannot be guessed from a request tag`, async () => {
    let resolves = 0
    const f = await sendFixture({
      credentials: {
        layerOf: () => fail({ kind: 'unavailable' }),
        resolve: () => {
          resolves += 1
          return succeed(secrets)
        },
      },
      configureSource(source) {
        if (defect === 'official') Reflect.set(source, 'official', false)
        if (defect === 'adoption') Reflect.set(source.profile, 'revision', 'other')
        if (defect === 'provider') Reflect.set(source, 'provider', 'other.invalid')
      },
    })
    expect((await f.makeSender().send(f.demand, signal())).kind).toBe('not-started')
    expect(resolves).toBe(0)
    expect(f.counts().starts).toBe(0)
  })
it('the backend claim itself prevents a second start while no send record has committed', async () => {
  const f = await sendFixture()
  let window = ''
  const fault = faultCommands(f, 'recordSend', 'not-applied')
  const original = fault.commands.recordMaterialization
  fault.commands.recordMaterialization = input => {
    window = input.window
    return original(input)
  }
  const sender = f.makeSender({ commands: fault.commands })
  await sender.send(f.demand, signal())
  const dispatch = unbox(await f.dependencies.commands.dispatches(f.admit))[0]
  expect(dispatch?.send).toBe('prepared')
  const receipt = dispatch?.materialization?.receipt
  if (!receipt) throw new Error('receipt fixture')
  let duplicate = 0
  const denied = f.controls.send.coordinator.withinCurrent(f.demand, receipt, window, () => {
    duplicate += 1
    return { kind: 'unknown', diagnostic: 'would-have-sent' }
  })
  expect(denied).toEqual({ kind: 'unknown', diagnostic: 'dispatch-already-claimed' })
  expect(duplicate).toBe(0)
  expect(f.counts().starts).toBe(1)
  fault.reveal()
  const sent = await sender.send(f.demand, signal())
  if (sent.kind !== 'started') throw new Error('send fixture')
  await collect(sent.facts)
})
it('the synchronous fence rejects reentry without allowing a credential or start bypass', async () => {
  const f = await sendFixture()
  let rejected = false
  const sender = f.makeSender({
    credentials: {
      layerOf: () => fail({ kind: 'unavailable' }),
      resolve: () => {
        try {
          f.controls.commands.replaceOwners([])
        } catch {
          rejected = true
        }
        return succeed(secrets)
      },
    },
  })
  const sent = await sender.send(f.demand, signal())
  expect(rejected).toBe(true)
  expect(f.counts().starts).toBe(1)
  if (sent.kind !== 'started') throw new Error('send fixture')
  await collect(sent.facts)
})
it('keeps an unresolved send for the send that comes again, and sends other calls meanwhile', async () => {
  const f = await sendFixture()
  const other = await f.additionalDemand()
  const fault = faultCommands(f, 'recordSend', 'applied')
  const sender = f.makeSender({ commands: fault.commands })
  expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
  const meanwhile = await sender.send(other, signal())
  if (meanwhile.kind !== 'started') throw new Error(`other ${meanwhile.kind}`)
  await collect(meanwhile.facts)
  fault.reveal()
  const sent = await sender.send(f.demand, signal())
  if (sent.kind !== 'started') throw new Error('send fixture')
  await collect(sent.facts)
  expect(fault.inputs.at(-1)).toEqual(fault.inputs[0])
  expect(f.counts()).toMatchObject({ acquired: 2, starts: 2 })
})
it('lets a send whose start is unknown go, and answers it again from the records (#2398)', async () => {
  const f = await sendFixture()
  f.throwStart()
  const sender = f.makeSender()
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'transport-start-unknown',
  })
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'original-send-already-attempted',
  })
  expect(f.counts()).toMatchObject({ acquired: 1, starts: 1 })
})
it('lets a send whose release failed before the start go, so it is acquired again (#2398)', async () => {
  const f = await sendFixture()
  let rejections = 1
  const sender = f.makeSender({
    commands: {
      ...f.dependencies.commands,
      async recordMaterialization(input) {
        if (rejections-- > 0)
          return { failure: { kind: 'invalid', field: 'receipt', reason: 'synthetic' } }
        return f.dependencies.commands.recordMaterialization(input)
      },
    },
  })
  f.releaseFailures.add('resource')
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { kind: 'unavailable', diagnostic: 'resource-release-failed' },
  })
  f.releaseFailures.delete('resource')
  const again = await sender.send(f.demand, signal())
  if (again.kind !== 'started') throw new Error(`again ${again.kind}`)
  await collect(again.facts)
  expect(f.counts()).toMatchObject({ acquired: 2, starts: 1 })
})
/** A sender whose send record is preceded by `before` on its `n`-th write; `answer` stands in for the store. */
function recordRaced(
  f: Awaited<ReturnType<typeof sendFixture>>,
  before: (n: number) => Promise<unknown>,
  answer?: (input: Parameters<ModelCommands<unknown>['recordSend']>[0]) => ModelFailure | null,
) {
  const recordSend = f.dependencies.commands.recordSend
  const seen = { writes: 0 }
  const sender = f.makeSender({
    commands: {
      ...f.dependencies.commands,
      async recordSend(input) {
        seen.writes += 1
        await before(seen.writes)
        const failure = answer?.(input) ?? null
        return failure === null ? recordSend(input) : { failure }
      },
    },
  })
  return { sender, seen }
}
it('writes a send record a cancel outdated after the actual start again, against the call as it is now', async () => {
  const f = await sendFixture()
  const { sender, seen } = recordRaced(f, async n => {
    if (n === 1)
      await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel-after-start') })
  })
  const sent = await sender.send(f.demand, signal())
  if (sent.kind !== 'started') throw new Error(`sent ${sent.kind}`)
  expect((await collect(sent.facts)).at(-1)).toMatchObject({ kind: 'ended' })
  expect(seen.writes).toBe(2)
  expect(f.counts()).toMatchObject({ starts: 1 })
  expect(unbox(await f.dependencies.commands.dispatches(f.admit))[0]?.send).toBe('started')
})
it('gives a send record up as unknown when another write outdates it every time, within a bound', async () => {
  const f = await sendFixture()
  const { sender, seen } = recordRaced(
    f,
    async () => {},
    input => ({ kind: 'conflict', operation: input.operation, revision: input.expected }),
  )
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'send-record-unconfirmed',
  })
  expect(seen.writes).toBeGreaterThan(1)
  expect(seen.writes).toBeLessThanOrEqual(8)
  expect(f.counts()).toMatchObject({ starts: 1, pulls: 0 })
})
it('does not write a send record again once another execution took the call it was outdated on, and lets the request go', async () => {
  const f = await sendFixture()
  // The successor takes the call while the first record is on its way, and the store answers that record outdated.
  const { sender, seen } = recordRaced(
    f,
    async n => {
      if (n === 1)
        unbox(
          await f.dependencies.commands.claim({
            ...f.admit,
            operation: op('successor-after-conflict'),
            instance: instance('successor'),
            continuity: proof(f.admit.call),
          }),
        )
    },
    input =>
      seen.writes === 1
        ? { kind: 'conflict', operation: input.operation, revision: input.expected }
        : null,
  )
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'send-record-unconfirmed',
  })
  expect(seen.writes).toBe(1)
  expect(f.counts()).toMatchObject({ starts: 1, returns: 1 })
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
})
it('does not write a send record again once the same instance took the call anew', async () => {
  const f = await sendFixture()
  const { sender, seen } = recordRaced(
    f,
    async n => {
      if (n === 1)
        unbox(
          await f.dependencies.commands.claim({
            ...f.admit,
            operation: op('same-instance-anew'),
            instance: instance(),
            continuity: proof(f.admit.call),
          }),
        )
    },
    input =>
      seen.writes === 1
        ? { kind: 'conflict', operation: input.operation, revision: input.expected }
        : null,
  )
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'send-record-unconfirmed',
  })
  expect(seen.writes).toBe(1)
})
it('writes a send record a store refused after the start only once, and lets the request go (#2398)', async () => {
  const f = await sendFixture()
  const { sender, seen } = recordRaced(
    f,
    async () => {},
    () => ({ kind: 'denied', action: 'record-refused' }),
  )
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'send-record-unconfirmed',
  })
  expect(f.counts()).toMatchObject({ starts: 1, pulls: 0, returns: 1 })
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'original-send-already-attempted',
  })
  expect(seen.writes).toBe(1)
})
it('gives an outdated send record up as unknown where the call cannot be read again', async () => {
  const f = await sendFixture()
  const { recordSend, loadRecovery } = f.dependencies.commands
  let writes = 0
  const sender = f.makeSender({
    commands: {
      ...f.dependencies.commands,
      loadRecovery: async input =>
        writes > 0
          ? { failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'busy' } }
          : loadRecovery(input),
      async recordSend(input) {
        writes += 1
        return writes === 1
          ? { failure: { kind: 'conflict', operation: input.operation, revision: input.expected } }
          : recordSend(input)
      },
    },
  })
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'send-record-unconfirmed',
  })
  expect(writes).toBe(1)
})
it('hands a refused start whose record another write outdated back without writing it again', async () => {
  const f = await sendFixture({
    tenant: true,
    credentials: credentialPort(fail({ kind: 'missing' })),
  })
  let writes = 0
  const sender = f.makeSender({
    commands: {
      ...f.dependencies.commands,
      async recordSend(input) {
        writes += 1
        return {
          failure: { kind: 'conflict', operation: input.operation, revision: input.expected },
        }
      },
    },
  })
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { kind: 'conflict' },
  })
  expect(writes).toBe(1)
})
it('a mismatched materialization never reaches a commit or start', async () => {
  const f = await sendFixture()
  const original = f.resources.acquire
  const sender = f.makeSender({
    resources: {
      async acquire(input) {
        const resource = unbox(await original(input))
        const prepare = resource.transport.prepare
        return {
          ok: {
            ...resource,
            transport: {
              async prepare(request, supplier, dispatch) {
                const prepared = unbox(await prepare(request, supplier, dispatch))
                return {
                  ok: {
                    ...prepared,
                    async materialize(signal) {
                      const materialized = unbox(await prepared.materialize(signal))
                      return {
                        ok: {
                          ...materialized,
                          receipt: {
                            ...materialized.receipt,
                            supplier: { ...materialized.receipt.supplier, revision: 'other' },
                          },
                        },
                      }
                    },
                  },
                }
              },
            },
          },
        }
      },
    },
  })
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { kind: 'invalid', field: 'receipt' },
  })
  expect(unbox(await f.dependencies.commands.dispatches(f.admit))[0]?.materialization).toBe(null)
  expect(f.counts().starts).toBe(0)
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
})

it('concurrent repeats of one sender remain busy after current access is checked', async () => {
  const f = await sendFixture()
  const sender = f.makeSender()
  const first = sender.send(f.demand, signal())
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'unknown',
    diagnostic: 'original-send-busy',
  })
  f.denied.add('send')
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { kind: 'denied' },
  })
  f.denied.delete('send')
  const sent = await first
  if (sent.kind !== 'started') throw new Error('send fixture')
  await collect(sent.facts)
  expect(f.counts()).toMatchObject({ acquired: 1, starts: 1 })
})
it('recognizes an unknown not-sent record without resolving credentials a second time', async () => {
  const f = await sendFixture()
  let resolutions = 0
  const fault = faultCommands(f, 'recordSend', 'not-applied')
  const sender = f.makeSender({
    commands: fault.commands,
    credentials: {
      layerOf: () => fail({ kind: 'unavailable' }),
      resolve: () => {
        resolutions += 1
        return resolutions === 1 ? fail({ kind: 'missing' }) : succeed(secrets)
      },
    },
  })
  expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
  fault.reveal()
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { dependency: 'model-credential', diagnostic: 'credential-missing' },
  })
  expect(resolutions).toBe(1)
  expect(f.counts().starts).toBe(0)
  expect(unbox(await f.dependencies.commands.dispatches(f.admit))[0]?.send).toBe('not-sent')
  expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
})

for (const change of ['cancel', 'generation'] as const)
  it(`preserves an unresolved started send after ${change} instead of reporting not-started`, async () => {
    const f = await sendFixture()
    const fault = faultCommands(f, 'recordSend', 'applied')
    const sender = f.makeSender({ commands: fault.commands })
    expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
    if (change === 'cancel')
      unbox(await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel-pending') }))
    else
      unbox(
        await f.dependencies.commands.claim({
          ...f.admit,
          operation: op('successor-pending'),
          instance: instance('successor'),
          continuity: proof(f.admit.call),
        }),
      )
    expect(await sender.send(f.demand, signal())).toMatchObject({
      kind: 'unknown',
      diagnostic: 'send-record-unconfirmed',
    })
    expect(f.counts()).toMatchObject({ starts: 1, pulls: 0, returns: 0, acquired: 1 })
    expect(f.events).toEqual([])
    expect(fault.inputs).toHaveLength(1)
  })
it('authoritative started records remain unknown on a repeated send after cancellation and local release', async () => {
  const f = await sendFixture()
  const sender = f.makeSender()
  const sent = await sender.send(f.demand, signal())
  if (sent.kind !== 'started') throw new Error('send fixture')
  await collect(sent.facts)
  unbox(
    await f.provider.runtime.calls.cancel({ ...f.admit, operation: op('cancel-after-release') }),
  )
  expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
  expect(f.counts()).toMatchObject({ starts: 1, acquired: 1 })
})
it('access denial cannot disclose an unresolved local send, while a first stale send never acquires resources', async () => {
  const f = await sendFixture()
  const fault = faultCommands(f, 'recordSend', 'applied')
  const sender = f.makeSender({ commands: fault.commands })
  await sender.send(f.demand, signal())
  f.denied.add('send')
  expect(await sender.send(f.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { kind: 'denied' },
  })
  expect(f.counts()).toMatchObject({ starts: 1, acquired: 1 })
  const stale = await sendFixture()
  unbox(
    await stale.dependencies.commands.claim({
      ...stale.admit,
      operation: op('stale-successor'),
      instance: instance('successor'),
      continuity: proof(stale.admit.call),
    }),
  )
  expect(await stale.makeSender().send(stale.demand, signal())).toMatchObject({
    kind: 'not-started',
    failure: { kind: 'stale-instance' },
  })
  expect(stale.counts()).toMatchObject({ starts: 0, acquired: 0 })
})

for (const record of ['confirmed', 'rejected'] as const)
  it(`preserves the ${record} refusal's busy boundary while resource release is pending`, async () => {
    const f = await sendFixture()
    let finishRelease!: () => void
    let reachedRelease!: () => void
    const pendingRelease = new Promise<void>(resolve => {
      finishRelease = resolve
    })
    const releasing = new Promise<void>(resolve => {
      reachedRelease = resolve
    })
    let writes = 0
    const sender = f.makeSender({
      credentials: credentialPort(fail({ kind: 'unavailable' })),
      commands: {
        ...f.dependencies.commands,
        recordSend(input) {
          writes += 1
          return record === 'confirmed'
            ? f.dependencies.commands.recordSend(input)
            : Promise.resolve({ failure: { kind: 'denied', action: 'record-refused' } })
        },
      },
      resources: {
        async acquire(input) {
          const acquired = await f.resources.acquire(input)
          if ('failure' in acquired) return acquired
          return {
            ok: {
              ...acquired.ok,
              async release() {
                reachedRelease()
                await pendingRelease
                await acquired.ok.release()
              },
            },
          }
        },
      },
    })
    const first = sender.send(f.demand, signal())
    try {
      await releasing
      for (let step = 0; step < 50; step++) await Promise.resolve()
      const repeat = sender.send(f.demand, signal())
      for (let step = 0; step < 50; step++) await Promise.resolve()
      expect(writes).toBe(record === 'confirmed' ? 2 : 1)
      if (record === 'rejected')
        expect(await repeat).toMatchObject({ kind: 'unknown', diagnostic: 'original-send-busy' })
      finishRelease()
      expect(await first).toMatchObject({
        kind: 'not-started',
        failure: { dependency: 'model-credential', diagnostic: 'credential-unavailable' },
      })
      await repeat
      if (record === 'rejected') {
        expect(await sender.send(f.demand, signal())).toMatchObject({ kind: 'not-started' })
        expect(writes).toBe(2)
      }
      expect(f.counts()).toMatchObject({ acquired: 1, starts: 0 })
      expect(f.events).toEqual(['materialized', 'prepared', 'resource'])
    } finally {
      finishRelease()
      await first
    }
  })

it('records the send before a microtask queued by its synchronous start can run', async () => {
  const f = await sendFixture()
  const order: string[] = []
  const sender = f.makeSender({
    commands: {
      ...f.dependencies.commands,
      recordSend(input) {
        order.push('record-send')
        return f.dependencies.commands.recordSend(input)
      },
    },
    resources: {
      async acquire(input) {
        const acquired = await f.resources.acquire(input)
        if ('failure' in acquired) return acquired
        return {
          ok: {
            ...acquired.ok,
            startWithCredential(...args) {
              order.push('start')
              queueMicrotask(() => order.push('later-microtask'))
              return acquired.ok.startWithCredential(...args)
            },
          },
        }
      },
    },
  })
  const sent = await sender.send(f.demand, signal())
  if (sent.kind !== 'started') throw new Error('send fixture')
  try {
    expect(order).toEqual(['start', 'record-send', 'later-microtask'])
    expect(f.counts()).toMatchObject({ acquired: 1, starts: 1, pulls: 0 })
  } finally {
    await collect(sent.facts)
  }
})

it('starts the request only after beforeStart resolves, and hands it the tenant of the demand', async () => {
  const f = await sendFixture()
  const asked: unknown[] = []
  let pass: () => void = () => undefined
  const sender = f.makeSender({
    beforeStart: input => {
      asked.push(input.tenant)
      return new Promise<void>(resolve => (pass = resolve))
    },
  })
  const sending = sender.send(f.demand, signal())
  await vi.waitFor(() => expect(asked).toEqual([f.demand.tenant]))
  expect(f.counts().starts).toBe(0)
  pass()
  const result = await sending
  expect(result.kind).toBe('started')
  expect(f.counts().starts).toBe(1)
  if (result.kind === 'started') await collect(result.facts)
})

it('does not ask beforeStart when the materialization was not written', async () => {
  const f = await sendFixture()
  const fault = faultCommands(f, 'recordMaterialization', 'not-applied')
  let asked = 0
  const sender = f.makeSender({
    commands: fault.commands,
    beforeStart: () => {
      asked += 1
      return Promise.resolve()
    },
  })
  expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
  expect(asked).toBe(0)
  expect(f.counts().starts).toBe(0)
})

it('does not start when beforeStart rejects, and asks again when the same send comes again', async () => {
  const f = await sendFixture()
  let refuse = true
  const sender = f.makeSender({
    beforeStart: () => (refuse ? Promise.reject(new Error('not on disk')) : Promise.resolve()),
  })
  expect(await sender.send(f.demand, signal())).toEqual({
    kind: 'unknown',
    dispatch: f.demand.dispatch,
    diagnostic: 'materialization-commit-unknown',
  })
  expect(f.counts().starts).toBe(0)
  refuse = false
  const again = await sender.send(f.demand, signal())
  expect(again.kind).toBe('started')
  expect(f.counts().starts).toBe(1)
  if (again.kind === 'started') await collect(again.facts)
})
