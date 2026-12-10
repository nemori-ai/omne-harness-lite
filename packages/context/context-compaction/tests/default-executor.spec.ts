import { describe, expect, it } from 'vitest'
import { compactionGeneration, type CompactionRequest } from '@omne-harness/agent-contract'
import { judgeMessage, judgePart, parseRecordEntryRef } from '@omne-harness/message'
import {
  chainOf,
  decodeModelCallId,
  decodeOutputCursor,
  decodeResultVersion,
  decodeRevision,
  encodeModelInvocationRef,
  resolveModelInvocationRef,
  type AssembledContent,
  type AssembledModelInput,
  type CallState,
  type ModelPreparationResources,
  type ModelRuntime,
  type Settlement,
} from '@omne-harness/model-contract'
import { decodeReadId, type ModelRequestPreparation } from '@omne-harness/model-contract/provider'
import { fail, succeed } from '@omne-harness/operation-result'
import { createDefaultCompactionExecutor } from '../src/default-executor.ts'
import {
  DEFAULT_COMPACTION_CONFIGURATION,
  type DefaultCompactionConfiguration,
} from '../src/default-configuration.ts'
import { readDefaultState } from '../src/default-state.ts'
import {
  createContextCompaction,
  type CompactionRecord,
  type CompactionStore,
} from '../src/provider.ts'
import { compactionRequestDigest } from '../src/evidence.ts'
import { access, adoption, ok, operation, request } from './request-fixture.ts'

