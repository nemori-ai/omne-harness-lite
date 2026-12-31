import { describe, expect, it } from 'vitest'
import { sortedJsonText } from '@omne-harness/pi-ai-transport/testing'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { createModelPreparationResources } from '@omne-harness/model'
import {
  decodeDispatchId,
  decodeModelCallId,
  decodeModelOperationId,
  type DispatchRecord,
  type MeterRepresentation,
  type ModelCallId,
  type ModelFailure,
  type ModelInputMeter,
  type ModelPreparationLease,
  type PreparationLineage,
  type RequestBudget,
} from '@omne-harness/model-contract'
import { messagesWitness } from '@omne-harness/model-contract/provider'
import { createScriptedConformanceSubject } from '@omne-harness/model-contract/testing'
import type { MessageId } from '@omne-harness/message'
import type { Outcome } from '@omne-harness/operation-result'
import { composeFamilies } from '@omne-harness/pi-ai-transport'
import type { AnthropicRecord } from '@omne-harness/pi-ai-anthropic'
import { TOKENIZER } from './support/anthropic.ts'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import { ANCHORED_METHOD } from '../src/meter.ts'
import {
  assembledOf,
  bindingOf,
  CONFIG,
  FAMILY,
  fixedRequest,
  LAB_FAMILY,
  message,
  officialProfile,
  ownerOf,
  stateBlock,
  supplierOf,
  textBlock,
  thinkingBlock,
  thinkingPayload,
  type RequestParts,
} from './support/anthropic.ts'
import { LAB_MESSAGES as LAB, LAB_OWNER, LAB_PREFIX } from './support/lab.ts'

const claude = TOKENIZER
const count = async (json: JsonValue): Promise<bigint> => {
  const counted = await claude.count([
    { kind: 'text', text: sortedJsonText(json).normalize('NFKC') },
  ])
  if (!('ok' in counted)) throw new Error(JSON.stringify(counted.failure))
  return BigInt(counted.ok.tokens)
}
const ceil10 = (amount: bigint): bigint => (amount * 10n + 99n) / 100n

function unbox<T>(outcome: { ok: T } | { failure: unknown }): T {
  if ('ok' in outcome) return outcome.ok
  throw new Error(`fixture failure: ${JSON.stringify(outcome.failure)}`)
}

const subject = createScriptedConformanceSubject()
const access = { principal: subject.principal, tenant: subject.tenant }
const X = unbox(decodeModelCallId('mcall_continued'))
const Y = unbox(decodeModelCallId('mcall_source'))
const GROUP = thinkingPayload([
  { thinking: 'signed thinking', signature: 'fixture-only-signature' },
])

const u1 = message('u1', 'user', [textBlock('b1', 'hello there')])
const a1 = message('a1', 'assistant', [textBlock('t1', 'Answer.')])
const a1Signed = message(
  'a1',
  'assistant',
  [
    thinkingBlock('k1', 'signed thinking'),
    textBlock('t1', 'Answer.'),
    stateBlock('s1', GROUP, ['k1']),
  ],
  {
    replay: {
      scope: `openrouter/${LAB.route.model}`,
      format: 'anthropic-messages-v1',
      at: [2],
    },
  },
)
const u2 = message('u2', 'user', [textBlock('b2', 'and then?')])
const SYSTEM = [textBlock('s0', 'Answer briefly.')]
const previous: RequestParts = { system: SYSTEM, messages: [u1, a1] }
const current: RequestParts = { system: SYSTEM, messages: [u1, a1, u2] }
const currentSigned: RequestParts = { system: SYSTEM, messages: [u1, a1Signed, u2] }
const ids = (record: AnthropicRecord, parts: RequestParts) =>
  fixedRequest(record, parts).messages.map(item => item.id)

type Counts = Readonly<{ input?: string | null; output?: string | null; reasoning?: string | null }>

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
      counted('input', counts.input === undefined ? '980' : counts.input),
      counted('output', counts.output === undefined ? '31' : counts.output),
      counted('cache-read', '0'),
      counted('cache-write', '20'),
      counted('reasoning', counts.reasoning === undefined ? '7' : counts.reasoning),
    ],
    cost: [],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'openrouter/Anthropic',
    duration: { state: 'unknown' },
    revision: '1',
  }
}

