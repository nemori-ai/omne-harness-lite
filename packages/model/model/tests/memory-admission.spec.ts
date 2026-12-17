import { expect, it } from 'vitest'
import { judgeContentBlock } from '@omne-harness/content-block'
import { judgeMessage } from '@omne-harness/message'
import { createMemoryModelCommands } from '@omne-harness/model/testing'
import {
  decodeDispatchId,
  type LlmModelRequest,
  type Parameter,
} from '@omne-harness/model-contract'
import type { CallAccountReport, TransportFact } from '@omne-harness/model-contract/provider'
import { ofKind } from '@omne-harness/model-contract/testing'
import { canonical } from '../src/testing/value.ts'
import { adoption, callId, fixture, instance, op, proof, unbox } from './memory-fixture.ts'

const numeric = ['temperature', 'top-p', 'frequency-penalty', 'presence-penalty'] as const
for (const kind of numeric) {
  it(`rejects nonfinite ${kind} as a typed reply before binding or unknown injection`, async () => {
    for (const value of [NaN, Infinity, -Infinity]) {
      const f = fixture()
      const { commands, control } = createMemoryModelCommands(f.options)
      control.injectUnknown({ ...f.admit, method: 'admit', effect: 'applied' })
      const invalid = { ...f.admit, request: { ...f.admit.request, parameters: [{ kind, value }] } }
      f.denied.add('admit')
      expect(await commands.admit(invalid)).toMatchObject({
        failure: { kind: 'invalid', reason: 'range' },
      })
      f.denied.delete('admit')
      const reply = commands.admit(invalid)
      expect(reply).toBeInstanceOf(Promise)
      expect(await reply).toEqual({
        failure: { kind: 'invalid', field: '/request/parameters/0/value', reason: 'range' },
      })
      expect(unbox(await commands.recall({ ...f.admit, admission: f.admit.operation })).kind).toBe(
        'not-accepted',
      )
      const valid = {
        ...f.admit,
        request: { ...f.admit.request, parameters: [{ kind, value: 1 }] },
      }
      expect(await commands.admit(valid)).toMatchObject({ failure: { kind: 'commit-unknown' } })
      expect(await commands.admit(invalid)).toMatchObject({
        failure: { kind: 'invalid', reason: 'range' },
      })
      expect(await commands.admit(valid)).toMatchObject({ failure: { kind: 'commit-unknown' } })
      control.reveal({ ...f.admit, result: 'committed' })
      expect(unbox(await commands.admit(valid)).recovered).toBe(true)
      expect(await commands.admit(invalid)).toMatchObject({
        failure: { kind: 'invalid', reason: 'range' },
      })
      expect(
        await commands.admit({
          ...valid,
          request: { ...valid.request, parameters: [{ kind, value: 3 }] },
        }),
      ).toMatchObject({ failure: { kind: 'invalid', reason: 'range' } })
      expect(
        await commands.admit({
          ...valid,
          request: { ...valid.request, parameters: [{ kind, value: 0.5 }] },
        }),
      ).toMatchObject({ failure: { kind: 'conflict' } })
    }
  })
}

it('accepts the declared parameter families at their legal boundaries', async () => {
  const rows: readonly (readonly Parameter[])[] = [
    [
      { kind: 'temperature', value: 0 },
      { kind: 'top-p', value: Number.MIN_VALUE },
      { kind: 'frequency-penalty', value: -2 },
      { kind: 'presence-penalty', value: -2 },
    ],
    [
      { kind: 'temperature', value: 2 },
      { kind: 'top-p', value: 1 },
      { kind: 'frequency-penalty', value: 2 },
      { kind: 'presence-penalty', value: 2 },
    ],
    [
      { kind: 'max-output-tokens', value: '1' },
      { kind: 'seed', value: '0' },
      { kind: 'stop', value: ['END', 'STOP'] },
      { kind: 'reasoning-effort', value: 'max' },
      {
        kind: 'extension',
        definition: adoption,
        value: {
          kind: 'object',
          entries: [{ key: 'nested', value: { kind: 'array', items: [{ kind: 'null' }] } }],
        },
      },
    ],
  ]
  for (const parameters of rows) {
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    const input = { ...f.admit, request: { ...f.admit.request, parameters } }
    unbox(await commands.admit(input))
    expect(ofKind(unbox(await commands.loadRequest(input)), 'llm').parameters).toEqual(parameters)
    expect(unbox(await commands.admit(input)).recovered).toBe(true)
  }
})

