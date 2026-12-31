import { describe, expect, it } from 'vitest'
import { sortedJsonText } from '@omne-harness/pi-ai-transport/testing'
import { getEncoding } from 'js-tiktoken'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { createModelPreparationResources } from '@omne-harness/model'
import {
  decodeDispatchId,
  decodeModelCallId,
  decodeModelOperationId,
  type DispatchRecord,
  type LlmModelRequest,
  type MeterRepresentation,
  type ModelCallId,
  type ModelFailure,
  type ModelInputMeter,
  type ModelPreparationLease,
  type PreparationLineage,
  type RequestBudget,
} from '@omne-harness/model-contract'
import { messagesWitness, type ModelTextTokenizer } from '@omne-harness/model-contract/provider'
import { createScriptedConformanceSubject } from '@omne-harness/model-contract/testing'
import type { Outcome } from '@omne-harness/operation-result'
import { composeFamilies } from '@omne-harness/pi-ai-transport'
import { openAiTokenizerResources, type OpenAiRecord } from '@omne-harness/pi-ai-openai'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import { ANCHORED_METHOD, createOpenAiMeter } from '../src/meter.ts'
import {
  assembledOf,
  bindingOf,
  callBlock,
  CONFIG,
  FAMILY,
  fixedRequest,
  LAB_FAMILY,
  imageBlock,
  message,
  officialProfile,
  ownerOf,
  resultBlock,
  stateBlock,
  supplierOf,
  textBlock,
  tree,
  type RequestParts,
} from './support/openai.ts'
import { LAB_CHAT as LAB, LAB_OWNER, LAB_RESPONSES, LAB_SCOPE } from './support/lab.ts'

const o200k = getEncoding('o200k_base')
const count = (json: JsonValue): bigint => BigInt(o200k.encode(sortedJsonText(json), [], []).length)
const ceil10 = (amount: bigint): bigint => (amount * 10n + 99n) / 100n

function unbox<T>(outcome: { ok: T } | { failure: unknown }): T {
  if ('ok' in outcome) return outcome.ok
  throw new Error(`fixture failure: ${JSON.stringify(outcome.failure)}`)
}

const subject = createScriptedConformanceSubject()
const access = { principal: subject.principal, tenant: subject.tenant }

const X = unbox(decodeModelCallId('mcall_continued'))
const Y = unbox(decodeModelCallId('mcall_source'))
// The output count the source of the reasoning turn would have told, had it told one.
const TOLD = 18n
const PAYLOAD = tree(
  JSON.stringify({
    type: 'reasoning.encrypted',
    format: 'openai-responses-v1',
    data: 'fixture-only-ciphertext',
  }),
)

const u1 = message('u1', 'user', [textBlock('b1', 'hello there')])
const a1 = message('a1', 'assistant', [textBlock('t1', 'Visible answer.')])
const a1Reasoning = message(
  'a1',
  'assistant',
  [textBlock('t1', 'Visible answer.'), stateBlock('s1', PAYLOAD)],
  { replay: { scope: LAB_SCOPE, format: 'openai-responses-v1', at: [1] } },
)
const u2 = message('u2', 'user', [textBlock('b2', 'and then?')])
const SYSTEM = [textBlock('s0', 'Answer briefly.')]

const previous: RequestParts = { system: SYSTEM, messages: [u1, a1] }
const current: RequestParts = { system: SYSTEM, messages: [u1, a1, u2] }
const currentWithReasoning: RequestParts = { system: SYSTEM, messages: [u1, a1Reasoning, u2] }

const ids = (record: OpenAiRecord, parts: RequestParts) =>
  fixedRequest(record, parts).messages.map(item => item.id)

type Counts = Readonly<{
  input?: string | null
  output?: string | null
  cacheRead?: string | null
  cacheWrite?: string | null
  reasoning?: string | null
}>

