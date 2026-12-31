import { describe, expect, it } from 'vitest'
import { judgeContentBlock } from '@omne-harness/content-block'
import { tenantEquals } from '@omne-harness/legal-identity'
import {
  decodeDispatchId,
  decodeRevision,
  type Access,
  type AssembledModelInput,
  type CallAccess,
  type ContextLimits,
  type DispatchRecord,
  type LlmModelRequest,
  type MaterializationReceipt,
  type MeterRepresentation,
  type ModelCallId,
  type ModelCountingBasis,
  type ModelFailure,
  type ModelInputMeter,
  type ModelPreparationLease,
  type ModelProfile,
  type PreparationLineage,
  type RequestBudget,
  type Supplier,
  type TransportFailure,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  messagesWitness,
  type CalibratedInputMeter,
  type MeterCalibration,
  type ModelCommands,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import type { Message, MessageId } from '@omne-harness/message'
import type { Outcome } from '@omne-harness/operation-result'
import {
  createModelPreparationResources,
  type ModelPreparationOptions,
  type PreparationBinding,
  type PreparationBindingSource,
} from '@omne-harness/model'
import { createMemoryModelCommands } from '@omne-harness/model/testing'
import {
  adoption,
  callId,
  providerName,
  fixture,
  identity,
  instance,
  op,
  proof,
  request,
  unbox,
} from './memory-fixture.ts'

type Principal = ReturnType<typeof fixture>['principal']
type Commands = ModelCommands<Principal>
type Measured = Awaited<ReturnType<ModelInputMeter['measure']>>

const SHOWN = { toHuman: true, toModel: true }

function textBlock(id: string, text: string): unknown {
  return { kind: 'text', id, visibility: SHOWN, text }
}

function replyBlock() {
  const judged = judgeContentBlock(textBlock('reply', 'answer'))
  if ('rejected' in judged) throw new Error('fixture block')
  return judged.ok
}

function stateBlock(id: string): unknown {
  return {
    kind: 'reasoning_state',
    id,
    visibility: { toHuman: false, toModel: true },
    payload: { kind: 'string', value: '{"fixture":"state"}' },
    pairs: [],
  }
}

function user(id: string, text = 'hello'): unknown {
  return { id: `msg_${id.padEnd(22, '0')}`, role: 'user', blocks: [textBlock(`b-${id}`, text)] }
}

function assistantWithState(id: string): unknown {
  return {
    id: `msg_${id.padEnd(22, '0')}`,
    role: 'assistant',
    blocks: [textBlock(`t-${id}`, 'answer'), stateBlock(`s-${id}`)],
    replay: { scope: 'test.invalid/test', format: 'fixture', at: [1] },
  }
}

/** What stands for an output that will never be told: the bytes of the message, within `limit` where one binds. */
function ceilingOf(
  message: Pick<Message, 'id' | 'blocks'> | undefined,
  reason: string,
  limit?: string,
) {
  if (message === undefined) throw new Error('fixture')
  const outputTokens = limit ?? String(Buffer.byteLength(JSON.stringify(message.blocks)))
  return { message: message.id, kind: 'at-most', outputTokens, reason }
}

function requestWith(messages: readonly unknown[], overrides: object = {}): LlmModelRequest {
  const judged = judgeModelRequest('llm', { ...request, ...overrides, messages })
  if (!('ok' in judged)) throw new Error(`fixture request: ${JSON.stringify(judged.failure)}`)
  return judged.ok
}

function assembledOf(fixed: LlmModelRequest): AssembledModelInput {
  return {
    followUp: 'expected',
    change: 'none',
    continues: null,
    system: fixed.system,
    messages: fixed.messages,
    tools: fixed.tools,
    toolChoice: fixed.toolChoice,
    parameters: fixed.parameters,
    representation: fixed.representation,
    source: fixed.source,
  }
}

const profileSupplier = request.suppliers[0]
const revision = unbox(decodeRevision('1'))
const context: ContextLimits = {
  window: { provided: '1000', upstream: [] },
  input: null,
  output: { provided: '100', upstream: [] },
  compactionTriggerPercent: '80',
}
const OUTPUT_LIMIT = context.output.provided
const profile: ModelProfile<'llm'> = {
  identity: { kind: 'llm', scope: { kind: 'factory' }, route: 'test' },
  adoption,
  revision,
  updatedAt: '2026-10-23T00:00:00Z',
  availability: 'active',
  definition: {
    kind: 'llm',
    suppliers: [profileSupplier],
    fallback: false,
    input: ['text'],
    output: ['text'],
    context,
    limits: [],
    parameters: [],
    representation: adoption,
    meter: adoption,
    retryPolicy: adoption,
  },
}
const basis: ModelCountingBasis = {
  supplier: profileSupplier,
  meter: adoption,
  tokenization: { kind: 'not-used', method: adoption },
  prompt: { kind: 'provider-private', estimation: adoption },
  projection: adoption,
  mediaTransform: adoption,
  replay: adoption,
  evidence: adoption,
}
const otherAdoption = { ...adoption, name: 'other' }

type StubFamily = {
  readonly bindings: PreparationBindingSource
  readonly calibrations: MeterCalibration[]
  readonly given: PreparationBinding[]
  readonly released: number
  failRelease: boolean
  acquireFailures: number
  silent: boolean
}

function stubFamily(): StubFamily {
  const calibrations: MeterCalibration[] = []
  const given: PreparationBinding[] = []
  const state = { released: 0, failRelease: false, acquireFailures: 0, silent: false }
  const budgetOf = (calibration: MeterCalibration): Outcome<RequestBudget, never> => ({
    ok: {
      kind: 'complete',
      inputDigest: 'stub',
      checks: [],
      counting: [basis],
      ...(calibration.anchor === null || state.silent
        ? {}
        : { calibration: { anchor: { kind: 'hit' } } }),
    },
  })
  const meter: CalibratedInputMeter = {
    basis,
    measure: async input => await meter.measureCalibrated(input, { anchor: null, outputs: [] }),
    measureCalibrated: async (_input, calibration) => {
      calibrations.push(calibration)
      return budgetOf(calibration)
    },
  }
  const bindings: PreparationBindingSource = {
    async acquire(supplier) {
      if (state.acquireFailures > 0) {
        state.acquireFailures -= 1
        return { failure: { kind: 'unavailable', dependency: 'stub-family', diagnostic: 'down' } }
      }
      const binding: PreparationBinding = {
        supplier,
        rules: {
          plan: ({ assembled }) => ({
            ok: {
              parameters: [],
              representation: {
                kind: 'materialized',
                adoption,
                tokenInput: { kind: 'null' },
                media: [],
                requestBytes: '0',
                units: assembled.messages.map(message => message.id),
              },
            },
          }),
        },
        meter,
        release: async () => {
          state.released += 1
          if (state.failRelease) throw new Error('stub release failed')
        },
      }
      given.push(binding)
      return { ok: binding }
    },
  }
  return {
    bindings,
    calibrations,
    given,
    get released() {
      return state.released
    },
    get failRelease() {
      return state.failRelease
    },
    set failRelease(value: boolean) {
      state.failRelease = value
    },
    get acquireFailures() {
      return state.acquireFailures
    },
    set acquireFailures(value: number) {
      state.acquireFailures = value
    },
    get silent() {
      return state.silent
    },
    set silent(value: boolean) {
      state.silent = value
    },
  }
}

const supplierOf: ModelPreparationOptions<Principal>['supplierOf'] = ({ supplier }) => ({
  ok: {
    adoption: supplier.adoption,
    provider: supplier.provider,
    model: supplier.model,
    credential: { layer: 'official' },
  },
})

type Reads = { readonly access: CallAccess<Principal> }[]

function stubStore(
  answers: ReadonlyMap<ModelCallId, Outcome<readonly DispatchRecord[], ModelFailure>>,
  reads: Reads = [],
): Pick<Commands, 'dispatches'> {
  return {
    dispatches: input => {
      reads.push({ access: input })
      return Promise.resolve(
        answers.get(input.call) ?? {
          failure: { kind: 'invalid', field: 'call', reason: 'not-found' },
        },
      )
    },
  }
}

function counted(
  name: string,
  lexeme: string | null,
): DispatchRecord['account'] extends infer A
  ? A extends { usage: readonly (infer U)[] }
    ? U
    : never
  : never {
  return lexeme === null
    ? { name, state: 'unknown', unit: 'token' }
    : { name, state: 'known', lexeme, unit: 'token' }
}

type Counts = Readonly<{
  input?: string | null
  output?: string | null
  cacheRead?: string | null
  cacheWrite?: string | null
  reasoning?: string | null
}>

function accountOf(counts: Counts = {}): NonNullable<DispatchRecord['account']> {
  return {
    subject: { kind: 'model_call', id: callId('x') },
    receipt: 'received',
    usage: [
      counted('input', counts.input === undefined ? '100' : counts.input),
      counted('output', counts.output === undefined ? '18' : counts.output),
      counted('cache-read', counts.cacheRead === undefined ? '20' : counts.cacheRead),
      counted('cache-write', counts.cacheWrite === undefined ? '3' : counts.cacheWrite),
      counted('reasoning', counts.reasoning === undefined ? '11' : counts.reasoning),
    ],
    cost: [],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'test',
    duration: { state: 'unknown' },
    revision: '1',
  }
}

const supplier: Supplier = { ...profileSupplier, credential: { layer: 'official' } }

// A record as a dispatch leaves it; `messages` names the messages its request carried, and the record keeps their witness.
type RecordOverrides = Omit<Partial<DispatchRecord>, 'dispatch' | 'messages'> &
  Readonly<{ dispatch?: string; messages?: readonly MessageId[] }>

function recordOf(overrides: RecordOverrides = {}): DispatchRecord {
  const { dispatch, messages, ...rest } = overrides
  return {
    dispatch: unbox(decodeDispatchId(dispatch ?? 'mdisp_x')),
    supplier,
    intent: op('intent'),
    send: 'started',
    firstContent: 'observed',
    terminal: { kind: 'completed', reason: 'stop' },
    account: accountOf(),
    materialization: {
      receipt: { supplier: adoption, representation: adoption, payloadDigest: 'a'.repeat(64) },
      source: proof('x'),
    },
    ...(messages === undefined ? {} : { messages: messagesWitness(messages) }),
    ...rest,
  }
}

async function acquire(
  options: Partial<ModelPreparationOptions<Principal>> &
    Readonly<{ commands: Pick<Commands, 'dispatches'>; bindings: PreparationBindingSource }>,
  access: Access<Principal>,
  lineage?: PreparationLineage,
): Promise<ModelPreparationLease> {
  const resources = createModelPreparationResources<Principal>({
    supplierOf,
    maxCitedCalls: 8,
    ...options,
  })
  return unbox(
    await resources.acquire(
      lineage === undefined ? { ...access, profile } : { ...access, profile, lineage },
    ),
  )
}

type MeterInput = Parameters<ModelPreparationLease['bindings'][number]['meter']['measure']>[0]

function inputWith(
  lease: ModelPreparationLease,
  fixed: LlmModelRequest,
  change: (representation: MeterRepresentation) => MeterRepresentation = value => value,
): MeterInput {
  const [binding] = lease.bindings
  const assembled = assembledOf(fixed)
  const planned = binding.rules.plan({ profile, supplier: binding.supplier, assembled })
  if (!('ok' in planned)) throw new Error(`plan: ${JSON.stringify(planned.failure)}`)
  return {
    profile: adoption,
    supplier: profileSupplier,
    context,
    limits: [],
    assembled,
    parameters: planned.ok.parameters,
    representation: change(planned.ok.representation),
  }
}

async function measureWith(
  lease: ModelPreparationLease,
  fixed: LlmModelRequest,
  change: (representation: MeterRepresentation) => MeterRepresentation = value => value,
): Promise<Measured> {
  return await lease.bindings[0].meter.measure(inputWith(lease, fixed, change))
}

function reportOf(measured: Measured): RequestBudget['calibration'] {
  if (!('ok' in measured)) throw new Error(`measure: ${JSON.stringify(measured.failure)}`)
  return measured.ok.calibration
}

const X = callId('xcontinued')
const Y = callId('ysource')
const two = [user('u1'), user('u2')]
const three = [...two, user('u3')]
const ids = (fixed: LlmModelRequest) => fixed.messages.map(message => message.id)

async function settledCall(
  f: ReturnType<typeof fixture>,
  commands: Commands,
  call: ModelCallId,
  fixed: LlmModelRequest,
  account: TransportFact,
) {
  const admit = { ...f.admit, call, operation: op(`admit-${call}`), request: fixed }
  unbox(await commands.admit(admit))
  const execution = unbox(
    await commands.claim({
      ...admit,
      operation: op(`claim-${call}`),
      instance: instance(),
      continuity: proof(call),
    }),
  )
  let serial = 0
  const write = async () => ({
    ...execution,
    operation: op(`write-${call}-${++serial}`),
    expected: unbox(await commands.loadRecovery({ ...f.admit, call })).state.revision,
  })
  const dispatch = unbox(decodeDispatchId(`mdisp_${call.slice('mcall_'.length)}`))
  unbox(
    await commands.prepareDispatch({
      ...(await write()),
      dispatch,
      supplier: fixed.suppliers[0],
      policyDecision: null,
    }),
  )
  unbox(
    await commands.recordMaterialization({
      ...(await write()),
      dispatch,
      receipt: {
        supplier: fixed.suppliers[0].adoption,
        representation: fixed.representation,
        payloadDigest: 'a'.repeat(64),
      },
      window: 'w',
    }),
  )
  unbox(await commands.recordSend({ ...(await write()), dispatch, state: 'started' }))
  const facts: TransportFact[] = [
    { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
    { kind: 'block-delta', index: '0', delta: 'answer' },
    { kind: 'block-seal', index: '0', block: replyBlock() },
    account,
    { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
  ]
  unbox(await commands.preserve({ ...(await write()), dispatch, window: 'w', facts }))
  const settlement = unbox(
    await commands.settle({
      ...(await write()),
      termination: { kind: 'completed', reason: 'stop' },
    }),
  )
  return { execution, settlement, admit }
}

const accountFact: TransportFact = {
  kind: 'account',
  event: 'usage',
  value: {
    usage: [
      counted('input', '100'),
      counted('output', '18'),
      counted('cache-read', '20'),
      counted('cache-write', '3'),
      counted('reasoning', '11'),
    ],
    cost: [],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'test',
    duration: { state: 'unknown' },
    revision: '1',
  },
}

describe('a lease over the real memory Commands', () => {
  it('without a lineage answers what the family meter answers and reads nothing', async () => {
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    const family = stubFamily()
    const reads: Reads = []
    const spy = {
      dispatches: (input: CallAccess<Principal>) => (
        reads.push({ access: input }),
        commands.dispatches(input)
      ),
    }
    const lease = await acquire({ commands: spy, bindings: family.bindings }, f.admit)
    const meter = family.given[0]?.meter
    if (meter === undefined) throw new Error('fixture')
    expect(lease.bindings[0].meter.basis).toEqual(meter.basis)
    const input = inputWith(lease, requestWith(two))
    const measured = await lease.bindings[0].meter.measure(input)
    expect(JSON.stringify(measured)).toBe(JSON.stringify(await meter.measure(input)))
    expect(reportOf(measured)).toBeUndefined()
    expect(reads).toEqual([])
    await lease.release()
  })

  it('hits the anchor of the continued call: its real input total and the messages it covers', async () => {
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    await settledCall(f, commands, X, requestWith(two), accountFact)
    const family = stubFamily()
    const lease = await acquire({ commands, bindings: family.bindings }, f.admit, { continues: X })
    const current = requestWith(three)
    const measured = await measureWith(lease, current)
    expect(reportOf(measured)).toEqual({ anchor: { kind: 'hit' } })
    expect(family.calibrations).toEqual([
      { anchor: { covered: ids(requestWith(two)), inputTotal: '123' }, outputs: [] },
    ])
    await lease.release()
  })

  it('throws a TypeError that names the supplier when the family meter does not report the anchor it was handed', async () => {
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    await settledCall(f, commands, X, requestWith(two), accountFact)
    const family = stubFamily()
    family.silent = true
    const lease = await acquire({ commands, bindings: family.bindings }, f.admit, { continues: X })
    const supplierName = `${adoption.owner}/${adoption.name}@${adoption.revision}`
    await expect(measureWith(lease, requestWith(three))).rejects.toThrow(TypeError)
    await expect(measureWith(lease, requestWith(three))).rejects.toThrow(supplierName)
    await lease.release()
    const missed = await acquire({ commands, bindings: family.bindings }, f.admit, {
      continues: callId('missing'),
    })
    expect(reportOf(await measureWith(missed, requestWith(three)))).toEqual({
      anchor: { kind: 'miss', reason: 'call-unreadable' },
    })
    await missed.release()
  })

  it('still hits after X was acknowledged and its request material released', async () => {
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    const { execution, settlement, admit } = await settledCall(
      f,
      commands,
      X,
      requestWith(two),
      accountFact,
    )
    unbox(
      await commands.handoff({
        ...admit,
        operation: op('ack'),
        result: settlement.version,
        evidence: {
          kind: 'processed',
          completion: proof(`${X}/${settlement.version}`, 'consumer'),
        },
      }),
    )
    const custody = unbox(await commands.advanceCleanup({ ...execution, operation: op('cleanup') }))
    expect(custody).toMatchObject({ kind: 'acknowledged', cleanup: 'released' })
    expect(await commands.loadRecovery({ ...f.admit, call: X })).toEqual({
      failure: { kind: 'invalid', field: 'call', reason: 'recovery-material-released' },
    })
    const [record] = unbox(await commands.dispatches({ ...f.admit, call: X }))
    expect(record?.messages).toEqual(messagesWitness(ids(requestWith(two))))
    expect(record?.account).not.toBeNull()
    const family = stubFamily()
    const lease = await acquire({ commands, bindings: family.bindings }, f.admit, { continues: X })
    expect(reportOf(await measureWith(lease, requestWith(three)))).toEqual({
      anchor: { kind: 'hit' },
    })
    expect(family.calibrations[0]?.anchor).toEqual({
      covered: ids(requestWith(two)),
      inputTotal: '123',
    })
    await lease.release()
  })

  it("another tenant's call and a call that does not exist give one and the same result", async () => {
    const f = fixture()
    const { commands } = createMemoryModelCommands(f.options)
    await settledCall(f, commands, X, requestWith(two), accountFact)
    const withState = requestWith([...two, assistantWithState('a3')])
    const foreign: Access<Principal> = { principal: f.principal, tenant: identity('6') }
    expect(tenantEquals(foreign.tenant, f.tenant)).toBe(false)
    const outcomes = await Promise.all(
      [
        {
          access: foreign,
          lineage: {
            continues: X,
            sources: [{ message: withState.messages[2]!.id, call: X }],
          },
        },
        {
          access: f.admit,
          lineage: {
            continues: callId('missing'),
            sources: [{ message: withState.messages[2]!.id, call: callId('missing') }],
          },
        },
      ].map(async ({ access, lineage }) => {
        const family = stubFamily()
        const lease = await acquire({ commands, bindings: family.bindings }, access, lineage)
        const measured = await measureWith(lease, withState)
        await lease.release()
        return { measured, calibrations: family.calibrations }
      }),
    )
    expect(JSON.stringify(outcomes[0])).toBe(JSON.stringify(outcomes[1]))
    expect(reportOf(outcomes[0]!.measured)).toEqual({
      anchor: { kind: 'miss', reason: 'call-unreadable' },
    })
    expect(outcomes[0]!.calibrations[0]?.outputs).toEqual([
      ceilingOf(withState.messages[2], 'source-unreadable'),
    ])
  })
})

describe('anchor misses, each with its own reason and a fallback to full metering', () => {
  const f = fixture()
  const current = requestWith(three)
  const prefix = ids(requestWith(two))

  async function missOf(
    answer: Outcome<readonly DispatchRecord[], ModelFailure>,
    lineage: PreparationLineage = { continues: X },
    change?: (representation: MeterRepresentation) => MeterRepresentation,
  ) {
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map([[X, answer]])), bindings: family.bindings },
      f.admit,
      lineage,
    )
    const measured = await measureWith(lease, current, change)
    await lease.release()
    expect(family.calibrations[0]?.anchor).toBeNull()
    return reportOf(measured)
  }

  const settled = (overrides: RecordOverrides = {}) => ({
    ok: [recordOf({ messages: prefix, ...overrides })],
  })

  it('not-declared: the lineage names sources but no continuation', async () => {
    expect(
      await missOf(settled(), { sources: [{ message: current.messages[0]!.id, call: X }] }),
    ).toEqual({
      anchor: { kind: 'miss', reason: 'not-declared' },
    })
  })

  it('call-unreadable: the store denies the read', async () => {
    expect(await missOf({ failure: { kind: 'denied', action: 'account' } })).toEqual({
      anchor: { kind: 'miss', reason: 'call-unreadable' },
    })
  })

  it('facts-unavailable: the store cannot answer, and the acquire still succeeds', async () => {
    expect(
      await missOf({ failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'down' } }),
    ).toEqual({ anchor: { kind: 'miss', reason: 'facts-unavailable' } })
  })

  it('messages-unrecorded: an older record without the message sequence', async () => {
    const { messages: _none, ...older } = recordOf()
    expect(await missOf({ ok: [older] })).toEqual({
      anchor: { kind: 'miss', reason: 'messages-unrecorded' },
    })
  })

  it('reads the call at the last dispatch that was accounted: those before it gave no content', async () => {
    const empty = recordOf({ messages: prefix, account: accountOf({ input: '7' }) })
    const answered = recordOf({ messages: prefix, dispatch: 'mdisp_y' })
    const family = stubFamily()
    const lease = await acquire(
      {
        commands: stubStore(new Map([[X, { ok: [empty, empty, answered] }]])),
        bindings: family.bindings,
      },
      f.admit,
      { continues: X },
    )
    expect(reportOf(await measureWith(lease, current))).toEqual({ anchor: { kind: 'hit' } })
    expect(family.calibrations[0]?.anchor).toEqual({ covered: prefix, inputTotal: '123' })
    await lease.release()
  })

  it('reads the call through a keep-alive beside it: the keep-alive is no answer of that call', async () => {
    const kept = recordOf({ messages: prefix, dispatch: 'mdisp_y', keepAlive: true })
    const answer = { ok: [recordOf({ messages: prefix }), kept] }
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map([[X, answer]])), bindings: family.bindings },
      f.admit,
      { continues: X },
    )
    expect(reportOf(await measureWith(lease, current))).toEqual({ anchor: { kind: 'hit' } })
    expect(family.calibrations[0]?.anchor).toEqual({ covered: prefix, inputTotal: '123' })
    await lease.release()
  })

  it('supplier-changed: the receipt names another supplier adoption', async () => {
    expect(
      await missOf(
        settled({
          materialization: {
            receipt: {
              supplier: otherAdoption,
              representation: adoption,
              payloadDigest: 'a'.repeat(64),
            },
            source: proof('x'),
          },
        }),
      ),
    ).toEqual({ anchor: { kind: 'miss', reason: 'supplier-changed' } })
  })

  it('representation-changed: the receipt names another representation adoption', async () => {
    expect(
      await missOf(
        settled({
          materialization: {
            receipt: {
              supplier: adoption,
              representation: otherAdoption,
              payloadDigest: 'a'.repeat(64),
            },
            source: proof('x'),
          },
        }),
      ),
    ).toEqual({ anchor: { kind: 'miss', reason: 'representation-changed' } })
  })

  it('not-a-prefix: X sent other messages, or more messages than this request has', async () => {
    const other = ids(requestWith([user('u1'), user('other')]))
    expect(await missOf(settled({ messages: other }))).toEqual({
      anchor: { kind: 'miss', reason: 'not-a-prefix' },
    })
    const longer = ids(requestWith([...three, user('u4')]))
    expect(await missOf(settled({ messages: longer }))).toEqual({
      anchor: { kind: 'miss', reason: 'not-a-prefix' },
    })
  })

  it('usage-unknown: an unknown input, cache-read or cache-write, or no accounted dispatch', async () => {
    for (const counts of [{ input: null }, { cacheRead: null }, { cacheWrite: null }])
      expect(await missOf(settled({ account: accountOf(counts) }))).toEqual({
        anchor: { kind: 'miss', reason: 'usage-unknown' },
      })
    expect(await missOf({ ok: [recordOf({ messages: prefix, account: null })] })).toEqual({
      anchor: { kind: 'miss', reason: 'usage-unknown' },
    })
  })

  it('units-missing: a representation without the side table cannot be split', async () => {
    expect(await missOf(settled(), { continues: X }, ({ units: _units, ...rest }) => rest)).toEqual(
      { anchor: { kind: 'miss', reason: 'units-missing' } },
    )
  })

  it('an equal sequence is a prefix: the request sent again hits', async () => {
    const family = stubFamily()
    const lease = await acquire(
      {
        commands: stubStore(new Map([[X, settled({ messages: ids(current) })]])),
        bindings: family.bindings,
      },
      f.admit,
      { continues: X },
    )
    expect(reportOf(await measureWith(lease, current))).toEqual({ anchor: { kind: 'hit' } })
    await lease.release()
  })
})