it('rejects invalid parameter policies and tool relationships without reserving the operation', async () => {
  const parameters: readonly (readonly unknown[])[] = [
    [{ kind: 'temperature', value: -0.1 }],
    [{ kind: 'temperature', value: 2.1 }],
    [{ kind: 'top-p', value: 0 }],
    [{ kind: 'top-p', value: 1.1 }],
    [{ kind: 'frequency-penalty', value: -2.1 }],
    [{ kind: 'frequency-penalty', value: 2.1 }],
    [{ kind: 'presence-penalty', value: -2.1 }],
    [{ kind: 'presence-penalty', value: 2.1 }],
    [{ kind: 'max-output-tokens', value: '0' }],
    [{ kind: 'max-output-tokens', value: '1.5' }],
    [{ kind: 'seed', value: '-1' }],
    [{ kind: 'stop', value: [] }],
    [{ kind: 'stop', value: ['END', 'END'] }],
    [{ kind: 'stop', value: [''] }],
    [
      { kind: 'temperature', value: 1 },
      { kind: 'temperature', value: 1 },
    ],
    [{ kind: 'extension', definition: adoption, value: NaN }],
    [{ kind: 'extension', definition: { ...adoption, digest: 'invalid' }, value: null }],
    [
      { kind: 'extension', definition: adoption, value: null },
      { kind: 'extension', definition: adoption, value: true },
    ],
  ]
  const tool = {
    name: 'lookup',
    description: 'lookup',
    argumentsSchema: { kind: 'object', entries: [] } as const,
  }
  const f = fixture()
  const requests: unknown[] = [
    ...parameters.map(parameters => ({ ...f.admit.request, parameters })),
    { ...f.admit.request, toolChoice: { name: 'missing' }, tools: [tool] },
    { ...f.admit.request, tools: [tool, tool] },
    { ...f.admit.request, tools: [{ ...tool, argumentsSchema: Infinity }] },
    { ...f.admit.request, suppliers: [f.admit.request.suppliers[0], f.admit.request.suppliers[0]] },
    { ...f.admit.request, profile: { ...adoption, digest: 'invalid' } },
  ]
  for (const request of requests) {
    const local = fixture()
    const { commands } = createMemoryModelCommands(local.options)
    const input = { ...local.admit, request }
    expect(await Reflect.apply(commands.admit, commands, [input])).toMatchObject({
      failure: { kind: 'invalid' },
    })
    expect(unbox(await commands.query(input)).kind).toBe('not-committed')
    unbox(
      await commands.admit({
        ...input,
        request: { ...local.admit.request, tools: [tool], toolChoice: { name: tool.name } },
      }),
    )
  }
})

it('keeps an unknown unapplied admission bound while rejecting different illegal inputs', async () => {
  const f = fixture()
  const { commands, control } = createMemoryModelCommands(f.options)
  const original = {
    ...f.admit,
    request: { ...f.admit.request, parameters: [{ kind: 'temperature', value: 1 }] },
  } satisfies Parameters<typeof commands.admit>[0]
  control.injectUnknown({ ...original, method: 'admit', effect: 'not-applied' })
  expect(await commands.admit(original)).toMatchObject({ failure: { kind: 'commit-unknown' } })
  for (const value of [NaN, Infinity, 3, 0.5])
    expect(
      await commands.admit({
        ...original,
        request: { ...original.request, parameters: [{ kind: 'temperature', value }] },
      }),
    ).toMatchObject({ failure: { kind: value === 0.5 ? 'conflict' : 'invalid' } })
  expect(unbox(await commands.query(original)).kind).toBe('unknown')
  expect(await commands.admit(original)).toMatchObject({ failure: { kind: 'commit-unknown' } })
  control.reveal({ ...original, result: 'rolled-back' })
  unbox(await commands.admit(original))
  expect(unbox(await commands.admit(original)).recovered).toBe(true)
})