function recordOf(
  record: AnthropicRecord,
  overrides: Omit<Partial<DispatchRecord>, 'dispatch' | 'messages'> &
    Readonly<{ dispatch?: string; messages?: readonly MessageId[] }> = {},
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
  answers: Answers,
  lineage?: PreparationLineage,
): Promise<ModelPreparationLease> {
  const resources = createModelPreparationResources<typeof subject.principal>({
    commands: { dispatches: input => Promise.resolve(answers.get(input.call) ?? NOT_FOUND) },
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
  const profile = officialProfile(LAB)
  return unbox(
    await resources.acquire(
      lineage === undefined ? { ...access, profile } : { ...access, profile, lineage },
    ),
  )
}

type Measured = Awaited<ReturnType<ModelInputMeter['measure']>>

async function measureOn(
  lease: ModelPreparationLease,
  parts: RequestParts,
): Promise<Readonly<{ measured: Measured; representation: MeterRepresentation }>> {
  const [binding] = lease.bindings
  const profile = officialProfile(LAB)
  const request = fixedRequest(LAB, parts)
  const planned = unbox(
    binding.rules.plan({ profile, supplier: binding.supplier, assembled: assembledOf(request) }),
  )
  return {
    measured: await binding.meter.measure({
      profile: profile.adoption,
      supplier: profile.definition.suppliers[0],
      context: profile.definition.context,
      limits: profile.definition.limits,
      assembled: assembledOf(request),
      parameters: planned.parameters,
      representation: planned.representation,
    }),
    representation: planned.representation,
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

// The output count the source of the reasoning turn would have told, had it told one.
const TOLD = 31n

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

describe('the continuation anchor', () => {
  it('without a lineage the lease hands out the family meter and the budget is byte for byte the plain one', async () => {
    const lease = await leaseOf(new Map())
    const binding = await bindingOf(LAB)
    const { measured, representation } = await measureOn(lease, current)
    const profile = officialProfile(LAB)
    const request = fixedRequest(LAB, current)
    const plain = await binding.meter.measure({
      profile: profile.adoption,
      supplier: profile.definition.suppliers[0],
      context: profile.definition.context,
      limits: profile.definition.limits,
      assembled: assembledOf(request),
      parameters: unbox(
        binding.rules.plan({
          profile,
          supplier: supplierOf(LAB),
          assembled: assembledOf(request),
        }),
      ).parameters,
      representation,
    })
    expect(JSON.stringify(measured)).toBe(JSON.stringify(plain))
    expect(budgetOf(measured)).not.toHaveProperty('calibration')
    expect(representation.units).toEqual([null, ...ids(LAB, current)])
    await Promise.all([lease.release(), binding.release()])
  })

  it('hits: the real input total of X (input, cache-read and cache-write) plus the NFKC envelope difference of the new unit', async () => {
    const lease = await leaseOf(
      new Map([[X, { ok: [recordOf(LAB, { messages: ids(LAB, previous) })] }]]),
      { continues: X },
    )
    const { measured, representation } = await measureOn(lease, current)
    const budget = budgetOf(measured)
    const items = unitsOf(representation.tokenInput)
    const delta =
      (await count(envelope(representation.tokenInput, [items[3]!]))) -
      (await count(envelope(representation.tokenInput, [])))
    expect(delta).toBeGreaterThan(0n)
    expect(budget.calibration).toEqual({ anchor: { kind: 'hit' } })
    expect(inputCheckOf(budget)).toEqual({
      kind: 'estimate',
      amount: String(1000n + delta),
      margin: String(ceil10(delta)),
      method: {
        ...componentAdoption(LAB_OWNER, LAB, 'meter'),
        name: `${LAB.name}#meter+${ANCHORED_METHOD}`,
      },
      marginSource: CONFIG.margin.source,
    })
    await lease.release()
  })

  it('misses as not-a-prefix and supplier-changed with full metering', async () => {
    const cases = [
      [
        'not-a-prefix',
        recordOf(LAB, { messages: ids(LAB, { system: SYSTEM, messages: [u1, u2] }) }),
      ],
      ['supplier-changed', recordOf(LAB_PREFIX, { messages: ids(LAB, previous) })],
    ] as const
    for (const [reason, record] of cases) {
      const lease = await leaseOf(new Map([[X, { ok: [record] }]]), { continues: X })
      const { measured, representation } = await measureOn(lease, current)
      const budget = budgetOf(measured)
      expect(budget.calibration).toEqual({ anchor: { kind: 'miss', reason } })
      expect(inputCheckOf(budget)).toMatchObject({
        amount: String(await count(representation.tokenInput)),
        method: componentAdoption(LAB_OWNER, LAB, 'meter'),
      })
      await lease.release()
    }
  })
})

describe('a carried signed group as the output count of its source (M5)', () => {
  const sources = () => [{ message: ids(LAB, currentSigned)[1]!, call: Y }]

  it('estimates instead of unavailable: the unit is counted once as O, the rest is tokenized', async () => {
    const lease = await leaseOf(
      new Map([[Y, { ok: [recordOf(LAB, { account: accountOf({ output: '31' }) })] }]]),
      {
        sources: sources(),
      },
    )
    const { measured, representation } = await measureOn(lease, currentSigned)
    const budget = budgetOf(measured)
    const estimated = (await count(withoutUnit(representation.tokenInput, 2))) + 31n
    expect(inputCheckOf(budget)).toEqual({
      kind: 'estimate',
      amount: String(estimated),
      margin: String(ceil10(estimated)),
      method: {
        ...componentAdoption(LAB_OWNER, LAB, 'meter'),
        name: `${LAB.name}#meter+anthropic-complete-signed-encrypted-output-zero-framing-estimated/1`,
      },
      marginSource: CONFIG.margin.source,
    })
    expect(writeJsonText(representation.tokenInput)).not.toContain('fixture-only-signature')
    await lease.release()
  })

  it.each([
    [
      'source-missing',
      () =>
        leaseOf(new Map([[Y, { ok: [recordOf(LAB)] }]]), {
          sources: [{ message: ids(LAB, currentSigned)[0]!, call: Y }],
        }),
    ],
    [
      'output-unknown',
      () =>
        leaseOf(new Map([[Y, { ok: [recordOf(LAB, { account: accountOf({ output: null }) })] }]]), {
          sources: sources(),
        }),
    ],
    [
      'reasoning-exceeds-output',
      () =>
        leaseOf(
          new Map([
            [Y, { ok: [recordOf(LAB, { account: accountOf({ output: '5', reasoning: '7' }) })] }],
          ]),
          { sources: sources() },
        ),
    ],
    [
      'supplier-changed',
      () => leaseOf(new Map([[Y, { ok: [recordOf(LAB_PREFIX)] }]]), { sources: sources() }),
    ],
    [
      'source-unreadable',
      () =>
        leaseOf(new Map([[Y, { failure: { kind: 'denied', action: 'account' } }]]), {
          sources: sources(),
        }),
    ],
  ] as const)(
    'a source that will never tell its output (%s) counts as a ceiling, not below what it would have told',
    async (_reason, lease) => {
      const acquired = await lease()
      const { measured, representation } = await measureOn(acquired, currentSigned)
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
      new Map([[Y, { failure: { kind: 'unavailable', dependency: 'store', diagnostic: 'down' } }]]),
      { sources: sources() },
    )
    expect((await measureOn(acquired, currentSigned)).measured).toEqual({
      failure: { kind: 'unavailable', dependency: LAB_OWNER, diagnostic: 'source-unavailable' },
    })
    await acquired.release()
  })

  it('without any lineage the family keeps its own name for the missing source', async () => {
    const lease = await leaseOf(new Map())
    expect((await measureOn(lease, currentSigned)).measured).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: LAB_OWNER,
        diagnostic: 'signed-reasoning-not-countable',
      },
    })
    await lease.release()
  })
})