describe('sources: the output count of each declared source, or why it is withheld', () => {
  const f = fixture()
  const history = requestWith([user('u1'), assistantWithState('a1'), user('u2')])
  const [u1, a1] = history.messages
  if (u1 === undefined || a1 === undefined) throw new Error('fixture')

  async function outputsOf(
    answers: ReadonlyMap<ModelCallId, Outcome<readonly DispatchRecord[], ModelFailure>>,
    lineage: PreparationLineage,
    facts: Readonly<{ context?: ContextLimits }> = {},
  ) {
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(answers), bindings: family.bindings },
      f.admit,
      lineage,
    )
    reportOf(await lease.bindings[0].meter.measure({ ...inputWith(lease, history), ...facts }))
    await lease.release()
    return family.calibrations[0]?.outputs
  }

  it('a known output is handed over as the O of the message, and a source for a message outside the request is dropped', async () => {
    const stranger = requestWith([user('zz')]).messages[0]!.id
    expect(
      await outputsOf(new Map([[Y, { ok: [recordOf()] }]]), {
        sources: [
          { message: a1.id, call: Y },
          { message: stranger, call: Y },
        ],
      }),
    ).toEqual([{ message: a1.id, kind: 'known', outputTokens: '18' }])
  })

  it('source-missing: an assistant message that carries state without a declared source; a message without state is not judged', async () => {
    expect(
      await outputsOf(new Map([[Y, { ok: [recordOf()] }]]), {
        sources: [{ message: u1.id, call: Y }],
      }),
    ).toEqual([ceilingOf(a1, 'source-missing')])
  })

  it('an output is counted at the dispatch that answered, not at those that came back empty before it', async () => {
    const empty = recordOf({ dispatch: 'mdisp_x', account: accountOf({ output: '1' }) })
    const answered = recordOf({ dispatch: 'mdisp_y', account: accountOf({ output: '40' }) })
    expect(
      await outputsOf(new Map([[Y, { ok: [empty, empty, answered] }]]), {
        sources: [{ message: a1.id, call: Y }],
      }),
    ).toEqual([{ message: a1.id, kind: 'known', outputTokens: '40' }])
  })

  it('source-unavailable: a source that does not read right now is withheld, for its record comes back', async () => {
    const failure = { kind: 'unavailable', dependency: 'store', diagnostic: 'down' } as const
    expect(
      await outputsOf(new Map([[Y, { failure }]]), { sources: [{ message: a1.id, call: Y }] }),
    ).toEqual([{ message: a1.id, kind: 'withheld', reason: 'source-unavailable' }])
  })

  it.each([
    [
      'source-unreadable',
      undefined,
      new Map([[Y, { failure: { kind: 'denied', action: 'account' } } as const]]),
    ],
    [
      'output-unknown',
      OUTPUT_LIMIT,
      new Map([[Y, { ok: [recordOf({ account: accountOf({ output: null }) })] }]]),
    ],
    [
      'reasoning-exceeds-output',
      OUTPUT_LIMIT,
      new Map([[Y, { ok: [recordOf({ account: accountOf({ output: '10', reasoning: '11' }) })] }]]),
    ],
    [
      'supplier-changed',
      undefined,
      new Map([
        [
          Y,
          {
            ok: [
              recordOf({
                materialization: {
                  receipt: {
                    supplier: otherAdoption,
                    representation: adoption,
                    payloadDigest: 'a'.repeat(64),
                  },
                  source: proof('y'),
                },
              }),
            ],
          },
        ],
      ]),
    ],
  ] as const)(
    '%s will not change: a ceiling stands for the output, and only a reply of this supplier (%s) is held to its output limit',
    async (reason, limit, answers) => {
      expect(await outputsOf(answers, { sources: [{ message: a1.id, call: Y }] })).toEqual([
        ceilingOf(a1, reason, limit),
      ])
    },
  )

  it('the ceiling of a reply below the output limit is the bytes of what it says and carries', async () => {
    const roomy = { ...context, output: { provided: '1000000', upstream: [] } }
    const unknown = new Map([[Y, { ok: [recordOf({ account: accountOf({ output: null }) })] }]])
    expect(
      await outputsOf(unknown, { sources: [{ message: a1.id, call: Y }] }, { context: roomy }),
    ).toEqual([ceilingOf(a1, 'output-unknown')])
  })

  it('a source whose receipt names another representation but the same supplier still gives its O', async () => {
    const answers = new Map([
      [
        Y,
        {
          ok: [
            recordOf({
              materialization: {
                receipt: {
                  supplier: adoption,
                  representation: otherAdoption,
                  payloadDigest: 'a'.repeat(64),
                },
                source: proof('y'),
              },
            }),
          ],
        },
      ],
    ])
    expect(await outputsOf(answers, { sources: [{ message: a1.id, call: Y }] })).toEqual([
      { message: a1.id, kind: 'known', outputTokens: '18' },
    ])
  })

  it('a source whose only accounted dispatch has no account is output-unknown', async () => {
    expect(
      await outputsOf(new Map([[Y, { ok: [recordOf({ account: null })] }]]), {
        sources: [{ message: a1.id, call: Y }],
      }),
    ).toEqual([ceilingOf(a1, 'output-unknown')])
  })
})