function adoptedRequest(
  request: LlmModelRequest,
  location: 'applied' | 'requested',
  parameter: Parameter,
): LlmModelRequest {
  return {
    ...request,
    parameterAdoptions: [
      {
        supplier: request.suppliers[0].adoption,
        applied: location === 'applied' ? parameter : { kind: 'temperature', value: 1 },
        origin:
          location === 'requested'
            ? { kind: 'explicit', requested: parameter, source: request.source }
            : { kind: 'default', source: request.source },
      },
    ],
  }
}
for (const location of ['applied', 'requested'] as const) {
  for (const kind of numeric) {
    it(`validates ${location} ${kind} before committing or consuming an unknown plan`, async () => {
      for (const value of [NaN, Infinity, -Infinity, 3]) {
        const f = fixture()
        const { commands, control } = createMemoryModelCommands(f.options)
        control.injectUnknown({ ...f.admit, method: 'admit', effect: 'applied' })
        const input = {
          ...f.admit,
          request: adoptedRequest(f.admit.request, location, { kind, value }),
        }
        const reply = commands.admit(input)
        expect(reply).toBeInstanceOf(Promise)
        expect(await reply).toEqual({
          failure: {
            kind: 'invalid',
            field: `/request/parameterAdoptions/0/${location === 'applied' ? 'applied' : 'origin/requested'}/value`,
            reason: 'range',
          },
        })
        expect(await commands.query(input)).toEqual({ ok: { kind: 'not-committed' } })
        const valid = {
          ...input,
          request: adoptedRequest(f.admit.request, location, { kind, value: 1 }),
        }
        expect(await commands.admit(valid)).toMatchObject({ failure: { kind: 'commit-unknown' } })
      }
    })
    it(`rejects malformed ${location} ${kind} before replay and current qualification`, async () => {
      for (const mode of ['committed', 'applied', 'not-applied'] as const) {
        const f = fixture()
        const { commands, control } = createMemoryModelCommands(f.options)
        const original = {
          ...f.admit,
          request: adoptedRequest(f.admit.request, location, { kind, value: 1 }),
        }
        if (mode !== 'committed')
          control.injectUnknown({ ...original, method: 'admit', effect: mode })
        await commands.admit(original)
        for (const value of [NaN, Infinity, -Infinity, 3]) {
          const changed = {
            ...original,
            request: adoptedRequest(f.admit.request, location, { kind, value }),
          }
          f.denied.add('facts')
          expect(await commands.admit(changed)).toMatchObject({
            failure: { kind: 'invalid', reason: 'range' },
          })
          f.denied.delete('facts')
          expect(await commands.admit(changed)).toMatchObject({
            failure: { kind: 'invalid', reason: 'range' },
          })
        }
        if (mode === 'committed') expect(unbox(await commands.admit(original)).recovered).toBe(true)
        else {
          expect(await commands.admit(original)).toMatchObject({
            failure: { kind: 'commit-unknown' },
          })
          control.reveal({ ...original, result: mode === 'applied' ? 'committed' : 'rolled-back' })
          unbox(await commands.admit(original))
        }
        expect(unbox(await commands.loadRequest(original))).toEqual(original.request)
      }
    })
  }
  it(`accepts legal ${location} parameter boundaries and rejects malformed adoption records`, async () => {
    const parameters: readonly Parameter[] = [
      { kind: 'temperature', value: 0 },
      { kind: 'temperature', value: 2 },
      { kind: 'top-p', value: Number.MIN_VALUE },
      { kind: 'top-p', value: 1 },
      { kind: 'frequency-penalty', value: -2 },
      { kind: 'frequency-penalty', value: 2 },
      { kind: 'presence-penalty', value: -2 },
      { kind: 'presence-penalty', value: 2 },
      { kind: 'max-output-tokens', value: '1' },
      { kind: 'seed', value: '0' },
      { kind: 'stop', value: ['END'] },
      { kind: 'reasoning-effort', value: 'max' },
      { kind: 'extension', definition: adoption, value: { kind: 'null' } },
    ]
    for (const parameter of parameters) {
      const f = fixture()
      const { commands } = createMemoryModelCommands(f.options)
      const input = { ...f.admit, request: adoptedRequest(f.admit.request, location, parameter) }
      unbox(await commands.admit(input))
      expect(unbox(await commands.loadRequest(input))).toEqual(input.request)
    }
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    const entry = adoptedRequest(f.admit.request, location, { kind: 'temperature', value: 1 })
      .parameterAdoptions[0]
    if (!entry) throw new Error('adoption fixture')
    const badEntries: unknown[] = [
      null,
      { ...entry, supplier: { ...adoption, digest: 'invalid' } },
      { ...entry, origin: { kind: 'other', source: adoption } },
      { ...entry, origin: { kind: 'explicit', source: adoption } },
      { ...entry, origin: { ...entry.origin, source: null } },
      { ...entry, applied: { kind: 'stop', value: [] } },
      { ...entry, applied: { kind: 'extension', definition: null, value: { kind: 'null' } } },
    ]
    for (const bad of badEntries) {
      expect(
        await Reflect.apply(commands.admit, commands, [
          { ...f.admit, request: { ...f.admit.request, parameterAdoptions: [bad] } },
        ]),
      ).toMatchObject({ failure: { kind: 'invalid' } })
      expect(await commands.query(f.admit)).toEqual({ ok: { kind: 'not-committed' } })
    }
    unbox(await commands.admit(f.admit))
  })
}