function counted(name: string, lexeme: string | null) {
  return lexeme === null
    ? ({ name, state: 'unknown', unit: 'token' } as const)
    : ({ name, state: 'known', lexeme, unit: 'token' } as const)
}

function accountOf(counts: Counts = {}): NonNullable<DispatchRecord['account']> {
  return {
    subject: { kind: 'model_call', id: X },
    receipt: 'received',
    usage: [
      counted('input', counts.input === undefined ? '400' : counts.input),
      counted('output', counts.output === undefined ? '18' : counts.output),
      counted('cache-read', counts.cacheRead === undefined ? '0' : counts.cacheRead),
      counted('cache-write', counts.cacheWrite === undefined ? '0' : counts.cacheWrite),
      counted('reasoning', counts.reasoning === undefined ? '11' : counts.reasoning),
    ],
    cost: [],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'openrouter/OpenAI',
    duration: { state: 'unknown' },
    revision: '1',
  }
}

function recordOf(
  record: OpenAiRecord,
  overrides: Omit<Partial<DispatchRecord>, 'dispatch' | 'messages'> &
    Readonly<{ dispatch?: string; messages?: Parameters<typeof messagesWitness>[0] }> = {},
): DispatchRecord {
  const { dispatch, messages, ...rest } = overrides
  return {
    ...(messages === undefined ? {} : { messages: messagesWitness(messages) }),
    dispatch: unbox(decodeDispatchId(dispatch ?? 'mdisp_x')),
    supplier: supplierOf(record),
    intent: unbox(decodeModelOperationId('mop_intent')),
    send: 'started',
    firstContent: 'observed',
    terminal: { kind: 'completed', reason: 'stop' },
    account: accountOf(),
    materialization: {
      receipt: {
        supplier: supplierOf(record).adoption,
        representation: componentAdoption(ownerOf(record), record, 'representation'),
        payloadDigest: 'a'.repeat(64),
      },
      source: { owner: 'materializer', record: 'x', revision: '1', digest: '1'.repeat(64) },
    },
    ...rest,
  }
}

type Answers = ReadonlyMap<ModelCallId, Outcome<readonly DispatchRecord[], ModelFailure>>

const NOT_FOUND: Outcome<never, ModelFailure> = {
  failure: { kind: 'invalid', field: 'call', reason: 'not-found' },
}

async function leaseOf(
  record: OpenAiRecord,
  answers: Answers,
  lineage?: PreparationLineage,
): Promise<ModelPreparationLease> {
  const resources = createModelPreparationResources<typeof subject.principal>({
    commands: {
      dispatches: input => Promise.resolve(answers.get(input.call) ?? NOT_FOUND),
    },
    bindings: composeFamilies([FAMILY, LAB_FAMILY]),
    supplierOf: ({ supplier }) => ({
      ok: {
        adoption: supplier.adoption,
        provider: supplier.provider,
        model: supplier.model,
        credential: { layer: 'official' },
      },
    }),
    maxCitedCalls: 8,
  })
  const profile = officialProfile(record)
  return unbox(
    await resources.acquire(
      lineage === undefined ? { ...access, profile } : { ...access, profile, lineage },
    ),
  )
}

type Measured = Awaited<ReturnType<ModelInputMeter['measure']>>

async function measureOn(
  lease: ModelPreparationLease,
  record: OpenAiRecord,
  parts: RequestParts,
  change: (representation: MeterRepresentation) => MeterRepresentation = value => value,
): Promise<
  Readonly<{
    measured: Measured
    representation: MeterRepresentation
    request: LlmModelRequest
  }>
> {
  const [binding] = lease.bindings
  const profile = officialProfile(record)
  const request = fixedRequest(record, parts)
  const planned = binding.rules.plan({
    profile,
    supplier: binding.supplier,
    assembled: assembledOf(request),
  })
  if (!('ok' in planned)) throw new Error(`plan: ${JSON.stringify(planned.failure)}`)
  const representation = change(planned.ok.representation)
  return {
    measured: await binding.meter.measure({
      profile: profile.adoption,
      supplier: profile.definition.suppliers[0],
      context: profile.definition.context,
      limits: profile.definition.limits,
      assembled: assembledOf(request),
      parameters: planned.ok.parameters,
      representation,
    }),
    representation,
    request,
  }
}