describe('acquire: reads, limits and all-or-nothing bindings', () => {
  const f = fixture()

  it('reads nothing on acquire, then each call a measurement needs once, with the access of the caller', async () => {
    const reads: Reads = []
    const family = stubFamily()
    const fixed = requestWith([user('u1'), assistantWithState('a2')])
    const lease = await acquire(
      { commands: stubStore(new Map(), reads), bindings: family.bindings },
      f.admit,
      {
        continues: X,
        sources: [
          { message: fixed.messages[0]!.id, call: X },
          { message: fixed.messages[1]!.id, call: Y },
        ],
      },
    )
    expect(reads).toEqual([])
    reportOf(await measureWith(lease, fixed))
    expect(reads.map(read => read.access)).toEqual([
      { principal: f.principal, tenant: f.tenant, call: X },
      { principal: f.principal, tenant: f.tenant, call: Y },
    ])
    reportOf(await measureWith(lease, fixed))
    expect(reads).toHaveLength(2)
    await lease.release()
  })

  it('tells of the entry the continued call left, on a hit and on a miss, from the one read of that call', async () => {
    const reads: Reads = []
    const sent = '2026-12-07T10:00:00.000Z'
    const plain = recordOf({ messages: ids(requestWith(two)) })
    const mark = { blocks: 1, digest: 'a'.repeat(64) }
    const marks = [{ at: 2, digest: 'b'.repeat(64), lifetime: '60' }]
    const prefix = {
      blocks: 2,
      whole: 'b'.repeat(64),
      tools: mark,
      system: mark,
      marks,
      bytes: '9',
    }
    const wire = { prefix, relation: { kind: 'first', why: 'declared' } }
    const { materialization } = plain
    const record = {
      ...plain,
      instants: { sent },
      materialization: { ...materialization, receipt: { ...materialization?.receipt, wire } },
    } as unknown as DispatchRecord
    const left = { alive: false, quietMs: 90_000 }
    const measuredOf = async (messages: readonly unknown[], lineage: PreparationLineage) => {
      const lease = await acquire(
        {
          commands: stubStore(new Map([[X, { ok: [record] }]]), reads),
          bindings: stubFamily().bindings,
          now: () => Date.parse(sent) + 90_000,
        },
        f.admit,
        lineage,
      )
      const measured = await measureWith(lease, requestWith(messages))
      await lease.release()
      if (!('ok' in measured)) throw new Error(JSON.stringify(measured))
      return measured.ok
    }
    const hit = await measuredOf(three, { continues: X })
    expect(hit).toMatchObject({ calibration: { anchor: { kind: 'hit' } }, continued: left })
    const miss = await measuredOf([user('u9')], { continues: X })
    expect(miss).toMatchObject({ calibration: { anchor: { kind: 'miss' } }, continued: left })
    expect(reads).toHaveLength(2)
    expect(await measuredOf(three, {})).not.toHaveProperty('continued')
    expect(reads).toHaveLength(2)
  })

  it('refuses more distinct calls than the configured limit, a doubled message and a bad identity', async () => {
    const family = stubFamily()
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: family.bindings,
      supplierOf,
      maxCitedCalls: 1,
    })
    const [m1, m2] = ids(requestWith(two))
    expect(
      await resources.acquire({
        ...f.admit,
        profile,
        lineage: { continues: X, sources: [{ message: m1!, call: Y }] },
      }),
    ).toEqual({ failure: { kind: 'invalid', field: 'lineage', reason: 'too-many-calls' } })
    expect(
      await resources.acquire({
        ...f.admit,
        profile,
        lineage: {
          sources: [
            { message: m1!, call: X },
            { message: m1!, call: X },
          ],
        },
      }),
    ).toEqual({
      failure: { kind: 'invalid', field: 'lineage.sources', reason: 'duplicate-message' },
    })
    const forged: PreparationLineage = JSON.parse(JSON.stringify({ continues: 'not-a-call' }))
    expect(await resources.acquire({ ...f.admit, profile, lineage: forged })).toEqual({
      failure: { kind: 'invalid', field: 'lineage.continues', reason: 'identity' },
    })
    expect(family.given).toEqual([])
    void m2
  })

  it('refuses a lineage of the wrong shape with a named invalid and acquires nothing', async () => {
    const family = stubFamily()
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: family.bindings,
      supplierOf,
      maxCitedCalls: 4,
    })
    const untyped = (text: string): PreparationLineage => JSON.parse(text)
    const cases: readonly (readonly [string, Readonly<{ field: string; reason: string }>])[] = [
      [
        `{"sources":[{"message":42,"call":"${X}"}]}`,
        { field: 'lineage.sources', reason: 'message-identity' },
      ],
      [`{"sources":[{"call":"${X}"}]}`, { field: 'lineage.sources', reason: 'message-identity' }],
      ['{"sources":42}', { field: 'lineage.sources', reason: 'shape' }],
      ['{"sources":null}', { field: 'lineage.sources', reason: 'shape' }],
      ['{"sources":[null]}', { field: 'lineage.sources', reason: 'shape' }],
      [
        `{"sources":[{"message":"${requestWith(two).messages[0]!.id}"}]}`,
        { field: 'lineage.sources', reason: 'call-identity' },
      ],
      ['"not-a-lineage"', { field: 'lineage', reason: 'shape' }],
      ['null', { field: 'lineage', reason: 'shape' }],
    ]
    for (const [text, expected] of cases)
      expect(await resources.acquire({ ...f.admit, profile, lineage: untyped(text) })).toEqual({
        failure: { kind: 'invalid', ...expected },
      })
    expect(family.given).toEqual([])
  })

  it('releases the bindings it acquired when a later supplier fails, and never forms a narrower profile', async () => {
    const family = stubFamily()
    family.acquireFailures = 0
    const wide: ModelProfile<'llm'> = {
      ...profile,
      definition: { ...profile.definition, suppliers: [profileSupplier, profileSupplier] },
    }
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: {
        acquire: async (supplier, signal) => {
          if (family.given.length === 1)
            return {
              failure: { kind: 'unavailable', dependency: 'stub-family', diagnostic: 'down' },
            }
          return family.bindings.acquire(supplier, signal)
        },
      },
      supplierOf,
      maxCitedCalls: 2,
    })
    expect(await resources.acquire({ ...f.admit, profile: wide })).toEqual({
      failure: { kind: 'unavailable', dependency: 'stub-family', diagnostic: 'down' },
    })
    expect(family.given).toHaveLength(1)
    expect(family.released).toBe(1)
  })

  it('gives back the bindings it acquired when the supplier port or the binding source throws; a store that throws fails the measurement', async () => {
    const wide: ModelProfile<'llm'> = {
      ...profile,
      definition: { ...profile.definition, suppliers: [profileSupplier, profileSupplier] },
    }
    const defect = new Error('program defect')
    const throwingSupplier = stubFamily()
    let ports = 0
    const second = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: throwingSupplier.bindings,
      supplierOf: input => {
        ports += 1
        if (ports === 2) throw defect
        return supplierOf(input)
      },
      maxCitedCalls: 2,
    })
    await expect(second.acquire({ ...f.admit, profile: wide })).rejects.toBe(defect)
    expect(throwingSupplier.given).toHaveLength(1)
    expect(throwingSupplier.released).toBe(1)

    const throwingSource = stubFamily()
    const source = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: {
        acquire: async (supplier, signal) => {
          if (throwingSource.given.length === 1) throw defect
          return throwingSource.bindings.acquire(supplier, signal)
        },
      },
      supplierOf,
      maxCitedCalls: 2,
    })
    await expect(source.acquire({ ...f.admit, profile: wide })).rejects.toBe(defect)
    expect(throwingSource.released).toBe(1)

    const throwingStore = stubFamily()
    const store = createModelPreparationResources<Principal>({
      commands: {
        dispatches: () => {
          throw defect
        },
      },
      bindings: throwingStore.bindings,
      supplierOf,
      maxCitedCalls: 2,
    })
    const held = unbox(await store.acquire({ ...f.admit, profile, lineage: { continues: X } }))
    await expect(measureWith(held, requestWith(two))).rejects.toBe(defect)
    expect(throwingStore.released).toBe(0)
    await held.release()
    expect(throwingStore.released).toBe(1)
  })

  it('returns the failure that stopped the acquire even when giving a binding back fails', async () => {
    const family = stubFamily()
    family.failRelease = true
    const wide: ModelProfile<'llm'> = {
      ...profile,
      definition: { ...profile.definition, suppliers: [profileSupplier, profileSupplier] },
    }
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: {
        acquire: async (supplier, signal) => {
          if (family.given.length === 1)
            return {
              failure: { kind: 'unavailable', dependency: 'stub-family', diagnostic: 'down' },
            }
          return family.bindings.acquire(supplier, signal)
        },
      },
      supplierOf,
      maxCitedCalls: 2,
    })
    expect(await resources.acquire({ ...f.admit, profile: wide })).toEqual({
      failure: { kind: 'unavailable', dependency: 'stub-family', diagnostic: 'down' },
    })
    expect(family.released).toBe(1)
  })

  it('refuses a supplier port that changes the route, and passes its own failure through', async () => {
    const family = stubFamily()
    const swapped = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: family.bindings,
      supplierOf: ({ supplier: declared }) => ({
        ok: { ...declared, model: 'another', credential: { layer: 'official' } },
      }),
      maxCitedCalls: 2,
    })
    expect(await swapped.acquire({ ...f.admit, profile })).toEqual({
      failure: { kind: 'invalid', field: 'supplier', reason: 'route-mismatch' },
    })
    const refused = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: family.bindings,
      supplierOf: () => ({ failure: { kind: 'denied', action: 'credential' } }),
      maxCitedCalls: 2,
    })
    expect(await refused.acquire({ ...f.admit, profile })).toEqual({
      failure: { kind: 'denied', action: 'credential' },
    })
    expect(family.given).toEqual([])
  })

  it('refuses options no lease could use', () => {
    const family = stubFamily()
    for (const maxCitedCalls of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() =>
        createModelPreparationResources<Principal>({
          commands: stubStore(new Map()),
          bindings: family.bindings,
          supplierOf,
          maxCitedCalls,
        }),
      ).toThrow(RangeError)
  })
})