function withHole<T>(value: T, middle: boolean | null): [T, ...T[]] {
  const values: [T, ...T[]] = [value]
  if (middle) {
    values.length = 3
    values[2] = value
  } else if (middle === false) Reflect.deleteProperty(values, '0')
  return values
}
function requestVariants(request: LlmModelRequest, middle: boolean | null) {
  const block = judgeContentBlock({
    kind: 'text',
    id: 'system',
    visibility: { toHuman: true, toModel: true },
    text: 'system',
  })
  const message = judgeMessage({
    id: 'msg_abcdefghjkmnpqrstvwxyz23',
    role: 'user',
    blocks: 'ok' in block ? [block.ok] : [],
  })
  if ('rejected' in block || 'rejected' in message) throw new Error('content fixture')
  const tool = { name: 'lookup', description: 'lookup', argumentsSchema: { kind: 'null' } } as const
  const adoption = {
    supplier: request.suppliers[0].adoption,
    applied: { kind: 'temperature', value: 1 },
    origin: { kind: 'default', source: request.source },
  } as const
  return [
    ['suppliers', { ...request, suppliers: withHole(request.suppliers[0], middle) }],
    [
      'parameters',
      { ...request, parameters: withHole<Parameter>({ kind: 'seed', value: '0' }, middle) },
    ],
    ['system', { ...request, system: withHole(block.ok, middle) }],
    ['messages', { ...request, messages: withHole(message.ok, middle) }],
    ['tools', { ...request, tools: withHole(tool, middle) }],
    ['parameterAdoptions', { ...request, parameterAdoptions: withHole(adoption, middle) }],
    ...(['parameters', 'applied', 'requested'] as const).map(location => {
      const parameter: Parameter = { kind: 'stop', value: withHole('END', middle) }
      const changed =
        location === 'parameters'
          ? { ...request, parameters: [parameter] }
          : adoptedRequest(request, location, parameter)
      return [`stop.${location}`, changed] as const
    }),
  ] satisfies readonly (readonly [string, LlmModelRequest])[]
}
for (const middle of [false, true]) {
  it(`rejects ${middle ? 'middle' : 'single'} holes in every owned request sequence before unknown injection`, async () => {
    for (const [, request] of requestVariants(fixture().admit.request, middle)) {
      for (const effect of ['applied', 'not-applied'] as const) {
        const f = fixture()
        const { commands, control } = createMemoryModelCommands(f.options)
        control.injectUnknown({ ...f.admit, method: 'admit', effect })
        const input = { ...f.admit, request }
        f.denied.add('admit')
        expect(await commands.admit(input)).toMatchObject({
          failure: { kind: 'invalid', reason: 'sparse' },
        })
        f.denied.delete('admit')
        const pending = commands.admit(input)
        expect(pending).toBeInstanceOf(Promise)
        expect(await pending).toMatchObject({ failure: { kind: 'invalid' } })
        expect(unbox(await commands.query(input)).kind).toBe('not-committed')
        expect(unbox(await commands.recall({ ...input, admission: input.operation })).kind).toBe(
          'not-accepted',
        )
        expect(await commands.admit(f.admit)).toMatchObject({ failure: { kind: 'commit-unknown' } })
        control.reveal({ ...f.admit, result: effect === 'applied' ? 'committed' : 'rolled-back' })
        unbox(await commands.admit(f.admit))
        expect(unbox(await commands.admit(f.admit)).recovered).toBe(true)
        expect(unbox(await commands.loadRequest(f.admit))).toEqual(f.admit.request)
      }
    }
  })
  for (const mode of ['committed', 'applied', 'not-applied'] as const) {
    it(`keeps ${middle ? 'middle' : 'single'} sparse changes distinct from ${mode} operation input`, async () => {
      for (const [, request] of requestVariants(fixture().admit.request, middle)) {
        const f = fixture()
        const { commands, control } = createMemoryModelCommands(f.options)
        if (mode !== 'committed')
          control.injectUnknown({ ...f.admit, method: 'admit', effect: mode })
        await commands.admit(f.admit)
        const changed = { ...f.admit, request }
        f.denied.add('facts')
        expect(await commands.admit(changed)).toMatchObject({
          failure: { kind: 'invalid', reason: 'sparse' },
        })
        f.denied.delete('facts')
        expect(await commands.admit(changed)).toMatchObject({
          failure: { kind: 'invalid', reason: 'sparse' },
        })
        if (mode === 'committed') expect(unbox(await commands.admit(f.admit)).recovered).toBe(true)
        else {
          expect(await commands.admit(f.admit)).toMatchObject({
            failure: { kind: 'commit-unknown' },
          })
          control.reveal({ ...f.admit, result: mode === 'applied' ? 'committed' : 'rolled-back' })
          unbox(await commands.admit(f.admit))
        }
        expect(unbox(await commands.loadRequest(f.admit))).toEqual(f.admit.request)
      }
    })
  }
}
it('keeps dense request values and their order isolated from caller changes', async () => {
  const f = fixture()
  const { commands } = createMemoryModelCommands(f.options)
  const stop = ['END', 'STOP']
  const input = {
    ...f.admit,
    request: { ...f.admit.request, parameters: [{ kind: 'stop', value: stop }] },
  } satisfies Parameters<typeof commands.admit>[0]
  unbox(await commands.admit(input))
  stop.reverse()
  expect(await commands.admit(input)).toMatchObject({ failure: { kind: 'conflict' } })
  const saved = ofKind(unbox(await commands.loadRequest(input)), 'llm')
  expect(saved.parameters).toEqual([{ kind: 'stop', value: ['END', 'STOP'] }])
  expect(unbox(await commands.admit({ ...input, request: saved })).recovered).toBe(true)
})