function budgetOf(measured: Measured): RequestBudget {
  if (!('ok' in measured)) throw new Error(`measure: ${JSON.stringify(measured.failure)}`)
  return measured.ok
}

function inputCheckOf(budget: RequestBudget) {
  const check = budget.checks.find(item => item.metric === 'input-tokens')
  if (check === undefined || check.measurement.kind !== 'estimate') throw new Error('input check')
  return check.measurement
}

function unitsOf(tokenInput: JsonValue): readonly JsonValue[] {
  if (tokenInput.kind !== 'object') throw new Error('object token input')
  const messages = tokenInput.entries.find(entry => entry.key === 'messages')?.value
  if (messages?.kind !== 'array') throw new Error('messages array')
  return messages.items
}

function envelope(tokenInput: JsonValue, items: readonly JsonValue[]): JsonValue {
  if (tokenInput.kind !== 'object') throw new Error('object token input')
  return {
    kind: 'object',
    entries: tokenInput.entries.flatMap(entry => {
      if (entry.key === 'messages') return [{ key: entry.key, value: { kind: 'array', items } }]
      if (entry.key === 'tools' || entry.key === 'tool_choice') return []
      return [entry]
    }),
  }
}

function withoutUnit(tokenInput: JsonValue, index: number): JsonValue {
  if (tokenInput.kind !== 'object') throw new Error('object token input')
  const items = unitsOf(tokenInput).filter((_, position) => position !== index)
  return {
    kind: 'object',
    entries: tokenInput.entries.map(entry =>
      entry.key === 'messages' ? { key: entry.key, value: { kind: 'array', items } } : entry,
    ),
  }
}

const anchored = (record: OpenAiRecord) => ({
  ...componentAdoption(ownerOf(record), record, 'meter'),
})

describe('the units side table of the representation', () => {
  it('names the message of every unit, including the dropped tool_internal and the merged tool images', async () => {
    const binding = await bindingOf(LAB_RESPONSES)
    const parts: RequestParts = {
      system: SYSTEM,
      messages: [
        u1,
        message('a2', 'assistant', [callBlock('c1', 'call_1')]),
        message('i1', 'tool_internal', [textBlock('b9', 'internal note')]),
        message('t1', 'tool', [
          resultBlock('r1', 'call_1'),
          textBlock('b3', 'done'),
          imageBlock('i2'),
        ]),
        u2,
      ],
    }
    const request = fixedRequest(LAB_RESPONSES, parts)
    const planned = unbox(
      binding.rules.plan({
        profile: officialProfile(LAB_RESPONSES),
        supplier: supplierOf(LAB_RESPONSES),
        assembled: assembledOf(request),
      }),
    )
    const [mu1, , , mt1, mu2] = request.messages.map(item => item.id)
    const a2 = request.messages[1]?.id
    expect(planned.representation.units).toEqual([null, mu1, a2, mt1, mt1, mu2])
    expect(planned.representation.units).toHaveLength(
      unitsOf(planned.representation.tokenInput).length,
    )
    await binding.release()
  })
})

