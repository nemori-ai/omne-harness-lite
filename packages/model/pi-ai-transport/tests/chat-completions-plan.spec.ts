import type {
  ModelProfile,
  Parameter,
  ParameterAdoption,
  ReasoningEffortMapping,
} from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import {
  bindChatCompletions,
  type ChatCompletionsRecord,
  type VendorHooks,
} from '../src/chat-completions/index.ts'
import type { PiChatBinding } from '../src/index.ts'
import { serializeBody } from '../src/payload.ts'
import {
  EXTENSION,
  LIMITS,
  FORMAT,
  REPRESENTATION,
  SCOPE,
  SOURCE,
  adoption,
  assembledOf,
  engineProbe,
  fixedRequest,
  message,
  DOCUMENT,
  documentBlock,
  PDF_WIRE,
  profileOf,
  speechBlock,
  speechRead,
  stateBlock,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  textBlock,
  type EngineProbe,
  type RequestParts,
} from './support/chat-record.ts'

function bind(
  record: ChatCompletionsRecord = testRecord(),
  probe: EngineProbe = engineProbe(),
  hooks: VendorHooks = testHooks(probe),
  bindingEfforts?: ReasoningEffortMapping,
): PiChatBinding {
  return bindChatCompletions({
    bindingEfforts,
    record,
    supplier: supplierOf(record),
    hooks,
    meter: testMeter(record, probe),
    limits: LIMITS,
    release: async () => {
      probe.released += 1
    },
  })
}

function plan(
  binding: PiChatBinding,
  record: ChatCompletionsRecord,
  parts: RequestParts = {},
  profile = profileOf(record),
) {
  const request = fixedRequest(record, parts)
  return binding.rules.plan({
    profile,
    supplier: request.suppliers[0],
    assembled: assembledOf(request),
  })
}

function adoptionsOf(outcome: ReturnType<typeof plan>): readonly ParameterAdoption[] {
  if (!('ok' in outcome)) throw new Error(`plan failed: ${JSON.stringify(outcome.failure)}`)
  return outcome.ok.parameters
}

function applied(outcome: ReturnType<typeof plan>): readonly Parameter[] {
  return adoptionsOf(outcome).map(item => item.applied)
}

describe('rules.parameters', () => {
  it('answers the parameters alone as plan does, refusals included, without the messages', () => {
    const record = testRecord()
    const cases: readonly [RequestParts, ReturnType<typeof profileOf>][] = [
      [{ parameters: [{ kind: 'reasoning-effort', value: 'high' }] }, profileOf(record)],
      [{}, profileOf(testRecord({ name: 'model-x' }))],
    ]
    for (const [parts, profile] of cases) {
      const request = fixedRequest(record, parts)
      const input = { profile, supplier: request.suppliers[0], assembled: assembledOf(request) }
      const planned = bind(record).rules.plan(input)
      const alone = bind(record).rules.parameters?.(input)
      expect(alone).toEqual('ok' in planned ? { ok: planned.ok.parameters } : planned)
    }
  })
})

describe('rules.plan: an output schema', () => {
  const SCHEMA: Extract<Parameter, { kind: 'output-schema' }>['value'] = {
    kind: 'object',
    entries: [
      { key: 'type', value: { kind: 'string', value: 'object' } },
      { key: 'properties', value: { kind: 'object', entries: [] } },
      { key: 'required', value: { kind: 'array', items: [] } },
      { key: 'additionalProperties', value: { kind: 'boolean', value: false } },
    ],
  }
  const asked: Parameter = { kind: 'output-schema', value: SCHEMA }
  const without = (rule: ChatCompletionsRecord['parameters']['output-schema']) =>
    testRecord({ parameters: { ...testRecord().parameters, 'output-schema': rule } })

  it('is adopted as asked where the record supports it, and not at all when nobody asks', () => {
    const record = testRecord()
    expect(applied(plan(bind(record), record, { parameters: [asked] }))).toContainEqual(asked)
    expect(applied(plan(bind(record), record)).map(item => item.kind)).not.toContain(
      'output-schema',
    )
  })

  it('is refused when the parameters are planned where the record does not support it', () => {
    const record = without({ support: 'unsupported' })
    const request = fixedRequest(record, { parameters: [asked] })
    const input = {
      profile: profileOf(record),
      supplier: request.suppliers[0],
      assembled: assembledOf(request),
    }
    expect(bind(record).rules.parameters?.(input)).toMatchObject({
      failure: { kind: 'unsupported', field: 'output-schema' },
    })
  })

  it('is adopted unasked where the record sends one by default', () => {
    const record = without({
      support: 'supported',
      default: { kind: 'send', value: SCHEMA },
      accept: {},
      wire: { field: 'response_format' },
    })
    expect(applied(plan(bind(record), record))).toContainEqual(asked)
  })
})