describe('release', () => {
  const f = fixture()

  it('is idempotent, releases each binding once, and a lineage meter answers unavailable afterwards', async () => {
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map()), bindings: family.bindings },
      f.admit,
      { continues: X },
    )
    const first = lease.release()
    const second = lease.release()
    expect(second).toBe(first)
    expect(await first).toEqual({})
    expect(family.released).toBe(1)
    expect(await measureWith(lease, requestWith(two))).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-preparation',
        diagnostic: 'preparation-lease-released',
      },
    })
    expect(family.calibrations).toEqual([])
  })

  it('a meter of a lease without a lineage answers unavailable after release as well', async () => {
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map()), bindings: family.bindings },
      f.admit,
    )
    const input = inputWith(lease, requestWith(two))
    expect('ok' in (await lease.bindings[0].meter.measure(input))).toBe(true)
    expect(await lease.release()).toEqual({})
    expect(await lease.bindings[0].meter.measure(input)).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-preparation',
        diagnostic: 'preparation-lease-released',
      },
    })
    expect(family.calibrations).toHaveLength(1)
  })

  it('reports a failed release hook as a value that names the resource provider', async () => {
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map()), bindings: family.bindings },
      f.admit,
    )
    family.failRelease = true
    expect(await lease.release()).toEqual({
      failure: { kind: 'unavailable', dependency: adoption.owner, diagnostic: 'release-failed' },
    })
    expect(await lease.release()).toEqual({
      failure: { kind: 'unavailable', dependency: adoption.owner, diagnostic: 'release-failed' },
    })
    expect(family.released).toBe(1)
  })
})

