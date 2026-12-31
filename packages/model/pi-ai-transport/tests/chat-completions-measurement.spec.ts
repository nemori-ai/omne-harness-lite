import { createHash, Hash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { sealJson, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type {
  ModelCountingBasis,
  ModelInputMeter,
  TransportFailure,
} from '@omne-harness/model-contract'
import type { MeterCalibration, ModelTextTokenizer } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import {
  ANCHORED_METHOD,
  NO_CALIBRATION,
  calibratedDigest,
  calibratedMethod,
  createCalibratedMeter,
  unitExtras,
  type CalibratedAmount,
  type CalibratedMeterRules,
  type MeteredUnit,
} from '../src/chat-completions/index.ts'
import {
  REPRESENTATION,
  adoption,
  assembledOf,
  fixedRequest,
  message,
  profileOf,
  testRecord,
  textBlock,
} from './support/chat-record.ts'
import { componentAdoption, countingBasis, createGatewayMeter } from '../src/family-kit/index.ts'
import { recordAdoption } from '../src/index.ts'
import { sorted as sortedJson } from '../src/chat-completions/json.ts'
import { chatRepresentation } from '../src/family-kit/index.ts'
import { freezeThrough } from '../src/frozen.ts'

const METER = adoption('meter')
const OUTPUT_GROUP = 'family-output-group-estimated/1'

function amountOf(partial: Partial<CalibratedAmount>): CalibratedAmount {
  return { amount: 10n, margin: 1n, anchor: null, substituted: false, ...partial }
}

describe('calibratedMethod', () => {
  it('keeps the meter adoption when no unit was replaced and no anchor applied', () => {
    expect(
      calibratedMethod({ meter: METER, outputGroup: OUTPUT_GROUP, amount: amountOf({}) }),
    ).toBe(METER)
  })

  it('appends the output-group method of the family when a unit was replaced', () => {
    const method = calibratedMethod({
      meter: METER,
      outputGroup: OUTPUT_GROUP,
      amount: amountOf({ substituted: true }),
    })
    expect(method).toEqual({ ...METER, name: `${METER.name}+${OUTPUT_GROUP}` })
  })

  it('appends the anchored suffix on a hit, and nothing on a continuation-shrank miss', () => {
    expect(
      calibratedMethod({
        meter: METER,
        outputGroup: OUTPUT_GROUP,
        amount: amountOf({ anchor: { kind: 'hit' } }),
      }),
    ).toEqual({ ...METER, name: `${METER.name}+continuation-anchored/1` })
    expect(
      calibratedMethod({
        meter: METER,
        outputGroup: OUTPUT_GROUP,
        amount: amountOf({ anchor: { kind: 'miss', reason: 'continuation-shrank' } }),
      }),
    ).toBe(METER)
  })

  it('writes the output-group method before the anchored suffix, and keeps owner, revision and digest', () => {
    const method = calibratedMethod({
      meter: METER,
      outputGroup: OUTPUT_GROUP,
      amount: amountOf({ substituted: true, anchor: { kind: 'hit' } }),
    })
    expect(method).toEqual({
      owner: METER.owner,
      name: `${METER.name}+${OUTPUT_GROUP}+${ANCHORED_METHOD}`,
      revision: METER.revision,
      digest: METER.digest,
    })
    expect(Object.isFrozen(method)).toBe(true)
  })
})

type MeasureInput = Parameters<ModelInputMeter['measure']>[0]

const record = testRecord()
const request = fixedRequest(record, {
  messages: [message('u1', 'user', [textBlock('b1', 'one')])],
})
const [U1] = request.messages.map(item => item.id)
if (U1 === undefined) throw new Error('fixture id')
const profile = profileOf(record)
const [supplier] = profile.definition.suppliers
const tokenInput: JsonValue = { kind: 'string', value: 'counted' }

const measure: MeasureInput = {
  profile: profile.adoption,
  supplier,
  context: profile.definition.context,
  limits: [],
  assembled: assembledOf(request),
  parameters: [],
  representation: {
    kind: 'materialized',
    adoption: REPRESENTATION,
    tokenInput,
    media: [],
    units: [U1],
    requestBytes: '7',
  },
}

function plainDigest(input: MeasureInput): string {
  const fixed = {
    profile: input.profile,
    supplier: input.supplier,
    context: input.context,
    limits: input.limits,
    parameters: input.parameters,
    representation: {
      adoption: input.representation.adoption,
      tokenInput: writeJsonText(input.representation.tokenInput),
      media: input.representation.media,
    },
  }
  return createHash('sha256').update(JSON.stringify(fixed)).digest('hex')
}

const anchored = (inputTotal: string): MeterCalibration => ({
  anchor: { covered: [U1], inputTotal },
  outputs: [],
})

describe('calibratedDigest', () => {
  it('leaves an empty calibration out, so a plain measurement keeps the digest it had without calibration', () => {
    expect(calibratedDigest({ measure, calibration: NO_CALIBRATION })).toBe(plainDigest(measure))
    expect(calibratedDigest({ measure, calibration: { anchor: null, outputs: [] } })).toBe(
      plainDigest(measure),
    )
  })

  it('takes in an anchor or an output count: another anchor or output is another input', () => {
    const plain = calibratedDigest({ measure, calibration: NO_CALIBRATION })
    const anchor100 = calibratedDigest({ measure, calibration: anchored('100') })
    const anchor101 = calibratedDigest({ measure, calibration: anchored('101') })
    const output = calibratedDigest({
      measure,
      calibration: { anchor: null, outputs: [{ message: U1, kind: 'known', outputTokens: '5' }] },
    })
    const withheld = calibratedDigest({
      measure,
      calibration: {
        anchor: null,
        outputs: [{ message: U1, kind: 'withheld', reason: 'source-unavailable' }],
      },
    })
    expect(new Set([plain, anchor100, anchor101, output, withheld]).size).toBe(5)
  })

  it('does not take in the units side table', () => {
    const { units: _units, ...withoutUnits } = measure.representation
    expect(
      calibratedDigest({
        measure: { ...measure, representation: withoutUnits },
        calibration: NO_CALIBRATION,
      }),
    ).toBe(calibratedDigest({ measure, calibration: NO_CALIBRATION }))
  })
})

describe('unitExtras', () => {
  it('sums the extra tokens of the named units, a unit without an entry adding zero', () => {
    const extra = unitExtras(() => ({ ok: [3n, 5n, 7n] }))
    expect(extra([0, 2])).toEqual({ ok: 10n })
    expect(extra([])).toEqual({ ok: 0n })
    expect(extra([1, 9])).toEqual({ ok: 5n })
  })

  it('asks for the per-unit extras on each call and passes their failure on', () => {
    const failure: Outcome<never, TransportFailure> = {
      failure: {
        kind: 'unavailable',
        dependency: 'family',
        diagnostic: 'image-measurement-missing',
      },
    }
    let calls = 0
    const extra = unitExtras(() => {
      calls += 1
      return failure
    })
    expect(extra([0])).toBe(failure)
    expect(extra([0])).toBe(failure)
    expect(calls).toBe(2)
  })
})

describe('NO_CALIBRATION', () => {
  it('is the frozen empty calibration', () => {
    expect(NO_CALIBRATION).toEqual({ anchor: null, outputs: [] })
    expect(Object.isFrozen(NO_CALIBRATION)).toBe(true)
  })
})

describe('createCalibratedMeter', () => {
  const units: JsonValue = {
    kind: 'object',
    entries: [
      { key: 'messages', value: { kind: 'array', items: [{ kind: 'string', value: '\uFB01' }] } },
    ],
  }
  const metered: MeasureInput = {
    ...measure,
    representation: { ...measure.representation, tokenInput: units },
  }
  const basis: ModelCountingBasis = {
    supplier,
    meter: METER,
    tokenization: { kind: 'not-used', method: METER },
    prompt: { kind: 'provider-private', estimation: METER },
    projection: METER,
    mediaTransform: METER,
    replay: METER,
    evidence: METER,
  }
  const tokenizer: ModelTextTokenizer = {
    definition: {
      adoption: adoption('tokenizer'),
      implementation: adoption('tokenizer-implementation'),
      vocabulary: adoption('tokenizer-vocabulary'),
      configuration: adoption('tokenizer-configuration'),
    },
    count: async segments => ({
      ok: {
        tokens: String(
          segments.reduce(
            (sum, segment) => sum + (segment.kind === 'text' ? segment.text.length : 0),
            0,
          ),
        ),
      },
    }),
  }
  const rules = (
    overrides: Partial<CalibratedMeterRules<MeteredUnit>> = {},
  ): CalibratedMeterRules<MeteredUnit> => ({
    owner: 'family',
    supplier: supplier.adoption,
    adoptions: { meter: METER, representation: REPRESENTATION, media: adoption('media') },
    basis,
    margin: { percent: '0', source: adoption('margin') },
    outputGroup: OUTPUT_GROUP,
    uncountable: 'reasoning-not-countable',
    tokens: { tokenizer, form: 'as-written' },
    contentOf: value => (value.kind === 'object' ? [{ reasoning: false }] : null),
    imageTokens: ({ units: read }) => ({ ok: read.map(() => 0n) }),
    ...overrides,
  })
  const inputAmount = (result: Awaited<ReturnType<ModelInputMeter['measure']>>) =>
    'ok' in result ? result.ok.checks[0]?.measurement.amount : result.failure

  it('measures a sealed token input as it measures the same input unsealed', async () => {
    const unit = (text: string): JsonValue => ({
      kind: 'object',
      entries: [{ key: 'text', value: { kind: 'string', value: text } }],
    })
    const input = (): JsonValue => ({
      kind: 'object',
      entries: [
        { key: 'messages', value: { kind: 'array', items: [unit('one')] } },
        { key: 'tools', value: { kind: 'array', items: [] } },
      ],
    })
    const meter = createCalibratedMeter(rules())
    const at = (tokenInput: JsonValue) => ({
      ...metered,
      representation: { ...metered.representation, tokenInput },
    })
    for (const calibration of [NO_CALIBRATION, anchored('100')])
      expect(await meter.measureCalibrated(at(sealJson(input())), calibration)).toEqual(
        await meter.measureCalibrated(at(input()), calibration),
      )
  })

  it('refuses another supplier, another representation and another schema; measures a request whose media are pending and defers them', async () => {
    const meter = createCalibratedMeter(rules())
    expect(
      await meter.measure({ ...metered, supplier: { ...supplier, adoption: adoption('other') } }),
    ).toEqual({
      failure: { kind: 'invalid', field: 'supplier', reason: 'not-this-meter' },
    })
    expect(
      await meter.measure({
        ...metered,
        representation: { ...metered.representation, adoption: adoption('other') },
      }),
    ).toEqual({ failure: { kind: 'unsupported', field: 'representation', adapter: METER } })
    const reference = {
      storage: 'tests',
      key: 'image-1',
      mediaType: 'image/png',
      bytes: '1',
      digest: '0'.repeat(64),
    }
    expect(
      await meter.measure({
        ...metered,
        representation: {
          kind: 'pending-media',
          adoption: REPRESENTATION,
          tokenInput: units,
          media: [],
          references: [reference],
        },
      }),
    ).toMatchObject({ ok: { kind: 'deferred-media', references: [reference] } })
    expect(await createCalibratedMeter(rules({ contentOf: () => null })).measure(metered)).toEqual({
      failure: { kind: 'invalid', field: 'tokenInput', reason: 'schema' },
    })
  })

  it('sorts every object key before counting the family token input', async () => {
    const seen: string[] = []
    const observed: ModelTextTokenizer = {
      ...tokenizer,
      count: async segments => {
        for (const segment of segments) if (segment.kind === 'text') seen.push(segment.text)
        return tokenizer.count(segments)
      },
    }
    const value: JsonValue = {
      kind: 'object',
      entries: [
        { key: 'z', value: { kind: 'string', value: 'last' } },
        {
          key: 'messages',
          value: {
            kind: 'array',
            items: [
              {
                kind: 'object',
                entries: [
                  { key: 'z', value: { kind: 'string', value: 'tail' } },
                  { key: 'a', value: { kind: 'string', value: 'first' } },
                ],
              },
            ],
          },
        },
        { key: 'a', value: { kind: 'string', value: 'head' } },
      ],
    }
    const result = await createCalibratedMeter(
      rules({ tokens: { tokenizer: observed, form: 'as-written' } }),
    ).measure({ ...metered, representation: { ...metered.representation, tokenInput: value } })
    expect(result).toHaveProperty('ok.kind', 'complete')
    expect(seen).toEqual(['{"a":"head","messages":[{"a":"first","z":"tail"}],"z":"last"}'])
  })

  it.each([false, true])('owns the counted input across awaits (anchored=%s)', async anchored => {
    const text = { kind: 'string' as const, value: 'small' }
    const input = {
      ...metered,
      context: { ...metered.context, window: { ...metered.context.window } },
      representation: {
        kind: 'materialized' as const,
        adoption: REPRESENTATION,
        tokenInput: {
          kind: 'object' as const,
          entries: [{ key: 'messages', value: { kind: 'array' as const, items: [text] } }],
        },
        media: [],
        units: [U1],
        requestBytes: '22',
      },
    }
    const anchor = { covered: [U1], inputTotal: '100' }
    const calibration: MeterCalibration = { anchor: anchored ? anchor : null, outputs: [] }
    const expected = await createCalibratedMeter(rules()).measureCalibrated(input, calibration)
    const gate = Promise.withResolvers<void>()
    let calls = 0
    const delayed: ModelTextTokenizer = {
      ...tokenizer,
      count: async segments => {
        calls++
        if (calls === 1) await gate.promise
        return tokenizer.count(segments)
      },
    }
    const pending = createCalibratedMeter(
      rules({ tokens: { tokenizer: delayed, form: 'as-written' } }),
    ).measureCalibrated(input, calibration)
    expect(calls).toBe(1)
    text.value = 'L'.repeat(100_000)
    input.context.window.provided = '999999'
    input.representation.requestBytes = '100000'
    anchor.inputTotal = '999999'
    anchor.covered.length = 0
    gate.resolve()
    expect(await pending).toEqual(expected)
  })

  it('counts the text as written, or its NFKC form when the family asks for it', async () => {
    const written = writeJsonText(units)
    expect(written.normalize('NFKC').length).toBe(written.length + 1)
    expect(inputAmount(await createCalibratedMeter(rules()).measure(metered))).toBe(
      String(written.length),
    )
    expect(
      inputAmount(
        await createCalibratedMeter(rules({ tokens: { tokenizer, form: 'nfkc' } })).measure(
          metered,
        ),
      ),
    ).toBe(String(written.length + 1))
  })

  it('reports the anchor verdict only for a calibration with an anchor, and names the anchored method', async () => {
    const meter = createCalibratedMeter(rules())
    const plain = await meter.measure(metered)
    expect('ok' in plain && plain.ok.calibration).toBe(undefined)
    expect('ok' in plain && plain.ok.counting).toEqual([basis])
    const hit = await meter.measureCalibrated(metered, anchored('100'))
    if (!('ok' in hit)) throw new Error('the anchored measurement failed')
    expect(hit.ok.calibration).toEqual({ anchor: { kind: 'hit' } })
    expect(hit.ok.checks[0]?.measurement).toEqual({
      kind: 'estimate',
      amount: '100',
      margin: '0',
      method: { ...METER, name: `${METER.name}+${ANCHORED_METHOD}` },
      marginSource: adoption('margin'),
    })
  })

  it('refuses a supplier whose adoption differs from the record in any one field', async () => {
    const meter = createCalibratedMeter(rules())
    for (const field of ['owner', 'name', 'revision', 'digest'] as const)
      expect(
        await meter.measure({
          ...metered,
          supplier: {
            ...supplier,
            adoption: { ...supplier.adoption, [field]: `${supplier.adoption[field]}-other` },
          },
        }),
      ).toEqual({ failure: { kind: 'invalid', field: 'supplier', reason: 'not-this-meter' } })
  })

  const other = adoption('other-supplier')
  const evidence = adoption('evidence')
  const withContext = (context: MeasureInput['context']): MeasureInput => ({ ...metered, context })

  it('bounds the request input by the window, not the window less the output limit, with the upstream limit of this supplier', async () => {
    const measured = await createCalibratedMeter(rules()).measure(
      withContext({
        window: {
          provided: '1000',
          upstream: [
            { supplier: other, limit: { kind: 'finite', amount: '5', source: evidence } },
            {
              supplier: supplier.adoption,
              limit: { kind: 'finite', amount: '900', source: evidence },
            },
          ],
        },
        input: null,
        output: { provided: '100', upstream: [] },
        compactionTriggerPercent: '80',
      }),
    )
    const amount = String(writeJsonText(units).length)
    expect(measured).toMatchObject({ ok: { kind: 'complete' } })
    expect('ok' in measured && measured.ok.checks).toEqual([
      {
        supplier: supplier.adoption,
        metric: 'input-tokens',
        subject: 'request',
        measurement: {
          kind: 'estimate',
          amount,
          margin: '0',
          method: METER,
          marginSource: adoption('margin'),
        },
        limit: '1000',
        constraint: {
          profile: measure.profile,
          upstream: { kind: 'finite', amount: '900', source: evidence },
        },
      },
    ])
  })

  it('takes a separate input limit as the bound, and an unknown upstream when none names this supplier', async () => {
    const measured = await createCalibratedMeter(rules()).measure(
      withContext({
        window: { provided: '1000', upstream: [] },
        input: {
          provided: '500',
          upstream: [{ supplier: other, limit: { kind: 'unlimited', source: evidence } }],
        },
        output: { provided: '100', upstream: [] },
        compactionTriggerPercent: '80',
      }),
    )
    expect('ok' in measured && measured.ok.checks[0]).toMatchObject({
      limit: '500',
      constraint: { profile: measure.profile, upstream: { kind: 'unknown' } },
    })
  })

  it('adds one exact check per image for image-bytes, one for image-count, one for request-bytes, and one per voice for its bytes and its duration', async () => {
    const reference = (key: string) => ({
      storage: 'tests',
      key,
      mediaType: 'image/png',
      bytes: '1',
      digest: '0'.repeat(64),
    })
    const image = (key: string, bytes: string) =>
      ({
        reference: reference(key),
        bytes,
        mediaType: 'image/png',
        kind: 'image',
        widthPixels: '1',
        heightPixels: '1',
      }) as const
    const voice = {
      reference: reference('voice-1'),
      bytes: '30',
      mediaType: 'audio/wav',
      kind: 'voice',
      durationMs: '10',
      sampleRate: '8000',
      channels: '1',
    } as const
    const file = {
      reference: reference('file-1'),
      bytes: '40',
      mediaType: 'application/pdf',
      kind: 'file',
    } as const
    const limit = (metric: MeasureInput['limits'][number]['metric'], provided: string) => ({
      metric,
      provided,
      upstream: [
        {
          supplier: supplier.adoption,
          limit: { kind: 'finite', amount: provided, source: evidence },
        } as const,
      ],
    })
    const limits = [
      limit('image-bytes', '100'),
      limit('image-count', '4'),
      limit('request-bytes', '64'),
      limit('voice-bytes', '1000'),
      limit('voice-duration-ms', '1000'),
      limit('file-bytes', '2000'),
    ]
    const media = [image('image-1', '11'), voice, image('image-2', '12'), file]
    const measured = await createCalibratedMeter(rules()).measure({
      ...metered,
      limits,
      representation: { ...metered.representation, media },
    })
    const exact = (metric: string, subject: string, amount: string, provided: string) => ({
      supplier: supplier.adoption,
      metric,
      subject,
      measurement: { kind: 'exact', amount, method: adoption('media') },
      limit: provided,
      constraint: {
        profile: measure.profile,
        upstream: { kind: 'finite', amount: provided, source: evidence },
      },
    })
    expect('ok' in measured && measured.ok.checks.slice(1)).toEqual([
      exact('image-bytes', 'image-1', '11', '100'),
      exact('image-bytes', 'image-2', '12', '100'),
      exact('image-count', 'request', '2', '4'),
      exact('request-bytes', 'request', '7', '64'),
      exact('voice-bytes', 'voice-1', '30', '1000'),
      exact('voice-duration-ms', 'voice-1', '10', '1000'),
      exact('file-bytes', 'file-1', '40', '2000'),
    ])
    // Pending media are read at the send, each within the limit: an original over it is no excess here.
    // The duration of a voice is known from its block before it is read.
    const over = [
      image('image-1', '5000'),
      image('image-2', '12'),
      { ...voice, bytes: '5000' },
      { ...file, bytes: '5000' },
    ]
    const pending = await createCalibratedMeter(rules()).measure({
      ...metered,
      limits,
      representation: {
        kind: 'pending-media',
        adoption: REPRESENTATION,
        tokenInput: metered.representation.tokenInput,
        media: over,
        references: [
          reference('image-1'),
          reference('image-2'),
          reference('voice-1'),
          reference('file-1'),
        ],
      },
    })
    expect('ok' in pending && pending.ok.checks.slice(1)).toEqual([
      exact('image-count', 'request', '2', '4'),
      exact('voice-duration-ms', 'voice-1', '10', '1000'),
    ])
  })

  it('reports a failed count as unavailable, with the tokenizer as the dependency', async () => {
    const failing: ModelTextTokenizer = {
      ...tokenizer,
      count: async () => ({ failure: { kind: 'unsupported-token', name: '<|x|>' } }),
    }
    expect(
      await createCalibratedMeter(
        rules({ tokens: { tokenizer: failing, form: 'as-written' } }),
      ).measure(metered),
    ).toEqual({
      failure: { kind: 'unavailable', dependency: 'tokenizer', diagnostic: 'unsupported-token' },
    })
  })

  it('hands the reasoning flags of the family units to the arithmetic: an uncounted reasoning unit is unavailable', async () => {
    const meter = createCalibratedMeter(rules({ contentOf: () => [{ reasoning: true }] }))
    expect(await meter.measure(metered)).toEqual({
      failure: { kind: 'unavailable', dependency: 'family', diagnostic: 'reasoning-not-countable' },
    })
  })
  it('waits for the complete asynchronous count before returning a complete budget', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<ModelTextTokenizer['count']>>>()
    const delayed: ModelTextTokenizer = { ...tokenizer, count: () => pending.promise }
    const meter = createCalibratedMeter(
      rules({ tokens: { tokenizer: delayed, form: 'as-written' } }),
    )
    let settled = false
    const result = meter.measure(metered).then(value => {
      settled = true
      return value
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    pending.resolve({ ok: { tokens: '123' } })
    const measured = await result
    expect(inputAmount(measured)).toBe('123')
    expect('ok' in measured && measured.ok.kind).toBe('complete')
  })

  it('measures through a gateway meter exactly as through the calibrated meter its record implies', async () => {
    const owner = 'family'
    const amounts = new Set<string>()
    for (const form of ['as-written', 'nfkc'] as const)
      for (const coldRequestTokens of [undefined, '7']) {
        const gateway = {
          ...record,
          profile: {
            input: ['text'],
            output: ['text'],
            context: {
              window: { provided: '1', upstream: { kind: 'unknown' } },
              input: null,
              output: { provided: '1', upstream: { kind: 'unknown' } },
            },
            limits: [],
            evidence: 'tests',
          },
          meter: {
            tokenizer: tokenizer.definition,
            ...(coldRequestTokens === undefined ? {} : { coldRequestTokens }),
          },
        } as const
        const representation = componentAdoption(owner, gateway, 'representation')
        const input = {
          ...metered,
          supplier: { ...supplier, adoption: recordAdoption(owner, gateway) },
          representation: { ...metered.representation, adoption: representation },
        }
        const meter = createGatewayMeter({
          owner,
          record: gateway,
          tokenizer,
          margin: { percent: '0', source: adoption('margin') },
          outputGroup: OUTPUT_GROUP,
          uncountable: 'reasoning-not-countable',
          form,
          contentOf: rules().contentOf,
          imageTokens: rules().imageTokens,
          represent: () => ({ tokenInput: units, units: [U1] }),
        })
        const reference = createCalibratedMeter({
          ...rules(),
          owner,
          supplier: recordAdoption(owner, gateway),
          adoptions: {
            meter: componentAdoption(owner, gateway, 'meter'),
            representation,
            media: componentAdoption(owner, gateway, 'media'),
          },
          basis: countingBasis(owner, gateway),
          ...(coldRequestTokens === undefined ? {} : { coldRequestTokens }),
          tokens: { tokenizer, form },
        })
        const expected = await reference.measure(input)
        expect('ok' in expected).toBe(true)
        expect(await meter.instance.measure(input)).toEqual(expected)
        expect(meter.instance.basis).toEqual(countingBasis(owner, gateway))
        expect(meter.represent({} as never)).toEqual({
          adoption: representation,
          tokenInput: units,
          units: [U1],
        })
        amounts.add(JSON.stringify(inputAmount(expected)))
      }
    expect(amounts.size).toBe(4)
  })
})

describe('the digest of a growing token input', () => {
  const shape = { instructionRole: 'system', imageDetail: 'auto', files: false }
  const turnOf = (at: number) =>
    freezeThrough({
      role: at % 2 === 1 ? 'assistant' : 'user',
      message: `m${at}`,
      blocks: [{ kind: 'text', text: `say "${at}" é😀 `.repeat(40) }],
      replay: { kind: 'none' },
    })
  const turns = Array.from({ length: 80 }, (_, at) => turnOf(at))
  const measured = (count: number): MeasureInput => ({
    ...measure,
    representation: {
      ...measure.representation,
      ...chatRepresentation(
        {
          instruction: [{ kind: 'text', text: 'rules' }],
          turns: turns.slice(0, count),
          tools: [],
          toolChoice: 'auto',
          applied: [],
        } as never,
        shape,
      ),
    },
  })
  const reference = (input: MeasureInput, calibration: MeterCalibration) => {
    const sortedText = writeJsonText(sortedJson(input.representation.tokenInput))
    const fixed = {
      profile: input.profile,
      supplier: input.supplier,
      context: input.context,
      limits: input.limits,
      parameters: input.parameters,
      representation: {
        adoption: input.representation.adoption,
        tokenInput: sortedText,
        media: input.representation.media,
      },
      calibration:
        calibration.anchor === null && calibration.outputs.length === 0 ? undefined : calibration,
    }
    return createHash('sha256').update(JSON.stringify(fixed)).digest('hex')
  }

  it('is the digest of the whole input, at every length and calibration', () => {
    for (const count of [0, 1, 2, 40, 79, 80])
      for (const calibration of [NO_CALIBRATION, anchored('100')]) {
        const input = measured(count)
        expect(calibratedDigest({ measure: input, calibration })).toBe(
          reference(input, calibration),
        )
      }
  })

  it('hashes a longer input from where the shorter one ended', () => {
    calibratedDigest({ measure: measured(79), calibration: NO_CALIBRATION })
    const longer = measured(80)
    const update = vi.spyOn(Hash.prototype, 'update')
    const digest = calibratedDigest({ measure: longer, calibration: NO_CALIBRATION })
    const hashed = update.mock.calls.reduce((sum, [text]) => sum + String(text).length, 0)
    update.mockRestore()
    expect(digest).toBe(reference(longer, NO_CALIBRATION))
    expect(hashed).toBeLessThan(writeJsonText(longer.representation.tokenInput).length / 10)
  })

  it('is the digest of the whole text when the messages are all the input has', () => {
    const alone = (count: number): MeasureInput => {
      const input = measured(count)
      const { tokenInput } = input.representation
      const entries =
        tokenInput.kind === 'object'
          ? tokenInput.entries.filter(each => each.key === 'messages')
          : []
      const only = sealJson<JsonValue>({ kind: 'object', entries })
      return { ...input, representation: { ...input.representation, tokenInput: only } }
    }
    calibratedDigest({ measure: alone(9), calibration: NO_CALIBRATION })
    const longer = alone(10)
    const digest = calibratedDigest({ measure: longer, calibration: NO_CALIBRATION })
    expect(digest).toBe(reference(longer, NO_CALIBRATION))
  })
})

describe('the units a token input keeps', () => {
  const view = (turns: readonly unknown[], instruction: string) =>
    ({
      instruction: [{ kind: 'text', text: instruction }],
      turns,
      tools: [],
      toolChoice: 'auto',
      applied: [],
    }) as never
  const turnsOf = () =>
    Array.from({ length: 4 }, (_, at) => ({
      role: at % 2 === 1 ? 'assistant' : 'user',
      message: `m${at}`,
      blocks: [
        { kind: 'text', text: `t${at}` },
        { kind: 'image', mediaType: 'image/png' },
        { kind: 'file' },
      ],
      replay: at % 2 === 1 ? { kind: 'plain', text: `why ${at}` } : { kind: 'none' },
    }))
  const shapes = [
    { instructionRole: 'system', imageDetail: 'low', files: true },
    { instructionRole: 'developer', imageDetail: null, files: false },
    { instructionRole: 'system', imageDetail: 'auto', files: false },
    { instructionRole: 'system', imageDetail: 'low', files: false },
    { instructionRole: 'system', imageDetail: null, files: false },
  ]

  it('are the units a fresh representation writes, for every shape and instruction', () => {
    const kept = turnsOf().map(turn => freezeThrough(turn))
    for (const instruction of ['rules', 'other rules', 'rules'])
      for (const shape of [...shapes, ...shapes]) {
        const now = chatRepresentation(view(kept, instruction), shape)
        const fresh = chatRepresentation(view(turnsOf(), instruction), shape)
        expect(writeJsonText(now.tokenInput)).toBe(writeJsonText(fresh.tokenInput))
        expect(now.units).toEqual(fresh.units)
        const [first] = (JSON.parse(writeJsonText(now.tokenInput)) as { messages: unknown[] })
          .messages
        expect(first).toEqual({
          role: shape.instructionRole,
          content: [{ type: 'text', text: instruction }],
        })
      }
  })

  it('writes a turn that is not frozen anew, so a change in it shows', () => {
    const shape = shapes[0] ?? { instructionRole: 'system', imageDetail: null, files: false }
    const [turn] = turnsOf()
    if (turn === undefined) throw new Error('fixture turn')
    chatRepresentation(view([turn], 'rules'), shape)
    turn.blocks[0] = { kind: 'text', text: 'changed' }
    expect(writeJsonText(chatRepresentation(view([turn], 'rules'), shape).tokenInput)).toContain(
      'changed',
    )
  })
})