function fixture(
  options: {
    request?: CompactionRequest
    resultAmount?: (input: AssembledContent) => string
    configuration?: DefaultCompactionConfiguration
    tooLarge?: boolean
    summaryInputTooLarge?: boolean
    loseAdmission?: boolean
    loseAck?: boolean
    invalidPreparation?: boolean
    meter?: 'deferred-media' | Readonly<{ fail: 'invalid' | 'unsupported' | 'unavailable' }>
    admit?: 'denied' | 'invalid'
    originalTooLarge?: boolean
    firstCallsTool?: boolean
    originalUnmeasured?: boolean
    originalUnprepared?: boolean | 'unavailable'
    originalAmount?: string
  } = {},
) {
  const input = options.request ?? request()
  let record: CompactionRecord | null = null
  const store: CompactionStore = {
    read: async () => succeed(record),
    async change(_ref, decide) {
      const result = decide(record)
      if ('failure' in result) return result
      record = result.ok.record
      return succeed(result.ok.value)
    },
    pending: async () => succeed({ refs: [input.ref], next: null }),
  }
  const calls = new Map<string, CallState>()
  let admissions = 0
  let acks = 0
  let cancellations = 0
  let preparations = 0
  const admitted: unknown[] = []
  let loseAdmission = options.loseAdmission ?? false
  let loseAck = options.loseAck ?? false
  let measurements = 0
  const plans: { sent: boolean; left: boolean; unfinished: boolean }[] = []
  const supplier = input.input.target.profile.profile.definition.suppliers[0]
  const basis = {
    supplier,
    meter: adoption,
    tokenization: { kind: 'not-used' as const, method: adoption },
    prompt: { kind: 'provider-private' as const, estimation: adoption },
    projection: adoption,
    mediaTransform: adoption,
    replay: adoption,
    evidence: adoption,
  }
  const resources: ModelPreparationResources<string> = {
    continued: async () => ({ ok: null }),
    acquire: async () =>
      succeed({
        release: async () => ({}),
        bindings: [
          {
            supplier: { ...supplier, credential: { layer: 'official' } },
            rules: {
              plan: given => {
                const { messages } = given.assembled
                plans.push({
                  sent: messages.some(message =>
                    message.blocks.some(block => block.id === 'compaction-summary-instruction'),
                  ),
                  left: messages.some(message => message.role === 'compaction'),
                  unfinished: given.unfinished === true,
                })
                return succeed({
                  parameters: [],
                  representation: {
                    kind: 'materialized',
                    requestBytes: '100',
                    adoption,
                    tokenInput: { kind: 'null' },
                    media: [],
                  },
                })
              },
            },
            meter: {
              basis,
              async measure(given) {
                measurements++
                const meter = options.meter
                if (typeof meter === 'object')
                  return meter.fail === 'unavailable'
                    ? fail({ kind: 'unavailable', dependency: 'meter', diagnostic: 'meter away' })
                    : meter.fail === 'invalid'
                      ? fail({ kind: 'invalid', field: 'tokenInput', reason: 'schema' })
                      : fail({ kind: 'unsupported', field: 'representation', adapter: adoption })
                const compacted = given.assembled.messages.some(
                  message => message.role === 'compaction',
                )
                const summary = given.assembled.messages.some(message =>
                  message.blocks.some(block => block.id === 'compaction-summary-instruction'),
                )
                const original = summary && given.assembled.tools.length > 0
                if (original && options.originalUnmeasured)
                  return fail({
                    kind: 'unavailable',
                    dependency: 'meter',
                    diagnostic: 'meter away',
                  })
                return succeed({
                  ...(meter === 'deferred-media'
                    ? {
                        kind: 'deferred-media' as const,
                        references: [
                          {
                            storage: 'media',
                            key: 'screenshot',
                            mediaType: 'image/png',
                            bytes: '2048',
                            digest: 'f'.repeat(64),
                          },
                        ] as const,
                      }
                    : { kind: 'complete' as const }),
                  inputDigest: 'fixture',
                  counting: [basis],
                  checks: [
                    {
                      supplier: supplier.adoption,
                      metric: 'input-tokens',
                      subject: 'request',
                      measurement: {
                        kind: 'exact',
                        amount:
                          (summary && options.summaryInputTooLarge) ||
                          (original && options.originalTooLarge)
                            ? '1001'
                            : original && options.originalAmount !== undefined
                              ? options.originalAmount
                              : compacted
                                ? (options.resultAmount?.(given.assembled) ??
                                  (options.tooLarge ? '900' : '50'))
                                : '200',
                        method: adoption,
                      },
                      limit: '990',
                      constraint: { profile: adoption, upstream: { kind: 'unknown' } },
                    },
                  ],
                })
              },
            },
          },
        ],
      }),
  }
  const contentOf = (assembled: AssembledModelInput) => {
    const { followUp: _followUp, change: _change, continues: _continues, ...content } = assembled
    return content
  }
  const prepared: Parameters<ModelRequestPreparation<string>['prepare']>[0][] = []
  const preparation: ModelRequestPreparation<string> = {
    prepare: async given => {
      preparations++
      prepared.push(given)
      if (options.originalUnprepared === 'unavailable' && given.assembled.tools.length > 0)
        return fail({ kind: 'unavailable', dependency: 'catalog', diagnostic: 'catalog away' })
      return options.invalidPreparation ||
        (options.originalUnprepared === true && given.assembled.tools.length > 0)
        ? fail({ kind: 'invalid', field: '/source/digest', reason: 'adoption' })
        : succeed({
            ...contentOf(given.assembled),
            chain: chainOf(given.assembled),
            kind: 'llm',
            profile: given.profile.adoption,
            suppliers: [{ ...supplier, credential: { layer: 'official' } }],
            fallback: false,
            retryPolicy: adoption,
            parameterAdoptions: [],
            declarations: [
              { produces: 'test/test', accepts: ['test/test'], foreignThinking: 'omit' },
            ],
          })
    },
  }
  const settlement: Settlement = {
    version: ok(decodeResultVersion('mrver_summary')),
    termination: { kind: 'completed', reason: 'stop' },
    cursor: ok(decodeOutputCursor('1')),
    source: { owner: 'model', record: 'summary', revision: '1', digest: 'summary' },
  }
  const part = judgePart({
    kind: 'text',
    id: 'summary',
    text: 'Keep the unfinished work.',
    visibility: { toHuman: true, toModel: true },
  })
  if ('rejected' in part || part.ok.kind !== 'text') throw new Error('summary fixture')
  const block = part.ok
  const model: ModelRuntime<string> = {
    calls: {
      async admit(given) {
        admissions++
        if (options.admit === 'denied') return fail({ kind: 'denied', action: 'admit' })
        if (options.admit === 'invalid')
          return fail({ kind: 'invalid', field: '/request/toolChoice', reason: 'unsupported' })
        admitted.push(given.request)
        // Either shape of the summary request says that no request will begin with it.
        expect(given.request).toMatchObject({ kind: 'llm', chain: { followUp: 'none' } })
        const tool = options.firstCallsTool === true && admissions === 1
        calls.set(given.call, {
          call: given.call,
          revision: ok(decodeRevision('1')),
          consumer: given.consumer,
          control: { kind: 'none' },
          custody: { kind: 'producer' },
          phase: 'settled',
          settlement: tool
            ? { ...settlement, termination: { kind: 'completed', reason: 'tool-suggestions' } }
            : settlement,
        })
        if (loseAdmission) {
          loseAdmission = false
          return fail({ kind: 'commit-unknown', operation: given.operation })
        }
        return succeed({
          call: given.call,
          revision: ok(decodeRevision('1')),
          recovered: false,
          reference: ok(
            encodeModelInvocationRef({
              tenant: given.tenant,
              call: given.call,
              admission: given.operation,
            }),
          ),
        })
      },
      async inspect(given) {
        const ref = ok(resolveModelInvocationRef(given.reference, given.tenant))
        const state = calls.get(ref.call)
        return succeed(
          state === undefined
            ? { kind: 'not-accepted', operation: ref.admission }
            : { kind: 'found', state },
        )
      },
      contact: async () => succeed({ kind: 'settled' }),
      dispatches: async () => succeed([]),
      cancel: async () => {
        cancellations++
        return succeed({ kind: 'none' })
      },
    },
    consumption: {
      beginRead: async given => {
        const ref = ok(resolveModelInvocationRef(given.reference, given.tenant))
        const state = calls.get(ref.call)
        const own = state?.phase === 'settled' ? state.settlement : settlement
        return succeed({
          kind: 'started',
          read: ok(decodeReadId('mread_summary')),
          value: {
            kind: 'reading',
            page: { parts: [{ kind: 'sealed', block, trims: [] }], next: null, settlement: own },
          },
        })
      },
      readNext: async () => {
        throw new Error('no further pages')
      },
      closeRead: async () => succeed({ kind: 'ended', reason: 'closed' }),
      async acknowledge(given) {
        acks++
        const call = calls.get(given.call)
        if (call === undefined) throw new Error('missing call')
        const state = ok(readDefaultState(record?.execution ?? ''))
        if (state.phase !== 'running') throw new Error('summary acknowledged before intent')
        expect(state.processed.some(item => item.result === given.result)).toBe(true)
        const ids = await import('../src/default-identities.ts')
        const reference = ids.summaryIdentities(input, state.attempt).reference
        ok(await executor.verifyCompletion({ ...given, consumer: call.consumer, reference }))
        if (loseAck) {
          loseAck = false
          return fail({ kind: 'commit-unknown', operation: given.operation })
        }
        return succeed({
          call: given.call,
          result: given.result,
          custody: {
            kind: 'acknowledged',
            operation: given.operation,
            receipt: settlement.source,
            cleanup: 'released',
            diagnostic: null,
          },
        })
      },
    },
    instances: { connect: async () => succeed({ kind: 'no-live-route' }) },
  }
  const create = (configuration = options.configuration ?? DEFAULT_COMPACTION_CONFIGURATION) =>
    createDefaultCompactionExecutor({
      configuration,
      store,
      resources,
      requests: preparation,
      model,
      access: async () => succeed(access),
    })
  let executor = create()
  const provider = createContextCompaction({
    authority: input.ref.authority,
    adoption: input.provider,
    store,
    executor: {
      get initialState() {
        return executor.initialState
      },
      advance: (...args) => executor.advance(...args),
      cancel: (...args) => executor.cancel(...args),
    },
    authorize: async () => succeed(undefined),
    custody: async () => succeed(undefined),
  })
  return {
    input,
    provider,
    store,
    create,
    counts: () => ({ admissions, acks, cancellations }),
    admitted: () => admitted,
    preparations: () => preparations,
    prepared: () => prepared,
    measurements: () => measurements,
    plans: () => plans,
    restart(configuration?: DefaultCompactionConfiguration) {
      executor = create(configuration)
    },
    async drive(limit = 25) {
      for (let step = 0; step < limit; step++) {
        const result = await provider.reconcile(input.ref)
        if ('failure' in result) {
          if (result.failure.kind !== 'unavailable') throw new Error(JSON.stringify(result.failure))
          continue
        }
        if (result.ok.phase === 'terminal' && result.ok.physical === 'settled') return result.ok
      }
      throw new Error('did not settle')
    },
  }
}