describe('the continuation anchor', () => {
  it('without a lineage the lease hands out the family meter and the budget is byte for byte the plain one', async () => {
    const lease = await leaseOf(LAB, new Map())
    const binding = await bindingOf(LAB)
    const { measured, representation, request } = await measureOn(lease, LAB, current)
    const plain = await binding.meter.measure({
      profile: officialProfile(LAB).adoption,
      supplier: officialProfile(LAB).definition.suppliers[0],
      context: officialProfile(LAB).definition.context,
      limits: officialProfile(LAB).definition.limits,
      assembled: assembledOf(request),
      parameters: unbox(
        binding.rules.plan({
          profile: officialProfile(LAB),
          supplier: supplierOf(LAB),
          assembled: assembledOf(request),
        }),
      ).parameters,
      representation,
    })
    expect(JSON.stringify(measured)).toBe(JSON.stringify(plain))
    expect(budgetOf(measured)).not.toHaveProperty('calibration')
    expect(inputCheckOf(budgetOf(measured)).amount).toBe(
      String(await count(representation.tokenInput)),
    )
    expect(inputCheckOf(budgetOf(measured)).method).toEqual(
      componentAdoption(LAB_OWNER, LAB, 'meter'),
    )
    await Promise.all([lease.release(), binding.release()])
  })

  it('hits: the amount is the real input total of X plus the envelope difference of the new units, the margin on that difference only', async () => {
    const answers: Answers = new Map([
      [X, { ok: [recordOf(LAB, { messages: ids(LAB, previous) })] }],
    ])
    const lease = await leaseOf(LAB, answers, { continues: X })
    const { measured, representation } = await measureOn(lease, LAB, current)
    const budget = budgetOf(measured)
    const items = unitsOf(representation.tokenInput)
    expect(representation.units).toHaveLength(4)
    const delta =
      (await count(envelope(representation.tokenInput, [items[3]!]))) -
      (await count(envelope(representation.tokenInput, [])))
    expect(delta).toBeGreaterThan(0n)
    expect(budget.calibration).toEqual({ anchor: { kind: 'hit' } })
    expect(inputCheckOf(budget)).toEqual({
      kind: 'estimate',
      amount: String(400n + delta),
      margin: String(ceil10(delta)),
      method: { ...anchored(LAB), name: `${LAB.name}#meter+${ANCHORED_METHOD}` },
      marginSource: CONFIG.margin.source,
    })
    expect(budget.kind).toBe('complete')
    await lease.release()
  })

  it('the anchor and the output counts are part of the input digest', async () => {
    const lease = async (inputTotal: string) =>
      leaseOf(
        LAB,
        new Map([
          [
            X,
            {
              ok: [
                recordOf(LAB, {
                  messages: ids(LAB, previous),
                  account: accountOf({ input: inputTotal }),
                }),
              ],
            },
          ],
        ]),
        { continues: X },
      )
    const [a, b, plain] = await Promise.all([lease('400'), lease('401'), leaseOf(LAB, new Map())])
    const digests = await Promise.all(
      [a, b, plain].map(
        async item => budgetOf((await measureOn(item, LAB, current)).measured).inputDigest,
      ),
    )
    expect(new Set(digests).size).toBe(3)
    await Promise.all([a, b, plain].map(item => item.release()))
  })

  it.each([
    [
      'not-a-prefix',
      () => recordOf(LAB, { messages: ids(LAB, { system: SYSTEM, messages: [u1, u2] }) }),
    ],
    [
      'usage-unknown',
      () =>
        recordOf(LAB, { messages: ids(LAB, previous), account: accountOf({ cacheRead: null }) }),
    ],
    [
      'messages-unrecorded',
      () => {
        const { messages: _none, ...older } = recordOf(LAB)
        return older
      },
    ],
    [
      'supplier-changed',
      () =>
        recordOf(LAB, {
          messages: ids(LAB, previous),
          materialization: {
            receipt: {
              supplier: supplierOf(LAB_RESPONSES).adoption,
              representation: componentAdoption(LAB_OWNER, LAB, 'representation'),
              payloadDigest: 'a'.repeat(64),
            },
            source: { owner: 'materializer', record: 'x', revision: '1', digest: '1'.repeat(64) },
          },
        }),
    ],
    [
      'representation-changed',
      () =>
        recordOf(LAB, {
          messages: ids(LAB, previous),
          materialization: {
            receipt: {
              supplier: supplierOf(LAB).adoption,
              representation: componentAdoption(
                ownerOf(LAB_RESPONSES),
                LAB_RESPONSES,
                'representation',
              ),
              payloadDigest: 'a'.repeat(64),
            },
            source: { owner: 'materializer', record: 'x', revision: '1', digest: '1'.repeat(64) },
          },
        }),
    ],
  ] as const)(
    'misses (%s) and falls back to full metering with the reason reported',
    async (reason, record) => {
      const lease = await leaseOf(LAB, new Map([[X, { ok: [record()] }]]), { continues: X })
      const { measured, representation } = await measureOn(lease, LAB, current)
      const budget = budgetOf(measured)
      expect(budget.calibration).toEqual({ anchor: { kind: 'miss', reason } })
      expect(inputCheckOf(budget)).toMatchObject({
        amount: String(await count(representation.tokenInput)),
        margin: String(ceil10(await count(representation.tokenInput))),
        method: componentAdoption(LAB_OWNER, LAB, 'meter'),
      })
      await lease.release()
    },
  )

  it('is taken from the dispatch that answered when X was sent again after one that came back empty', async () => {
    const two = [
      recordOf(LAB, { messages: ids(LAB, previous) }),
      recordOf(LAB, { messages: ids(LAB, previous), dispatch: 'mdisp_y' }),
    ]
    const lease = await leaseOf(LAB, new Map([[X, { ok: two }]]), { continues: X })
    expect(budgetOf((await measureOn(lease, LAB, current)).measured).calibration).toEqual({
      anchor: { kind: 'hit' },
    })
    await lease.release()
  })

  it('misses as units-missing when the representation has no side table', async () => {
    const lease = await leaseOf(
      LAB,
      new Map([[X, { ok: [recordOf(LAB, { messages: ids(LAB, previous) })] }]]),
      { continues: X },
    )
    const { measured, representation } = await measureOn(
      lease,
      LAB,
      current,
      ({ units: _units, ...rest }) => rest,
    )
    const budget = budgetOf(measured)
    expect(budget.calibration).toEqual({ anchor: { kind: 'miss', reason: 'units-missing' } })
    expect(inputCheckOf(budget).amount).toBe(String(await count(representation.tokenInput)))
    await lease.release()
  })

  it('a call of another tenant (denied) and a call that does not exist give the same budget and report', async () => {
    const other = unbox(decodeModelCallId('mcall_missing'))
    const denied = await leaseOf(
      LAB,
      new Map([[X, { failure: { kind: 'denied', action: 'account' } }]]),
      {
        continues: X,
        sources: [{ message: ids(LAB, current)[1]!, call: X }],
      },
    )
    const missing = await leaseOf(LAB, new Map(), {
      continues: other,
      sources: [{ message: ids(LAB, current)[1]!, call: other }],
    })
    const left = (await measureOn(denied, LAB, current)).measured
    const right = (await measureOn(missing, LAB, current)).measured
    expect(JSON.stringify(left)).toBe(JSON.stringify(right))
    expect(budgetOf(left).calibration).toEqual({
      anchor: { kind: 'miss', reason: 'call-unreadable' },
    })
    await Promise.all([denied.release(), missing.release()])
  })

  it('a store that cannot answer misses as facts-unavailable, and the lease still measures', async () => {
    const lease = await leaseOf(
      LAB,
      new Map([[X, { failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'down' } }]]),
      { continues: X },
    )
    expect(budgetOf((await measureOn(lease, LAB, current)).measured).calibration).toEqual({
      anchor: { kind: 'miss', reason: 'facts-unavailable' },
    })
    await lease.release()
  })

  it('reports continuation-shrank and answers with full metering when the envelope difference is negative', async () => {
    const binding = await bindingOf(LAB)
    const request = fixedRequest(LAB, current)
    const planned = unbox(
      binding.rules.plan({
        profile: officialProfile(LAB),
        supplier: supplierOf(LAB),
        assembled: assembledOf(request),
      }),
    )
    const shrinking: ModelTextTokenizer = {
      definition: openAiTokenizerResources().definition,
      count: async segments => {
        const text = segments.map(segment => (segment.kind === 'text' ? segment.text : '')).join('')
        if (text.includes('"tools"')) return { ok: { tokens: String(text.length) } }
        return { ok: { tokens: text.includes('and then?') ? '1' : '50' } }
      },
    }
    const meter = createOpenAiMeter(LAB_OWNER, LAB, shrinking, CONFIG.margin).instance
    const measured = await meter.measureCalibrated(
      {
        profile: officialProfile(LAB).adoption,
        supplier: officialProfile(LAB).definition.suppliers[0],
        context: officialProfile(LAB).definition.context,
        limits: officialProfile(LAB).definition.limits,
        assembled: assembledOf(request),
        parameters: planned.parameters,
        representation: planned.representation,
      },
      { anchor: { covered: ids(LAB, previous), inputTotal: '400' }, outputs: [] },
    )
    const budget = budgetOf(measured)
    expect(budget.calibration).toEqual({ anchor: { kind: 'miss', reason: 'continuation-shrank' } })
    expect(inputCheckOf(budget)).toMatchObject({
      amount: String(writeJsonText(planned.representation.tokenInput).length),
      method: componentAdoption(LAB_OWNER, LAB, 'meter'),
    })
    await binding.release()
  })

  it('answers unavailable after the lease was released', async () => {
    const lease = await leaseOf(LAB, new Map(), { continues: X })
    await lease.release()
    expect((await measureOn(lease, LAB, current)).measured).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-preparation',
        diagnostic: 'preparation-lease-released',
      },
    })
  })
})