type UsageItem = NonNullable<DispatchRecord['account']>['usage'][number]

function accountWith(name: string, item: UsageItem | null): NonNullable<DispatchRecord['account']> {
  const account = accountOf()
  return {
    ...account,
    usage: account.usage.flatMap(entry =>
      entry.name !== name ? [entry] : item === null ? [] : [item],
    ),
  }
}

const changed = (field: keyof typeof adoption) => ({
  ...adoption,
  [field]: `${adoption[field]}-other`,
})
const FIELDS = ['owner', 'name', 'revision', 'digest'] as const

const NOT_A_COUNT: readonly (readonly [string, UsageItem | null])[] = [
  ['absent', null],
  ['provisional', { name: 'x', state: 'provisional', lexeme: '18', unit: 'token' }],
  [
    'a lexeme with a leading non-digit',
    { name: 'x', state: 'known', lexeme: 'x18', unit: 'token' },
  ],
  [
    'a lexeme with a trailing non-digit',
    { name: 'x', state: 'known', lexeme: '18x', unit: 'token' },
  ],
]

describe('anchor boundaries', () => {
  const f = fixture()
  const current = requestWith(three)
  const prefix = ids(requestWith(two))

  async function anchorOf(record: DispatchRecord) {
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map([[X, { ok: [record] }]])), bindings: family.bindings },
      f.admit,
      { continues: X },
    )
    const report = reportOf(await measureWith(lease, current))
    await lease.release()
    return { report, handed: family.calibrations[0]?.anchor }
  }

  const receiptWith = (receipt: Partial<MaterializationReceipt>) => ({
    receipt: {
      supplier: adoption,
      representation: adoption,
      payloadDigest: 'a'.repeat(64),
      ...receipt,
    },
    source: proof('x'),
  })

  it.each(FIELDS)('supplier-changed: the receipt supplier differs only in its %s', async field => {
    expect(
      await anchorOf(
        recordOf({
          messages: prefix,
          materialization: receiptWith({ supplier: changed(field) }),
        }),
      ),
    ).toEqual({ report: { anchor: { kind: 'miss', reason: 'supplier-changed' } }, handed: null })
  })

  it.each(FIELDS)(
    'representation-changed: the receipt representation differs only in its %s',
    async field => {
      expect(
        await anchorOf(
          recordOf({
            messages: prefix,
            materialization: receiptWith({ representation: changed(field) }),
          }),
        ),
      ).toEqual({
        report: { anchor: { kind: 'miss', reason: 'representation-changed' } },
        handed: null,
      })
    },
  )

  it('supplier-changed: the dispatch has no receipt', async () => {
    expect(await anchorOf(recordOf({ messages: prefix, materialization: null }))).toEqual({
      report: { anchor: { kind: 'miss', reason: 'supplier-changed' } },
      handed: null,
    })
  })

  it.each(NOT_A_COUNT)('usage-unknown: the input count is %s', async (_name, item) => {
    const account = accountWith('input', item === null ? null : { ...item, name: 'input' })
    expect(await anchorOf(recordOf({ messages: prefix, account }))).toEqual({
      report: { anchor: { kind: 'miss', reason: 'usage-unknown' } },
      handed: null,
    })
  })

  it('a hit hands over the sum of the three known input counts', async () => {
    expect(await anchorOf(recordOf({ messages: prefix }))).toEqual({
      report: { anchor: { kind: 'hit' } },
      handed: { covered: prefix, inputTotal: '123' },
    })
  })
})