it('sends the summary instruction as the last message, in the user role', async () => {
  const f = fixture()
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  await f.drive()
  const [sent] = f.admitted() as readonly {
    system: readonly unknown[]
    tools: readonly unknown[]
    messages: readonly { role: string; blocks: { id: string }[] }[]
  }[]
  if (sent === undefined) throw new Error('no summary call')
  expect(sent.system).toEqual([])
  expect(sent.tools).toEqual([])
  const last = sent.messages.at(-1)
  expect(last?.role).toBe('user')
  expect(last?.blocks.map(block => block.id)).toEqual(['compaction-summary-instruction'])
})

it('plans what it keeps and what it leaves as unfinished, and the requests it sends as requests', async () => {
  const f = fixture()
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  await f.drive()
  const of = (sent: boolean, left: boolean) =>
    f.plans().filter(plan => plan.sent === sent && plan.left === left)
  // The sets it tries to keep and the history a summary leaves end where the conversation stood: no request is made of them.
  expect(of(false, false).length).toBeGreaterThan(0)
  expect(of(false, false).map(plan => plan.unfinished)).not.toContain(false)
  expect(of(false, true).map(plan => plan.unfinished)).toEqual([true])
  expect(of(true, false).length).toBeGreaterThan(0)
  expect(of(true, false).map(plan => plan.unfinished)).not.toContain(true)
})