describe('carried encrypted reasoning as the output count of its source (M5)', () => {
  const sourceAnswer = (counts: Counts = {}): Answers =>
    new Map([[Y, { ok: [recordOf(LAB, { account: accountOf(counts) })] }]])
  const sourcesOf = (record: OpenAiRecord) => [
    { message: ids(record, currentWithReasoning)[1]!, call: Y },
  ]

  it('estimates instead of unavailable: the unit is counted once as O, the rest is tokenized', async () => {
    const lease = await leaseOf(LAB, sourceAnswer({ output: '18' }), { sources: sourcesOf(LAB) })
    const { measured, representation } = await measureOn(lease, LAB, currentWithReasoning)
    const budget = budgetOf(measured)
    const estimated = (await count(withoutUnit(representation.tokenInput, 2))) + 18n
    expect(inputCheckOf(budget)).toEqual({
      kind: 'estimate',
      amount: String(estimated),
      margin: String(ceil10(estimated)),
      method: {
        ...anchored(LAB),
        name: `${LAB.name}#meter+openai-complete-output-group-workload-estimated/1`,
      },
      marginSource: CONFIG.margin.source,
    })
    expect(budget.calibration).toEqual({ anchor: { kind: 'miss', reason: 'not-declared' } })
    expect(writeJsonText(representation.tokenInput)).not.toContain('fixture-only-ciphertext')
    await lease.release()
  })

  it('anchored and substituted together: the anchor, the envelope difference of the new visible units and O', async () => {
    const answers: Answers = new Map([
      [X, { ok: [recordOf(LAB, { messages: ids(LAB, { system: SYSTEM, messages: [u1] }) })] }],
      [Y, { ok: [recordOf(LAB, { account: accountOf({ output: '18' }) })] }],
    ])
    const lease = await leaseOf(LAB, answers, { continues: X, sources: sourcesOf(LAB) })
    const { measured, representation } = await measureOn(lease, LAB, currentWithReasoning)
    const budget = budgetOf(measured)
    const items = unitsOf(representation.tokenInput)
    const delta =
      (await count(envelope(representation.tokenInput, [items[3]!]))) -
      (await count(envelope(representation.tokenInput, [])))
    const estimated = delta + 18n
    expect(budget.calibration).toEqual({ anchor: { kind: 'hit' } })
    expect(inputCheckOf(budget)).toEqual({
      kind: 'estimate',
      amount: String(400n + estimated),
      margin: String(ceil10(estimated)),
      method: {
        ...anchored(LAB),
        name: `${LAB.name}#meter+openai-complete-output-group-workload-estimated/1+${ANCHORED_METHOD}`,
      },
      marginSource: CONFIG.margin.source,
    })
    await lease.release()
  })

  it('a reasoning unit inside the anchored prefix needs no source', async () => {
    const answers: Answers = new Map([
      [
        X,
        {
          ok: [
            recordOf(LAB, { messages: ids(LAB, { system: SYSTEM, messages: [u1, a1Reasoning] }) }),
          ],
        },
      ],
    ])
    const lease = await leaseOf(LAB, answers, { continues: X })
    const budget = budgetOf((await measureOn(lease, LAB, currentWithReasoning)).measured)
    expect(budget.calibration).toEqual({ anchor: { kind: 'hit' } })
    expect(inputCheckOf(budget).method.name).toBe(`${LAB.name}#meter+${ANCHORED_METHOD}`)
    await lease.release()
  })

  it.each([
    [
      'source-missing',
      () =>
        leaseOf(LAB, sourceAnswer(), {
          sources: [{ message: ids(LAB, currentWithReasoning)[0]!, call: Y }],
        }),
    ],
    [
      'output-unknown',
      () => leaseOf(LAB, sourceAnswer({ output: null }), { sources: sourcesOf(LAB) }),
    ],
    [
      'reasoning-exceeds-output',
      () =>
        leaseOf(LAB, sourceAnswer({ output: '10', reasoning: '11' }), { sources: sourcesOf(LAB) }),
    ],
    [
      'supplier-changed',
      () =>
        leaseOf(LAB, new Map([[Y, { ok: [recordOf(LAB_RESPONSES)] }]]), {
          sources: sourcesOf(LAB),
        }),
    ],
    [
      'source-unreadable',
      () =>
        leaseOf(LAB, new Map([[Y, { failure: { kind: 'denied', action: 'account' } }]]), {
          sources: sourcesOf(LAB),
        }),
    ],
  ] as const)(
    'a source that will never tell its output (%s) counts as a ceiling, not below what it would have told',
    async (_reason, lease) => {
      const acquired = await lease()
      const { measured, representation } = await measureOn(acquired, LAB, currentWithReasoning)
      const check = inputCheckOf(budgetOf(measured))
      const visible = await count(withoutUnit(representation.tokenInput, 2))
      expect(check.method.name).toContain('-estimated/1')
      expect(BigInt(check.amount) - visible).toBeGreaterThanOrEqual(TOLD)
      expect(check).toMatchObject({
        kind: 'estimate',
        margin: String(ceil10(BigInt(check.amount))),
      })
      await acquired.release()
    },
  )

  it('a source that does not read right now is a named unavailability, never zero', async () => {
    const acquired = await leaseOf(
      LAB,
      new Map([[Y, { failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'down' } }]]),
      { sources: sourcesOf(LAB) },
    )
    expect((await measureOn(acquired, LAB, currentWithReasoning)).measured).toEqual({
      failure: { kind: 'unavailable', dependency: LAB_OWNER, diagnostic: 'source-unavailable' },
    })
    await acquired.release()
  })

  it('without any lineage the family keeps its own name for the missing source', async () => {
    const lease = await leaseOf(LAB, new Map())
    expect((await measureOn(lease, LAB, currentWithReasoning)).measured).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: LAB_OWNER,
        diagnostic: 'encrypted-reasoning-not-countable',
      },
    })
    await lease.release()
  })
})