describe('source boundaries', () => {
  const f = fixture()
  const history = requestWith([user('u1'), assistantWithState('a1'), user('u2')])
  const a1 = history.messages[1]?.id
  if (a1 === undefined) throw new Error('fixture')

  const outputOf = async (record: DispatchRecord) => {
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map([[Y, { ok: [record] }]])), bindings: family.bindings },
      f.admit,
      { sources: [{ message: a1, call: Y }] },
    )
    reportOf(await measureWith(lease, history))
    await lease.release()
    return family.calibrations[0]?.outputs
  }

  it('supplier-changed: the source dispatch has no receipt', async () => {
    expect(await outputOf(recordOf({ materialization: null }))).toEqual([
      ceilingOf(history.messages[1], 'supplier-changed'),
    ])
  })

  it.each(FIELDS)('supplier-changed: the receipt supplier differs only in its %s', async field => {
    expect(
      await outputOf(
        recordOf({
          materialization: {
            receipt: {
              supplier: changed(field),
              representation: adoption,
              payloadDigest: 'a'.repeat(64),
            },
            source: proof('y'),
          },
        }),
      ),
    ).toEqual([ceilingOf(history.messages[1], 'supplier-changed')])
  })

  it.each(NOT_A_COUNT)('output-unknown: the output count is %s', async (_name, item) => {
    const account = accountWith('output', item === null ? null : { ...item, name: 'output' })
    expect(await outputOf(recordOf({ account }))).toEqual([
      ceilingOf(history.messages[1], 'output-unknown', OUTPUT_LIMIT),
    ])
  })

  it('an unknown reasoning count does not withhold a known output', async () => {
    expect(await outputOf(recordOf({ account: accountOf({ reasoning: null }) }))).toEqual([
      { message: a1, kind: 'known', outputTokens: '18' },
    ])
  })

  it('a reasoning count equal to the output count is within it', async () => {
    expect(
      await outputOf(recordOf({ account: accountOf({ output: '11', reasoning: '11' }) })),
    ).toEqual([{ message: a1, kind: 'known', outputTokens: '11' }])
  })

  it('needs no source for an assistant message without replay', async () => {
    const plain = {
      id: `msg_${'p1'.padEnd(22, '0')}`,
      role: 'assistant',
      blocks: [textBlock('t-p1', 'answer')],
    }
    const fixed = requestWith([user('u1'), plain, assistantWithState('a2'), user('u2')])
    const family = stubFamily()
    const lease = await acquire(
      { commands: stubStore(new Map()), bindings: family.bindings },
      f.admit,
      { continues: X },
    )
    reportOf(await measureWith(lease, fixed))
    await lease.release()
    expect(family.calibrations[0]?.outputs).toEqual([
      ceilingOf(fixed.messages[2], 'source-missing'),
    ])
  })
})

describe('lineage boundaries', () => {
  const f = fixture()
  const [m1, m2] = ids(requestWith(two))
  if (m1 === undefined || m2 === undefined) throw new Error('fixture')

  it.each([
    ['no member', {}],
    ['an empty list of sources', { sources: [] }],
  ] as const)(
    'a lineage with %s is no lineage: the meter answers as the family meter, and nothing is read',
    async (_name, lineage) => {
      const reads: Reads = []
      const family = stubFamily()
      const lease = await acquire(
        { commands: stubStore(new Map(), reads), bindings: family.bindings },
        f.admit,
        lineage,
      )
      expect(reportOf(await measureWith(lease, requestWith(two)))).toBeUndefined()
      expect(reads).toEqual([])
      await lease.release()
    },
  )

  it('a lineage of sources only reads exactly the source of each message that carries state', async () => {
    const reads: Reads = []
    const family = stubFamily()
    const fixed = requestWith([user('u1'), assistantWithState('a2')])
    const lease = await acquire(
      { commands: stubStore(new Map(), reads), bindings: family.bindings },
      f.admit,
      {
        sources: [
          { message: fixed.messages[0]!.id, call: X },
          { message: fixed.messages[1]!.id, call: Y },
        ],
      },
    )
    reportOf(await measureWith(lease, fixed))
    expect(reads.map(read => read.access.call)).toEqual([Y])
    await lease.release()
  })

  it('accepts exactly as many distinct calls as the configured limit', async () => {
    const family = stubFamily()
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: family.bindings,
      supplierOf,
      maxCitedCalls: 2,
    })
    const acquired = await resources.acquire({
      ...f.admit,
      profile,
      lineage: {
        continues: X,
        sources: [
          { message: m1, call: Y },
          { message: m2, call: X },
        ],
      },
    })
    expect('ok' in acquired).toBe(true)
    const lease = unbox(acquired)
    expect(lease.bindings).toHaveLength(profile.definition.suppliers.length)
    expect(await lease.release()).toEqual({})
  })

  it('refuses a message identity that is a string but no message identity', async () => {
    const family = stubFamily()
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: family.bindings,
      supplierOf,
      maxCitedCalls: 2,
    })
    const untyped: PreparationLineage = JSON.parse(
      JSON.stringify({ sources: [{ message: 'not-a-message', call: X }] }),
    )
    expect(await resources.acquire({ ...f.admit, profile, lineage: untyped })).toEqual({
      failure: { kind: 'invalid', field: 'lineage.sources', reason: 'message-identity' },
    })
    expect(family.given).toEqual([])
  })
})