it('recovers unknown admission and ACK without issuing a second summary call', async () => {
  const f = fixture({ loseAdmission: true, loseAck: true })
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  ok(await f.provider.reconcile(f.input.ref))
  expect(await f.provider.reconcile(f.input.ref)).toMatchObject({
    failure: { kind: 'unavailable' },
  })
  f.restart()
  const result = await f.drive()
  expect(result.outcome).toMatchObject({
    kind: 'completed',
    message: {
      id: f.input.input.outputMessageId,
      derivation: compactionGeneration(f.input.ref),
    },
  })
  expect(f.counts()).toEqual({ admissions: 1, acks: 2, cancellations: 0 })
})

it.each([0, 1])(
  'freezes configured allowance at admission across restart after %i preparations',
  async preparations => {
    const f = fixture({
      tooLarge: true,
      configuration: { ...DEFAULT_COMPACTION_CONFIGURATION, summaryAttempts: 1 },
    })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    for (let i = 0; i < preparations; i++) ok(await f.provider.reconcile(f.input.ref))
    f.restart({ ...DEFAULT_COMPACTION_CONFIGURATION, summaryAttempts: 3 })
    expect((await f.drive()).outcome).toMatchObject({
      kind: 'cannot-fit',
      reason: 'after-compaction',
    })
    expect(f.counts().admissions).toBe(1)
  },
)

it('terminates an invalid frozen summary request without repeatedly preparing or admitting it', async () => {
  const f = fixture({ invalidPreparation: true })
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  expect((await f.drive()).outcome).toMatchObject({ kind: 'failed', reason: 'execution-failed' })
  f.restart()
  expect((await f.drive()).outcome).toMatchObject({ kind: 'failed', reason: 'execution-failed' })
  expect(f.preparations()).toBe(1)
  expect(f.counts().admissions).toBe(0)
})

// Model SPEC, measurement: while referenced bytes are unread the estimate counts the images from
// their media facts and answers that media are pending; the byte limits are checked at materialization.
it('summarizes a history whose media are still unread, as every other measurement consumer does', async () => {
  const f = fixture({ meter: 'deferred-media' })
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  expect((await f.drive()).outcome).toMatchObject({ kind: 'completed' })
  expect(f.counts().admissions).toBe(1)
})