describe('rules.plan: a request that refers to a voice', () => {
  it('is pending on its reference, measured by the duration, rate and channels the block carries', () => {
    const plain = testRecord()
    const record = testRecord({
      wire: { ...plain.wire, voice: { formats: { 'audio/wav': 'wav' } } },
    })
    const outcome = plan(bind(record), record, {
      messages: [message('u1', 'user', [textBlock('b1', 'hear'), speechBlock('b2')])],
    })
    if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome.failure))
    expect(outcome.ok.representation).toMatchObject({
      kind: 'pending-media',
      references: [speechRead().reference],
      media: [speechRead().measurement],
    })
  })
})

describe('rules.plan: a request that refers to a file', () => {
  const record = testRecord({ wire: { ...testRecord().wire, file: PDF_WIRE } })
  it('a PDF the record takes is pending on its reference', () => {
    const outcome = plan(bind(record), record, {
      messages: [message('u1', 'user', [textBlock('b1', 'read'), documentBlock('d1')])],
    })
    if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome.failure))
    expect(outcome.ok.representation).toMatchObject({
      kind: 'pending-media',
      references: [DOCUMENT],
    })
  })

  it('a file of a type the record does not take is unsupported before anything is read', () => {
    const zip = { ...DOCUMENT, mediaType: 'application/zip' }
    expect(
      plan(bind(record), record, { messages: [message('u1', 'user', [documentBlock('d1', zip)])] }),
    ).toMatchObject({ failure: { kind: 'unsupported', field: '/messages/0/blocks/0' } })
  })
})

describe('rules.plan: the replay declaration', () => {
  const other = message('a1', 'assistant', [stateBlock('s1', 'sealed'), textBlock('b1', 'hi')], {
    replay: { scope: 'gateway/other', format: FORMAT, at: [0] },
  })

  it('projects with the declaration of the profile, which may differ from the record declaration', () => {
    const record = testRecord()
    const wider = profileOf(record, {
      replay: { accepts: [SCOPE, 'gateway/other'], foreignThinking: 'text' },
    })
    const cases: readonly (readonly [ModelProfile<'llm'>, boolean])[] = [
      [profileOf(record), false],
      [wider, true],
    ]
    for (const [profile, continuable] of cases) {
      const probe = engineProbe()
      expect('ok' in plan(bind(record, probe), record, { messages: [other] }, profile)).toBe(true)
      expect(probe.checks[0]?.treatments[0]).toMatchObject({ continuable })
    }
  })

  it('returns the invalid of the contract judge for a profile declaration that is not valid', () => {
    const record = testRecord()
    const broken = profileOf(record, { replay: { produces: 'gateway/other', accepts: [SCOPE] } })
    expect(plan(bind(record), record, {}, broken)).toEqual({
      failure: { kind: 'invalid', field: 'suppliers[0].replay', reason: 'accepts-lacks-produces' },
    })
  })
})