describe('options and routes', () => {
  const f = fixture()

  it.each([
    ['not an object', null, /options must be an object/u],
    ['a string', 'options', /options must be an object/u],
    ['without commands', { commands: undefined }, /options\.commands/u],
    ['with commands that cannot read dispatches', { commands: {} }, /options\.commands/u],
    ['without bindings', { bindings: undefined }, /options\.bindings/u],
    ['with bindings that cannot acquire', { bindings: { acquire: 'no' } }, /options\.bindings/u],
    ['with a supplier port that is no function', { supplierOf: {} }, /options\.supplierOf/u],
    ['with a limit of zero', { maxCitedCalls: 0 }, /options\.maxCitedCalls/u],
  ] as const)(
    'throws a RangeError that names the option for options %s',
    (_name, change, message) => {
      const family = stubFamily()
      const valid = {
        commands: stubStore(new Map()),
        bindings: family.bindings,
        supplierOf,
        maxCitedCalls: 2,
      }
      const options: ModelPreparationOptions<Principal> =
        change === null || typeof change === 'string'
          ? JSON.parse(JSON.stringify(change))
          : { ...valid, ...change }
      expect(() => createModelPreparationResources<Principal>(options)).toThrow(RangeError)
      expect(() => createModelPreparationResources<Principal>(options)).toThrow(message)
    },
  )

  it.each([
    ...FIELDS.map(field => [`adoption ${field}`, { adoption: changed(field) }] as const),
    ['provider', { provider: providerName('elsewhere.invalid') }] as const,
    ['model', { model: 'another' }] as const,
  ])('refuses a supplier port that changes the %s of the route', async (_name, change) => {
    const family = stubFamily()
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      bindings: family.bindings,
      supplierOf: ({ supplier: declared }) => ({
        ok: { ...declared, ...change, credential: { layer: 'official' } },
      }),
      maxCitedCalls: 2,
    })
    expect(await resources.acquire({ ...f.admit, profile })).toEqual({
      failure: { kind: 'invalid', field: 'supplier', reason: 'route-mismatch' },
    })
    expect(family.given).toEqual([])
  })

  it('passes the failure of the family meter through a lineage meter unchanged', async () => {
    const family = stubFamily()
    const failure = { kind: 'unavailable', dependency: 'tokenizer', diagnostic: 'down' } as const
    const failing: PreparationBindingSource = {
      acquire: async (supplier, signal) => {
        const bound = await family.bindings.acquire(supplier, signal)
        if (!('ok' in bound)) return bound
        return {
          ok: {
            ...bound.ok,
            meter: { ...bound.ok.meter, measureCalibrated: async () => ({ failure }) },
          },
        }
      },
    }
    const lease = await acquire(
      {
        commands: stubStore(
          new Map([[X, { ok: [recordOf({ messages: ids(requestWith(two)) })] }]]),
        ),
        bindings: failing,
      },
      f.admit,
      { continues: X },
    )
    expect(await measureWith(lease, requestWith(three))).toEqual({ failure })
    await lease.release()
  })
})

describe('asynchronous preparation release', () => {
  it('owns the full supplier list before the first binding waits', async () => {
    const f = fixture()
    const family = stubFamily()
    const gate = Promise.withResolvers<void>()
    const suppliers: [typeof profileSupplier, ...(typeof profileSupplier)[]] = [
      { ...profileSupplier, model: 'first' },
      { ...profileSupplier, model: 'second' },
    ]
    const bound: string[] = []
    const resources = createModelPreparationResources<Principal>({
      commands: stubStore(new Map()),
      maxCitedCalls: 8,
      supplierOf,
      bindings: {
        async acquire(supplier, signal) {
          bound.push(supplier.model)
          if (supplier.model === 'first') await gate.promise
          return family.bindings.acquire(supplier, signal)
        },
      },
    })
    const changing = { ...profile, definition: { ...profile.definition, suppliers } }
    const pending = resources.acquire({ ...f.admit, profile: changing })
    changing.definition.suppliers.pop()
    gate.resolve()
    const lease = unbox(await pending)
    expect(bound).toEqual(['first', 'second'])
    expect(lease.bindings).toHaveLength(2)
    await lease.release()
  })

  it.each([undefined, { continues: X }])(
    'aborts and drains a pending measurement before release completes (%j)',
    async lineage => {
      const family = stubFamily()
      const pending = Promise.withResolvers<Awaited<ReturnType<ModelInputMeter['measure']>>>()
      const signals: AbortSignal[] = []
      const events: string[] = []
      const lease = await acquire(
        {
          commands: stubStore(new Map()),
          bindings: {
            async acquire(supplier, signal) {
              signals.push(signal)
              const bound = await family.bindings.acquire(supplier, signal)
              if (!('ok' in bound)) return bound
              return {
                ok: {
                  ...bound.ok,
                  meter: {
                    basis,
                    measure: () => pending.promise,
                    measureCalibrated: () => pending.promise,
                  },
                  async release() {
                    events.push('binding-release')
                    await bound.ok.release()
                  },
                },
              }
            },
          },
        },
        fixture().admit,
        lineage,
      )
      const input = inputWith(lease, requestWith(two))
      const measurement = lease.bindings[0].meter.measure(input)
      let finished = false
      const released = lease.release().then(result => {
        finished = true
        return result
      })
      expect(signals[0]?.aborted).toBe(true)
      await Promise.resolve()
      expect(finished).toBe(false)
      expect(events).toEqual([])
      const unavailable = {
        failure: {
          kind: 'unavailable',
          dependency: 'model-preparation',
          diagnostic: 'preparation-lease-released',
        },
      }
      expect(await lease.bindings[0].meter.measure(input)).toEqual(unavailable)
      pending.resolve({
        ok: { kind: 'complete', inputDigest: 'late', checks: [], counting: [basis] },
      })
      expect(await measurement).toEqual(unavailable)
      expect(await released).toEqual({})
      expect(events).toEqual(['binding-release'])
      expect(family.released).toBe(1)
    },
    5000,
  )
})

it('keeps release idempotent when an abort listener releases the same lease again', async () => {
  const family = stubFamily()
  const signals: AbortSignal[] = []
  const lease = await acquire(
    {
      commands: stubStore(new Map()),
      bindings: {
        acquire(supplier, signal) {
          signals.push(signal)
          return family.bindings.acquire(supplier, signal)
        },
      },
    },
    fixture().admit,
  )
  const reentered: Promise<Awaited<ReturnType<ModelPreparationLease['release']>>>[] = []
  signals[0]?.addEventListener(
    'abort',
    () => {
      reentered.push(lease.release())
    },
    { once: true },
  )
  const release = lease.release()
  expect(reentered).toEqual([release])
  expect(reentered[0]).toBe(release)
  expect(await release).toEqual({})
  expect(family.released).toBe(1)
})

function calibratorBindings(shrank: boolean): PreparationBindingSource {
  const stateful = (message: AssembledModelInput['messages'][number]) =>
    message.role === 'assistant' && message.replay !== undefined && message.replay.at.length > 0
  const meter: CalibratedInputMeter = {
    basis,
    measure: async input => await meter.measureCalibrated(input, { anchor: null, outputs: [] }),
    measureCalibrated: async (input, calibration) => {
      const all = input.assembled.messages.filter(stateful).map(message => message.id)
      const covered = new Set(calibration.anchor?.covered ?? [])
      const sum = (messages: readonly string[]): Outcome<bigint, TransportFailure> => {
        let total = 0n
        for (const message of messages) {
          const entry = calibration.outputs.find(output => output.message === message)
          if (entry === undefined || entry.kind === 'withheld') {
            const diagnostic = entry?.reason ?? 'reasoning-not-countable'
            return { failure: { kind: 'unavailable', dependency: 'calibrator', diagnostic } }
          }
          total += BigInt(entry.outputTokens)
        }
        return { ok: total }
      }
      const budget = (
        total: bigint,
        anchor: RequestBudget['calibration'],
      ): Outcome<RequestBudget, TransportFailure> => ({
        ok: {
          kind: 'complete',
          inputDigest: `outputs:${total}`,
          checks: [],
          counting: [basis],
          ...(anchor === undefined ? {} : { calibration: anchor }),
        },
      })
      if (calibration.anchor !== null) {
        const fresh = sum(all.filter(message => !covered.has(message)))
        if (!('ok' in fresh)) return fresh
        if (!shrank) return budget(fresh.ok, { anchor: { kind: 'hit' } })
      }
      const full = sum(all)
      if (!('ok' in full)) return full
      return budget(
        full.ok,
        calibration.anchor === null
          ? undefined
          : { anchor: { kind: 'miss', reason: 'continuation-shrank' } },
      )
    },
  }
  return {
    async acquire(supplier) {
      return {
        ok: {
          supplier,
          rules: {
            plan: ({ assembled }) => ({
              ok: {
                parameters: [],
                representation: {
                  kind: 'materialized',
                  adoption,
                  tokenInput: { kind: 'null' },
                  media: [],
                  requestBytes: '0',
                  units: assembled.messages.map(message => message.id),
                },
              },
            }),
          },
          meter,
          release: async () => undefined,
        },
      }
    },
  }
}