it.each(['invalid', 'unsupported'] as const)(
  'ends the task when the meter answers %s, since the same frozen input answers it again',
  async refusal => {
    const f = fixture({ meter: { fail: refusal } })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    const result = await f.drive(1)
    expect(result.outcome).toMatchObject({ kind: 'failed', reason: 'execution-failed' })
    expect(result.outcome).toHaveProperty('diagnostic', expect.stringContaining(refusal))
    const measured = f.measurements()
    f.restart()
    expect(await f.drive(1)).toEqual(result)
    expect(f.measurements()).toBe(measured)
    expect(f.counts().admissions).toBe(0)
  },
)

// A refused admission leaves no call behind, so the task can end without claiming more than it knows.
it.each(['denied', 'invalid'] as const)(
  'ends the task when Model refuses to admit the summary call (%s)',
  async refusal => {
    const f = fixture({ admit: refusal })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    const result = await f.drive(3)
    expect(result.outcome).toMatchObject({ kind: 'failed', reason: 'execution-failed' })
    expect(result.outcome).toHaveProperty('diagnostic', expect.stringContaining(refusal))
    expect(result.physical).toBe('settled')
    f.restart()
    expect(await f.drive(1)).toEqual(result)
    expect(f.counts().admissions).toBe(1)
  },
)

it('keeps the task pending while the meter is unavailable, and answers why', async () => {
  const f = fixture({ meter: { fail: 'unavailable' } })
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  for (let i = 0; i < 3; i++)
    expect(await f.provider.reconcile(f.input.ref)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('meter away') },
    })
  expect(ok(await f.store.read(f.input.ref))?.state).toMatchObject({ phase: 'pending' })
})

it('reports an internal summary input limit without a model call or recursive task after restart', async () => {
  const f = fixture({ summaryInputTooLarge: true })
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  const result = await f.drive()
  expect(result.outcome).toMatchObject({ kind: 'failed', reason: 'execution-limit' })
  expect(result.ref).toEqual(f.input.ref)
  f.restart()
  expect(await f.drive()).toEqual(result)
  expect(f.preparations()).toBe(0)
  expect(f.counts()).toEqual({ admissions: 0, acks: 0, cancellations: 0 })
})

it('persists and exhausts the three-attempt allowance for summaries that do not fit', async () => {
  const f = fixture({ tooLarge: true })
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  for (let i = 0; i < 8; i++) {
    ok(await f.provider.reconcile(f.input.ref))
    f.restart()
  }
  expect((await f.drive()).outcome).toMatchObject({
    kind: 'cannot-fit',
    reason: 'after-compaction',
  })
  expect(f.counts().admissions).toBe(3)
})

it('finishes a recorded original intent after cancellation without starting another attempt', async () => {
  const f = fixture({ tooLarge: true })
  ok(await f.provider.service.admit({ ...access, request: f.input }))
  ok(await f.provider.reconcile(f.input.ref))
  ok(await f.provider.service.cancel({ ...access, ref: f.input.ref, operation }))
  f.restart()
  expect((await f.drive()).outcome).toMatchObject({ kind: 'cancelled' })
  expect(f.counts()).toEqual({ admissions: 1, acks: 1, cancellations: 1 })
})

it.each(['system', 'tools'] as const)(
  'refuses a summary that fits alone but exceeds the target with the frozen %s',
  async component => {
    const original = request()
    const reminder = judgeMessage({
      id: 'msg_zzzzzzzzzzzzzzzzzzzzzz',
      role: 'system_reminder',
      blocks: [
        {
          kind: 'text',
          id: 'expensive-frame',
          text: 'large frozen frame',
          visibility: { toHuman: true, toModel: true },
        },
      ],
    })
    if ('rejected' in reminder || reminder.ok.role !== 'system_reminder')
      throw new Error('frame fixture')
    const frame = {
      ...original.input.frame,
      ...(component === 'system' ? { system: reminder.ok.blocks } : {}),
      ...(component === 'tools'
        ? {
            tools: [
              {
                name: 'large_schema',
                description: 'large frozen frame',
                argumentsSchema: { kind: 'null' as const },
              },
            ],
          }
        : {}),
    }
    const candidate = { ...original, input: { ...original.input, frame } }
    const given = {
      ...candidate,
      ref: { ...candidate.ref, requestDigest: compactionRequestDigest(candidate) },
    }
    const f = fixture({
      request: given,
      resultAmount: assembled => {
        const present =
          component === 'system'
            ? assembled.system.some(block => block.id === 'expensive-frame')
            : component === 'tools'
              ? assembled.tools.some(tool => tool.name === 'large_schema')
              : assembled.messages.some(message => message.id === reminder.ok.id)
        return present ? '900' : '50'
      },
    })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect((await f.drive()).outcome).toMatchObject({
      kind: 'cannot-fit',
      reason: 'after-compaction',
    })
    expect(f.counts().admissions).toBe(3)
  },
)