it('accepts dense sequences and preserves legal empty sequences', async () => {
  for (const [, request] of requestVariants(fixture().admit.request, null)) {
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    const input = { ...f.admit, request }
    unbox(await commands.admit(input))
    expect(unbox(await commands.loadRequest(input))).toEqual(request)
    expect(unbox(await commands.admit(input)).recovered).toBe(true)
  }
})

it('canonical input encoding refuses holes without changing dense array bytes', () => {
  const single: number[] = []
  single.length = 1
  const middle = [1, 2, 3]
  Reflect.deleteProperty(middle, '1')
  for (const value of [single, middle, { nested: [single] }])
    expect(() => canonical(value)).toThrow(TypeError)
  expect(canonical([])).toBe('[]')
  expect(canonical([null])).toBe('[null]')
  expect(canonical([{ z: '界\ud800', a: [true, 'x'] }])).toBe('[{"a":[true,"x"],"z":"界\\ud800"}]')
})

const LOST = {
  kind: 'failed',
  fault: { cause: 'stream-lost', diagnostic: 'socket closed', upstreamStatus: null },
} as const
const COST: CallAccountReport = {
  usage: [],
  cost: [{ state: 'known', lexeme: '0.0000916', unit: 'openrouter-credit', source: 'billable' }],
  trimmed: { state: 'unknown', unit: 'token' },
  place: 'openrouter/OpenAI',
  duration: { state: 'unknown' },
  revision: '1',
}