describe('rules.plan: parameters', () => {
  const record = testRecord()
  const adapter = supplierOf(record).adoption

  it('records each omitted supported kind with a default as origin default', () => {
    expect(adoptionsOf(plan(bind(record), record))).toEqual([
      {
        supplier: adapter,
        applied: { kind: 'max-output-tokens', value: '1000' },
        origin: { kind: 'default', source: adapter },
      },
      {
        supplier: adapter,
        applied: { kind: 'reasoning-effort', value: 'medium' },
        origin: { kind: 'default', source: adapter },
      },
    ])
  })

  it('records an explicit value with the request value and source', () => {
    const temperature = { kind: 'temperature', value: 0.5 }
    const adoptions = adoptionsOf(plan(bind(record), record, { parameters: [temperature] }))
    expect(adoptions[0]).toEqual({
      supplier: adapter,
      applied: temperature,
      origin: { kind: 'explicit', requested: temperature, source: SOURCE },
    })
  })

  it('refuses an explicit kind that the record does not support', () => {
    expect(plan(bind(record), record, { parameters: [{ kind: 'top-p', value: 0.5 }] })).toEqual({
      failure: { kind: 'unsupported', field: 'top-p', adapter },
    })
  })

  it('retains both the selected effort and its mapped value, and rejects a forged fourth tier', () => {
    const mapping = { low: 'low', medium: 'high', high: 'max' } as const
    const bound = bind(record, undefined, undefined, mapping)
    const profile = profileOf(record)
    const withEfforts = (reasoningEfforts: ReasoningEffortMapping) => ({
      ...profile,
      definition: { ...profile.definition, reasoningEfforts },
    })
    const medium = { kind: 'reasoning-effort', scale: 'unified', value: 'medium' } as const
    expect(
      adoptionsOf(plan(bound, record, { parameters: [medium] }, withEfforts(mapping))),
    ).toContainEqual({
      origin: { kind: 'explicit', requested: medium, source: SOURCE },
      supplier: adapter,
      applied: { kind: 'reasoning-effort', value: 'high' },
    })
    const xhigh = { kind: 'reasoning-effort', scale: 'unified', value: 'xhigh' } as const
    for (const native of ['high', 'max', 'xhigh'] as const) {
      expect(
        plan(bound, record, { parameters: [xhigh] }, withEfforts({ xhigh: native })),
      ).toMatchObject({
        failure: { kind: 'unsupported', field: xhigh.kind },
      })
    }
  })

  it('requires both the profile and the bound model to declare xhigh', () => {
    const xhigh = { kind: 'reasoning-effort', scale: 'unified', value: 'xhigh' } as const
    const mapping = { xhigh: 'xhigh' } as const
    const profile = profileOf(record)
    const declared = {
      ...profile,
      definition: { ...profile.definition, reasoningEfforts: mapping },
    }
    const bound = bind(record, undefined, undefined, mapping)
    const undeclared = bind(record)
    const request = { parameters: [xhigh] }
    const refusal = { failure: { kind: 'unsupported', field: 'reasoning-effort', adapter } }
    expect(plan(bound, record, request, profile)).toEqual(refusal)
    expect(plan(undeclared, record, request, declared)).toEqual(refusal)
    expect(plan(undeclared, record, request, profile)).toEqual(refusal)
    const adoptions = adoptionsOf(plan(bound, record, request, declared))
    const fixed = fixedRequest(record, { parameterAdoptions: adoptions })
    const encoded = bound.encode({
      request: fixed,
      media: [],
      declaration: fixed.declarations[0],
      unaccepted: [],
    })
    if (!('ok' in encoded)) throw new Error('encode failed')
    const body: unknown = JSON.parse(new TextDecoder().decode(serializeBody(encoded.ok.body)))
    expect(body).toMatchObject({ reasoning: { effort: 'xhigh' } })
  })

  it('refuses a reasoning effort that the record maps to unsupported', () => {
    expect(
      plan(bind(record), record, { parameters: [{ kind: 'reasoning-effort', value: 'none' }] }),
    ).toEqual({
      failure: { kind: 'unsupported', field: 'reasoning-effort', adapter },
    })
  })

  it.each([
    ['temperature', { kind: 'temperature', value: 1.5 }],
    ['max-output-tokens', { kind: 'max-output-tokens', value: '5000' }],
    ['stop', { kind: 'stop', value: ['a', 'b', 'c'] }],
    ['stop', { kind: 'stop', value: ['much-too-long'] }],
  ])('refuses %s out of the record range as invalid', (field, parameter) => {
    expect(plan(bind(record), record, { parameters: [parameter] })).toEqual({
      failure: { kind: 'invalid', field, reason: 'out-of-range' },
    })
  })

  it('refuses max-output-tokens above context.output.provided, explicit or default', () => {
    const small = profileOf(record, { outputLimit: '500' })
    const failure = {
      failure: { kind: 'invalid', field: 'max-output-tokens', reason: 'above-output-limit' },
    }
    expect(
      plan(
        bind(record),
        record,
        { parameters: [{ kind: 'max-output-tokens', value: '600' }] },
        small,
      ),
    ).toEqual(failure)
    expect(plan(bind(record), record, {}, small)).toEqual(failure)
    expect(
      applied(
        plan(
          bind(record),
          record,
          { parameters: [{ kind: 'max-output-tokens', value: '500' }] },
          small,
        ),
      ),
    ).toContainEqual({
      kind: 'max-output-tokens',
      value: '500',
    })
  })

  it('matches an extension by its whole definition adoption and refuses any other', () => {
    const value = { kind: 'number', lexeme: '0.9' }
    const matched = { kind: 'extension', definition: EXTENSION, value }
    expect(applied(plan(bind(record), record, { parameters: [matched] }))).toContainEqual(matched)
    const other = { kind: 'extension', definition: { ...EXTENSION, digest: 'b'.repeat(64) }, value }
    expect(plan(bind(record), record, { parameters: [other] })).toEqual({
      failure: { kind: 'unsupported', field: 'extension', adapter },
    })
    const wrong = {
      kind: 'extension',
      definition: EXTENSION,
      value: { kind: 'string', value: 'x' },
    }
    expect(plan(bind(record), record, { parameters: [wrong] })).toEqual({
      failure: { kind: 'invalid', field: 'extension', reason: 'value' },
    })
  })
})