describe('the shape of the summary request', () => {
  const MAIN = ok(decodeModelCallId('mcall_main'))
  const EARLIER = ok(decodeModelCallId('mcall_earlier'))
  function framed(
    continues: CompactionRequest['input']['continues'] | null = { call: MAIN, change: 'none' },
  ): CompactionRequest {
    const base = request()
    const message = (id: string, role: 'user' | 'assistant', text: string) => {
      const judged = judgeMessage({
        id: `msg_${id.padEnd(22, 'x')}`,
        role,
        blocks: [
          { kind: 'text', id: `b-${id}`, visibility: { toHuman: true, toModel: true }, text },
        ],
      })
      if (!('ok' in judged)) throw new Error('fixture message')
      return judged.ok
    }
    const [first] = base.input.history.entries
    if (first === undefined) throw new Error('fixture history')
    const entry = (
      ref: string,
      sequence: string,
      value: ReturnType<typeof message>,
      call?: typeof MAIN,
    ) => {
      const parsed = parseRecordEntryRef(ref)
      if (parsed === null) throw new Error('fixture ref')
      return {
        ref: parsed,
        sequence,
        message: value,
        represented: [value],
        ...(call === undefined ? {} : { sourceCall: call }),
      }
    }
    // The reply names an earlier call in its replay mark; the request continues the main loop's last call.
    const answer = entry('visible-8', '8', message('a1', 'assistant', 'Done half.'), EARLIER)
    const again = entry('visible-9', '9', message('u2', 'user', 'Go on.'))
    const system = judgePart({
      kind: 'text',
      id: 'sys',
      text: 'Be brief.',
      visibility: { toHuman: false, toModel: true },
    })
    if ('rejected' in system || system.ok.kind !== 'text') throw new Error('fixture system')
    const candidate: CompactionRequest = {
      ...base,
      input: {
        ...base.input,
        frame: {
          system: [system.ok] as never,
          tools: [
            {
              name: 'lookup',
              description: 'Looks up.',
              argumentsSchema: { kind: 'object', entries: [] },
            },
          ],
        },
        history: {
          ...base.input.history,
          upper: again.ref,
          entries: [first, answer, again],
          logOrder: [first.ref, answer.ref, again.ref],
        },
        ...(continues === null || continues === undefined ? {} : { continues }),
      },
    }
    return {
      ...candidate,
      ref: { ...candidate.ref, requestDigest: compactionRequestDigest(candidate) },
    }
  }
  type Sent = Readonly<{
    system: readonly unknown[]
    tools: readonly unknown[]
    toolChoice: unknown
    messages: readonly Readonly<{ id: string }>[]
    chain?: unknown
  }>
  const instructionLast = (sent: Sent | undefined) => sent?.messages.at(-1)

  it('is the original request with the instruction after it, continuing the last call of the main loop', async () => {
    const f = fixture({ request: framed() })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    const result = await f.drive()
    expect(result.outcome).toMatchObject({ kind: 'completed' })
    const [sent] = f.admitted() as readonly Sent[]
    expect(sent?.system).toEqual(f.input.input.frame.system)
    expect(sent?.tools).toEqual(f.input.input.frame.tools)
    expect(sent?.toolChoice).toBe('auto')
    expect(sent?.messages.map(message => message.id)).toEqual([
      ...f.input.input.history.entries.map(entry => entry.message.id),
      f.input.input.outputMessageId,
    ])
    expect(sent?.chain).toEqual({
      followUp: 'none',
      change: 'none',
      continues: MAIN,
      basis: { kind: 'unreadable' },
    })
    expect(instructionLast(sent)).toMatchObject({ role: 'user' })
  })

  it('carries the change the main loop declared, and continues no call when the main loop had none', async () => {
    const changed = fixture({ request: framed({ call: MAIN, change: 'tool-set' }) })
    ok(await changed.provider.service.admit({ ...access, request: changed.input }))
    expect((await changed.drive()).outcome).toMatchObject({ kind: 'completed' })
    expect((changed.admitted() as readonly Sent[])[0]?.chain).toEqual({
      followUp: 'none',
      change: 'tool-set',
      continues: MAIN,
      basis: { kind: 'unreadable' },
    })
    const none = fixture({ request: framed(null) })
    ok(await none.provider.service.admit({ ...access, request: none.input }))
    expect((await none.drive()).outcome).toMatchObject({ kind: 'completed' })
    expect((none.admitted() as readonly Sent[])[0]?.chain).toEqual({
      followUp: 'none',
      change: 'none',
    })
  })

  it('is the material alone, with no tools, when the original request does not fit', async () => {
    const f = fixture({ request: framed(), originalTooLarge: true })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect((await f.drive()).outcome).toMatchObject({ kind: 'completed' })
    const sent = f.admitted() as readonly Sent[]
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      system: [],
      tools: [],
      toolChoice: 'none',
      chain: { followUp: 'none', change: 'none' },
    })
    expect(sent[0]?.chain).not.toHaveProperty('continues')
  })

  it('is the material alone in the next attempt when the model called a tool on the original request', async () => {
    const f = fixture({ request: framed(), firstCallsTool: true })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect((await f.drive()).outcome).toMatchObject({ kind: 'completed' })
    const sent = f.admitted() as readonly Sent[]
    expect(sent.map(each => each.toolChoice)).toEqual(['auto', 'none'])
    expect(sent[1]).toMatchObject({ system: [], tools: [] })
  })

  it('names a tool call on the material alone as such, and does not try again', async () => {
    const f = fixture({ request: framed(), originalTooLarge: true, firstCallsTool: true })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect((await f.drive()).outcome).toMatchObject({
      kind: 'failed',
      reason: 'invalid-output',
      diagnostic: 'the no-tools summary call returned tool suggestions',
    })
    expect(f.counts().admissions).toBe(1)
  })

  it('waits, with no call, while the original request cannot be measured', async () => {
    const f = fixture({ request: framed(), originalUnmeasured: true })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    for (let i = 0; i < 3; i++)
      expect(await f.provider.reconcile(f.input.ref)).toMatchObject({
        failure: { kind: 'unavailable', diagnostic: expect.stringContaining('meter away') },
      })
    expect(f.counts().admissions).toBe(0)
  })

  it('fails with no call when the original request cannot be prepared', async () => {
    const f = fixture({ request: framed(), originalUnprepared: true })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect((await f.drive()).outcome).toMatchObject({ kind: 'failed', reason: 'execution-failed' })
    expect(f.preparations()).toBe(2)
    expect(f.counts().admissions).toBe(0)
  })

  it('waits, with no call, while the original request cannot be prepared for now', async () => {
    const f = fixture({ request: framed(), originalUnprepared: 'unavailable' })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect(await f.provider.reconcile(f.input.ref)).toMatchObject({
      failure: {
        kind: 'unavailable',
        dependency: 'compaction-model-preparation',
        diagnostic: expect.stringContaining('catalog away'),
      },
    })
    expect(f.counts().admissions).toBe(0)
  })

  it('keeps the original shape that fits the model though not the target goal', async () => {
    const f = fixture({ request: framed(), originalAmount: '850' })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect((await f.drive()).outcome).toMatchObject({ kind: 'completed' })
    expect(f.preparations()).toBe(2)
    expect(f.prepared()[1]?.assembled.tools.length).toBeGreaterThan(0)
  })

  it('prepares both shapes for the input the target takes and the source of the history', async () => {
    const f = fixture({ request: framed() })
    ok(await f.provider.service.admit({ ...access, request: f.input }))
    expect((await f.drive()).outcome).toMatchObject({ kind: 'completed' })
    const required = {
      modalities: f.input.input.target.profile.profile.definition.input,
      source: f.input.input.history.source,
    }
    expect(f.prepared().map(given => given.required)).toEqual([required, required])
  })
})