function randomOf(seed: number): () => number {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0
    state = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0
    return (state ^= state >>> 15) >>> 0
  }
}

describe('reading on demand measures what reading every cited call measured', () => {
  const f = fixture()
  const CALLS = [callId('c0'), callId('c1'), callId('c2'), callId('c3')]

  async function caseOf(seed: number) {
    const next = randomOf(seed)
    const pick = <T>(items: readonly T[]): T => items[next() % items.length] as T
    const count = 1 + (next() % 6)
    const fixed = requestWith(
      Array.from({ length: count }, (_, index) =>
        next() % 2 === 0 ? user(`s${seed}u${index}`) : assistantWithState(`s${seed}a${index}`),
      ),
    )
    const messages = ids(fixed)
    const answers = new Map<ModelCallId, Outcome<readonly DispatchRecord[], ModelFailure>>()
    const shapes: string[] = []
    for (const call of CALLS) {
      const shape = next() % 8
      const cut = next() % 3 === 0 ? next() % (messages.length + 1) : messages.length - 1
      const prefix = messages.slice(0, Math.max(cut, 0))
      const output = next() % 8 === 0 ? null : String(next() % 40)
      const reasoning = next() % 6 === 0 ? '99' : String(next() % (Number(output ?? '0') + 1))
      const account = accountOf({ output, reasoning })
      shapes.push(`${shape}:${prefix.length}:${output}:${reasoning}`)
      if (shape <= 3) answers.set(call, { ok: [recordOf({ messages: prefix, account })] })
      if (shape === 4) answers.set(call, { ok: [recordOf({ messages: [...messages].reverse() })] })
      if (shape === 5) answers.set(call, { ok: [recordOf(), recordOf({ dispatch: 'mdisp_y' })] })
      if (shape === 6) answers.set(call, { failure: { kind: 'denied', action: 'account' } })
      if (shape === 7)
        answers.set(call, {
          failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'down' },
        })
    }
    const continues = next() % 4 === 0 ? undefined : pick(CALLS)
    const sources = messages.flatMap(message =>
      next() % 5 === 0 ? [] : [{ message, call: pick(CALLS) }],
    )
    const shrank = next() % 4 === 0
    const lineage = { ...(continues === undefined ? {} : { continues }), sources }
    const reads: Reads = []
    const lease = await acquire(
      { commands: stubStore(answers, reads), bindings: calibratorBindings(shrank) },
      f.admit,
      lineage,
    )
    const measured = await measureWith(lease, fixed)
    await lease.release()
    const input = JSON.stringify({
      roles: fixed.messages.map(m => m.role),
      shapes,
      lineage,
      shrank,
    })
    return { measured, input, reads: reads.length }
  }

  it('gives the same measurement, field by field, over three hundred random requests', async () => {
    const lines: string[] = []
    const inputs = new Set<string>()
    const outcomes = new Map<string, number>()
    for (let seed = 1; seed <= 300; seed++) {
      const { measured, input } = await caseOf(seed)
      inputs.add(input)
      const outcome =
        'ok' in measured ? JSON.stringify(measured.ok.calibration?.anchor ?? 'none') : 'failure'
      outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1)
      lines.push(`${seed} ${JSON.stringify(measured)}`)
    }
    console.log(`distinct inputs ${inputs.size}; outcomes ${JSON.stringify([...outcomes])}`)
    expect(inputs.size).toBeGreaterThan(250)
    expect(outcomes.get('{"kind":"hit"}')).toBeGreaterThan(30)
    expect(outcomes.get('{"kind":"miss","reason":"continuation-shrank"}')).toBeGreaterThan(10)
    expect(outcomes.get('failure')).toBeGreaterThan(30)
    await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(
      './fixtures/preparation-on-demand.txt',
    )
  })
})

it('reads the anchor and nothing it covers when the anchor covers every stateful message', async () => {
  const f = fixture()
  const fixed = requestWith([
    user('b1'),
    assistantWithState('b2'),
    user('b3'),
    assistantWithState('b4'),
    user('b5'),
    assistantWithState('b6'),
    user('b7'),
  ])
  const messages = ids(fixed)
  const sourced = [callId('d1'), callId('d2'), callId('d3')]
  const answers = new Map<ModelCallId, Outcome<readonly DispatchRecord[], ModelFailure>>([
    [X, { ok: [recordOf({ messages: messages.slice(0, -1) })] }],
    ...sourced.map(call => [call, { ok: [recordOf()] }] as const),
  ])
  const reads: Reads = []
  const lease = await acquire(
    { commands: stubStore(answers, reads), bindings: calibratorBindings(false) },
    f.admit,
    {
      continues: X,
      sources: [1, 3, 5].map((index, at) => ({ message: messages[index]!, call: sourced[at]! })),
    },
  )
  const measured = await measureWith(lease, fixed)
  await lease.release()
  expect(reportOf(measured)).toEqual({ anchor: { kind: 'hit' } })
  expect(reads.map(read => read.access.call)).toEqual([X])
})

it('reads the covered sources once more, and nothing else, when the anchored measurement shrank', async () => {
  const f = fixture()
  const fixed = requestWith([
    user('c1'),
    assistantWithState('c2'),
    user('c3'),
    assistantWithState('c4'),
    user('c5'),
  ])
  const messages = ids(fixed)
  const covering = callId('cov')
  const fresh = callId('fresh')
  const answers = new Map<ModelCallId, Outcome<readonly DispatchRecord[], ModelFailure>>([
    [X, { ok: [recordOf({ messages: messages.slice(0, 3) })] }],
    [covering, { ok: [recordOf()] }],
    [fresh, { ok: [recordOf()] }],
  ])
  const reads: Reads = []
  const lease = await acquire(
    { commands: stubStore(answers, reads), bindings: calibratorBindings(true) },
    f.admit,
    {
      continues: X,
      sources: [
        { message: messages[1]!, call: covering },
        { message: messages[3]!, call: fresh },
      ],
    },
  )
  const measured = await measureWith(lease, fixed)
  await lease.release()
  expect(reportOf(measured)).toEqual({ anchor: { kind: 'miss', reason: 'continuation-shrank' } })
  expect(reads.map(read => read.access.call)).toEqual([X, fresh, covering])
})

it('does not read the covered sources again when the anchored measurement hit', async () => {
  const f = fixture()
  const fixed = requestWith([
    user('h1'),
    assistantWithState('h2'),
    user('h3'),
    assistantWithState('h4'),
  ])
  const messages = ids(fixed)
  const covering = callId('hcov')
  const fresh = callId('hfresh')
  const answers = new Map<ModelCallId, Outcome<readonly DispatchRecord[], ModelFailure>>([
    [X, { ok: [recordOf({ messages: messages.slice(0, 2) })] }],
    [covering, { ok: [recordOf()] }],
    [fresh, { ok: [recordOf()] }],
  ])
  const reads: Reads = []
  const family = calibratorBindings(false)
  const lease = await acquire({ commands: stubStore(answers, reads), bindings: family }, f.admit, {
    continues: X,
    sources: [
      { message: messages[1]!, call: covering },
      { message: messages[3]!, call: fresh },
    ],
  })
  expect(reportOf(await measureWith(lease, fixed))).toEqual({ anchor: { kind: 'hit' } })
  await lease.release()
  expect(reads.map(read => read.access.call)).toEqual([X, fresh])
})