describe('rules.plan: the family check and the representation', () => {
  const record = testRecord()

  it('gives the family check the applied values and the treatments, and returns its failure', () => {
    const probe = engineProbe()
    probe.checkFailure = { kind: 'invalid', field: 'temperature', reason: 'while-thinking' }
    const outcome = plan(bind(record, probe), record, {
      parameters: [{ kind: 'temperature', value: 0.2 }],
    })
    expect(outcome).toEqual({ failure: probe.checkFailure })
    expect(probe.checks[0]?.applied).toContainEqual({ kind: 'temperature', value: 0.2 })
  })

  it('represents the projection through the meter, with the bytes that encode writes', () => {
    const probe = engineProbe()
    const binding = bind(record, probe)
    const outcome = plan(binding, record)
    if (!('ok' in outcome)) throw new Error('plan failed')
    const request = fixedRequest(record, { parameterAdoptions: outcome.ok.parameters })
    const encoded = binding.encode({
      request,
      media: [],
      declaration: request.declarations[0],
      unaccepted: [],
    })
    if (!('ok' in encoded)) throw new Error('encode failed')
    expect(outcome.ok.representation).toEqual(encoded.ok.representation)
    expect(encoded.ok.representation).toEqual({
      kind: 'materialized',
      adoption: REPRESENTATION,
      tokenInput: { kind: 'string', value: 'turns:1' },
      units: request.messages.map(item => item.id),
      media: [],
      requestBytes: String(serializeBody(encoded.ok.body).byteLength),
    })
    expect(probe.views[0]).toEqual(probe.views[1])
  })

  it('refuses when the meter represents with another adoption than the assembled one', () => {
    const probe = engineProbe()
    probe.representation = adoption('other-representation')
    expect(plan(bind(record, probe), record)).toEqual({
      failure: {
        kind: 'unsupported',
        field: 'representation',
        adapter: supplierOf(record).adoption,
      },
    })
  })
})