/** A tenant whose share is one, holding one call whose result its consumer acknowledged. */
async function acknowledgedInShareOfOne(warmth?: Readonly<{ until: string }>) {
  const f = fixture()
  Object.assign(f.options.limits, { unacknowledgedResults: 1 })
  const { commands } = createMemoryModelCommands(f.options)
  unbox(await commands.admit({ ...f.admit, ...(warmth && { warmth }) }))
  const execution = unbox(
    await commands.claim({
      ...f.admit,
      operation: op('claim'),
      instance: instance(),
      continuity: proof(f.admit.call),
    }),
  )
  let serial = 0
  const write = async () => ({
    ...execution,
    operation: op(`write-${++serial}`),
    expected: unbox(await commands.loadRecovery(f.admit)).state.revision,
  })
  const dispatch = unbox(decodeDispatchId('mdisp_one'))
  const supplier = f.admit.request.suppliers[0]
  unbox(
    await commands.prepareDispatch({
      ...(await write()),
      dispatch,
      supplier,
      policyDecision: null,
    }),
  )
  unbox(
    await commands.recordMaterialization({
      ...(await write()),
      dispatch,
      receipt: {
        supplier: supplier.adoption,
        representation: f.admit.request.representation,
        payloadDigest: 'a'.repeat(64),
      },
      window: 'w-1',
    }),
  )
  unbox(await commands.recordSend({ ...(await write()), dispatch, state: 'started' }))
  const facts: TransportFact[] = [
    { kind: 'response', request: 'gen-17950-abc' },
    { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
    { kind: 'block-delta', index: '0', delta: 'half' },
    { kind: 'ended', termination: LOST },
  ]
  unbox(await commands.preserve({ ...(await write()), dispatch, window: 'w-1', facts }))
  const settlement = unbox(await commands.settle({ ...(await write()), termination: LOST }))
  unbox(
    await commands.handoff({
      ...f.admit,
      operation: op('ack'),
      result: settlement.version,
      evidence: {
        kind: 'processed',
        completion: proof(`${f.admit.call}/${settlement.version}`, 'consumer'),
      },
    }),
  )
  const second = { ...f.admit, call: callId('second'), operation: op('admit-second') }
  const cleanup = async (name: string) =>
    unbox(await commands.advanceCleanup({ ...execution, operation: op(name) }))
  return { f, commands, dispatch, second, cleanup }
}

it('admits the next call while the acknowledged one before it is kept warm', async () => {
  const s = await acknowledgedInShareOfOne({ until: '2026-10-19T02:00:00.000Z' })
  expect(await s.cleanup('cleanup-warm')).toMatchObject({
    kind: 'acknowledged',
    cleanup: 'blocked',
    diagnostic: 'warmth-wanted',
  })
  expect(unbox(await s.commands.admit(s.second)).call).toBe(callId('second'))
})

it('admits the next call while a late account of the acknowledged one before it is undelivered', async () => {
  const s = await acknowledgedInShareOfOne()
  unbox(
    await s.commands.recordLateFact({
      ...s.f.admit,
      dispatch: s.dispatch,
      operation: op('late'),
      source: proof(`${s.f.admit.call}/${s.dispatch}`, 'supplier'),
      fact: { kind: 'account', event: 'cost-lookup', value: COST },
    }),
  )
  expect(await s.cleanup('cleanup-late')).toMatchObject({
    kind: 'acknowledged',
    cleanup: 'blocked',
    diagnostic: 'unresolved-write-or-receive',
  })
  expect(unbox(await s.commands.admit(s.second)).call).toBe(callId('second'))
})
