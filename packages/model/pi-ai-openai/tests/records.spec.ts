import { describe, expect, it } from 'vitest'
import { defineFamily, RECORD_FACTS, recordAdoption } from '@omne-harness/pi-ai-transport'
import { O200K_PROXY_TOKENIZER } from '@omne-harness/pi-ai-transport/family-kit'
import {
  OPENAI_LIVE_RECORDS,
  officialOpenAiLiveProfiles,
  OPENAI_OWNER,
  OPENAI_REASONING_FORMAT,
  OPENAI_RECORDS,
  type OpenAiChatRecord,
  type OpenAiRecord,
  type OpenAiResponsesRecord,
} from '@omne-harness/pi-ai-openai'
import { RETRY } from './support/openai.ts'

// The models OpenAI serves through OpenRouter; the one it serves itself has its own block below.
const RECORDS: readonly OpenAiRecord[] = OPENAI_RECORDS.filter(
  record => record.route.provider === 'openrouter',
)
const DIRECT: readonly OpenAiRecord[] = OPENAI_RECORDS.filter(
  record => record.route.provider !== 'openrouter',
)
const CHAT_RECORDS = RECORDS.filter((record): record is OpenAiChatRecord => !('engine' in record))
const RESPONSES_RECORDS = RECORDS.filter(
  (record): record is OpenAiResponsesRecord => 'engine' in record,
)

const SEALED = {
  'openai/gpt-6-astra-pro': ['astra', 'astra-patch', 'unknown'],
  'openai/gpt-6-sol-pro': ['standard', 'sol-luna-auto-proxy', 'unknown'],
  'openai/gpt-6-luna': ['standard', 'sol-luna-auto-proxy', 'inherited'],
  'openai/gpt-6-luna-pro': ['standard', 'sol-luna-auto-proxy', 'unknown'],
  'openai/gpt-5.6-terra': ['standard', 'gpt56-patch', 'inherited'],
  'openai/gpt-5.6-terra-pro': ['standard', 'gpt56-patch', 'unknown'],
  'openai/gpt-5.6-luna': ['standard', 'gpt56-patch', 'inherited'],
  'openai/gpt-5.6-luna-pro': ['standard', 'gpt56-patch', 'unknown'],
} as const

const ADDED = {
  'openai/gpt-6.1-sol': ['astra', 'sol-luna-auto-proxy', 'inherited'],
  'openai/gpt-6.1-terra': ['standard', 'sol-luna-auto-proxy', 'inherited'],
  'openai/gpt-6.2-astra': ['astra', 'sol-luna-auto-proxy', 'inherited'],
  'openai/gpt-6.2-sol': ['astra', 'sol-luna-auto-proxy', 'inherited'],
  'openai/gpt-6.3-astra': ['astra', 'sol-luna-auto-proxy', 'inherited'],
  'openai/gpt-6.2-astra-pro': ['astra', 'sol-luna-auto-proxy', 'unknown'],
  'openai/gpt-6.2-sol-pro': ['astra', 'sol-luna-auto-proxy', 'unknown'],
  'openai/gpt-6.1-terra-pro': ['astra', 'sol-luna-auto-proxy', 'unknown'],
} as const

const MODELS = { ...SEALED, ...ADDED }

// Each model at the revision of its current record; a record changes its revision when its data
// changes, so the adoption digest of an older revision never names new data.
const REVISIONS = {
  'openai/gpt-6.3-astra': '2',
  'openai/gpt-6.2-astra': '5',
  'openai/gpt-6.2-sol': '5',
  'openai/gpt-6.1-sol': '6',
  'openai/gpt-6.1-terra': '6',
  'openai/gpt-5.6-terra': '6',
  'openai/gpt-6-luna': '6',
  'openai/gpt-5.6-luna': '7',
  'openai/gpt-6-astra-pro': '2',
  'openai/gpt-6-sol-pro': '2',
  'openai/gpt-6-luna-pro': '2',
  'openai/gpt-6.2-astra-pro': '1',
  'openai/gpt-6.2-sol-pro': '1',
  'openai/gpt-6.1-terra-pro': '1',
  'openai/gpt-5.6-terra-pro': '2',
  'openai/gpt-5.6-luna-pro': '2',
} as const

// The GPT-6.3 records, measured on their own day: their stream and their output schema alike.
const GPT63: Readonly<Record<string, { stream: string; schema: string }>> = {
  'openai/gpt-6.3-astra': { stream: '2026-12-12', schema: '2026-12-12' },
  'gpt-6.3-astra': { stream: '2026-12-12', schema: '2026-12-12' },
}

// The Pro models measured request by request, so the only chat records that name their sources.
const PRO: Readonly<Record<string, string>> = {
  'openai/gpt-6.2-astra-pro': '2027-01-01',
  'openai/gpt-6.2-sol-pro': '2027-01-01',
  'openai/gpt-6.1-terra-pro': '2027-01-01',
}

// The facts a record cites its own stream for; whether it holds a reply to an output schema was measured apart.
const STREAM_FACTS = RECORD_FACTS.filter(fact => fact !== 'output-schema')

const EFFORTS = {
  standard: ['none', 'low', 'medium', 'high', 'max'],
  astra: ['low', 'medium', 'high', 'max'],
} as const

function sealedOf(record: OpenAiRecord) {
  const sealed = Object.entries(MODELS).find(([name]) => name === record.name)?.[1]
  if (sealed === undefined) throw new Error(`no sealed or added row for ${record.name}`)
  return sealed
}

describe('the migrated models', () => {
  it('has one current record per model, at its revision, and nothing else', () => {
    expect(RECORDS.map(record => `${record.name}/${record.revision}`).toSorted()).toEqual(
      Object.entries(REVISIONS)
        .map(([name, revision]) => `${name}/${revision}`)
        .toSorted(),
    )
    expect(Object.keys(REVISIONS).toSorted()).toEqual(Object.keys(MODELS).toSorted())
    for (const record of RECORDS) {
      expect(record.status).toBe('current')
      expect(record.route).toEqual({ provider: 'openrouter', model: record.name })
    }
  })

  it.each(RECORDS.map(record => [record.name, record] as const))(
    '%s keeps its sealed image rule and, on chat-completions, its usage scope',
    (_name, record) => {
      const [, image, scope] = sealedOf(record)
      expect(record.meter.image).toBe(`${image}/1`)
      if ('engine' in record) expect(record).not.toHaveProperty('rules')
      else {
        expect(scope).toBe('unknown')
        expect(record.rules.usage).toBe('unknown-scope/1')
      }
    },
  )

  it.each(RECORDS.map(record => [record.name, record] as const))(
    '%s supports the sealed efforts except none, each written as itself',
    (_name, record) => {
      const rule = record.parameters['reasoning-effort']
      if (rule.support !== 'supported') throw new Error('reasoning effort must be supported')
      const supported = Object.entries(rule.wire)
        .filter(([, wire]) => wire !== 'unsupported')
        .map(([value]) => value)
      const sealed = EFFORTS[sealedOf(record)[0]].filter(value => value !== 'none')
      expect(rule.wire.none).toBe('unsupported')
      expect(supported.toSorted()).toEqual(sealed.toSorted())
      for (const [value, wire] of Object.entries(rule.wire))
        if (wire !== 'unsupported') expect(wire).toEqual({ field: 'reasoning.effort', value })
    },
  )

  it('says in the evidence of GPT-6.1 Terra and the two GPT-6.2 models that their image rule is an inference', () => {
    for (const name of ['openai/gpt-6.1-terra', 'openai/gpt-6.2-astra', 'openai/gpt-6.2-sol']) {
      const record = RECORDS.find(item => item.name === name)
      expect(record?.profile.evidence, name).toContain(
        'The image rule sol-luna-auto-proxy/1 is an inference',
      )
    }
  })

  it('says nothing inferred in the evidence of GPT-6.1 Sol', () => {
    const sol = RECORDS.find(record => record.name === 'openai/gpt-6.1-sol')
    expect(sol?.profile.evidence).not.toContain('inference')
  })

  it('gives the two GPT-6.2 models the endpoint profile and the Sol and Luna image meter, with the endpoint metadata of 2026-11-18', () => {
    const finite = (amount: string) => ({ provided: amount, upstream: { kind: 'finite', amount } })
    for (const name of ['openai/gpt-6.2-astra', 'openai/gpt-6.2-sol']) {
      const record = RECORDS.find(item => item.name === name)
      expect(record?.meter, name).toEqual({
        representation: 'openai-visible-json/1',
        text: 'o200k-proxy/1',
        image: 'sol-luna-auto-proxy/1',
        tokenizer: O200K_PROXY_TOKENIZER,
      })
      expect({ ...record?.profile, evidence: '' }, name).toEqual({
        input: ['text', 'image'],
        output: ['text'],
        context: { window: finite('1050000'), input: finite('922000'), output: finite('128000') },
        limits: [
          { metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } },
          { metric: 'image-count', provided: '1500', upstream: { kind: 'finite', amount: '1500' } },
        ],
        evidence: '',
      })
      expect(record?.profile.evidence, name).toContain(
        `OpenRouter endpoint metadata observed 2026-11-18 for ${name}`,
      )
    }
  })

  it('turns the sealed parameter drops into explicit unsupported entries', () => {
    for (const record of RECORDS) {
      for (const kind of [
        'temperature',
        'top-p',
        'stop',
        'seed',
        'frequency-penalty',
        'presence-penalty',
      ] as const)
        expect(record.parameters[kind]).toEqual({ support: 'unsupported' })
      expect(record.parameters['max-output-tokens']).toEqual({
        support: 'supported',
        default: { kind: 'absent' },
        accept: { max: '128000' },
        wire: { field: 'max_tokens' },
      })
    }
  })

  it('keeps the sealed capabilities: text and image in (and speech on GPT-6.3), text out, 922000 input, 128000 output', () => {
    const image = { metric: 'image-bytes', provided: '4194304', upstream: { kind: 'unknown' } }
    const count = {
      metric: 'image-count',
      provided: '1500',
      upstream: { kind: 'finite', amount: '1500' },
    }
    const speech = [
      { metric: 'voice-bytes', provided: '37748736', upstream: { kind: 'unknown' } },
      { metric: 'voice-duration-ms', provided: '1200000', upstream: { kind: 'unknown' } },
    ]
    for (const record of RECORDS) {
      const voice = record.name in GPT63
      expect(record.profile.input).toEqual(voice ? ['text', 'image', 'voice'] : ['text', 'image'])
      expect(record.profile.output).toEqual(['text'])
      expect(record.profile.context.input?.provided).toBe('922000')
      expect(record.profile.context.output.provided).toBe('128000')
      expect(record.profile.context.window.provided).toBe('1050000')
      expect(record.profile.limits).toEqual(voice ? [image, count, ...speech] : [image, count])
    }
  })
})

describe('the wire data', () => {
  it('puts the models of its rows on the Responses interface and leaves the Pro models on chat-completions', () => {
    expect(RESPONSES_RECORDS.map(record => record.name).toSorted()).toEqual(
      [
        'openai/gpt-6.3-astra',
        'openai/gpt-6.2-astra',
        'openai/gpt-6.2-sol',
        'openai/gpt-6.1-sol',
        'openai/gpt-6.1-terra',
        'openai/gpt-5.6-terra',
        'openai/gpt-6-luna',
        'openai/gpt-5.6-luna',
      ].toSorted(),
    )
    expect(CHAT_RECORDS.map(record => record.name).toSorted()).toEqual(
      [
        'openai/gpt-6-astra-pro',
        'openai/gpt-6-sol-pro',
        'openai/gpt-6-luna-pro',
        'openai/gpt-6.2-astra-pro',
        'openai/gpt-6.2-sol-pro',
        'openai/gpt-6.1-terra-pro',
        'openai/gpt-5.6-terra-pro',
        'openai/gpt-5.6-luna-pro',
      ].toSorted(),
    )
    for (const record of RESPONSES_RECORDS) expect(record.engine).toBe('responses')
  })

  it('pins OpenAI behind OpenRouter on chat-completions, writes the instruction as system and reminders as developer, compact content and store false', () => {
    for (const record of CHAT_RECORDS) {
      expect(record.serving).toEqual({ order: ['openai'], reports: ['OpenAI', 'openai'] })
      expect(record.wire.roles).toEqual({ instruction: 'system', reminder: 'developer' })
      expect(record.wire.content).toBe('compact')
      expect(record.wire.cache).toEqual(
        record.name in PRO ? { kind: 'automatic', lifetime: null } : { kind: 'none' },
      )
      expect(record.wire.fixed).toEqual([{ field: 'store', value: false }])
      expect(record.wire.image).toEqual({
        mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
        detail: 'auto',
      })
      expect(record.extensions).toEqual([])
    }
  })

  it('pins the one OpenAI upstream on the Responses interface: a developer message, automatic caching keyed by the session, four image types, automatic summaries, 64-character tool names', () => {
    for (const record of RESPONSES_RECORDS) {
      expect(record.serving).toEqual({ order: ['openai'], reports: ['OpenAI'] })
      const { file, voice, ...wire } = record.wire
      expect(file).toEqual(
        record.name === 'openai/gpt-5.6-luna'
          ? { mediaTypes: ['application/pdf'], maxBytes: 33554432 }
          : undefined,
      )
      expect(voice).toEqual(
        record.name in GPT63 ? { mediaTypes: ['audio/wav', 'audio/mpeg'] } : undefined,
      )
      expect(wire).toEqual({
        system: 'developer',
        // How long OpenRouter keeps a GPT-6.3 prefix was not measured, so its record states no lifetime.
        cache: { kind: 'automatic', lifetime: record.name in GPT63 ? null : '1200' },
        image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
        reasoning: { summary: 'auto' },
        toolNames: { rule: 'underscore/1', maxLength: 64 },
      })
      expect(record.extensions).toEqual([])
      expect(record.accepts).toEqual({ forcedToolChoice: true, endsWithAssistant: true })
    }
  })

  it('declares the default replay of each model and the reasoning format of its interface', () => {
    for (const record of CHAT_RECORDS) {
      expect(record.replay).toEqual({
        declaration: {},
        formats: { produces: 'openai-responses-v1', accepts: ['openai-responses-v1'] },
      })
      expect(record.rules.reasoning).toBe('openai-encrypted/1')
    }
    expect(OPENAI_REASONING_FORMAT).toBe('openai-responses-items-v1')
    for (const record of RESPONSES_RECORDS) {
      expect(record.replay.declaration).toEqual({})
      expect(record.replay.formats).toEqual({
        produces: 'openai-responses-items-v1',
        accepts: ['openai-responses-items-v1'],
      })
    }
  })

  it('binds the reasoning of GPT-6.3 Astra and the two GPT-6.2 models to the prefix and of the other five to nothing', () => {
    expect(
      Object.fromEntries(RESPONSES_RECORDS.map(record => [record.name, record.replay.binding])),
    ).toEqual({
      'openai/gpt-6.3-astra': 'prefix',
      'openai/gpt-6.2-astra': 'prefix',
      'openai/gpt-6.2-sol': 'prefix',
      'openai/gpt-6.1-sol': 'none',
      'openai/gpt-6.1-terra': 'none',
      'openai/gpt-5.6-terra': 'none',
      'openai/gpt-6-luna': 'none',
      'openai/gpt-5.6-luna': 'none',
    })
  })

  it.each(RESPONSES_RECORDS.map(record => [record.name, record] as const))(
    '%s cites for every fact its own stream on the Responses interface, measured on its day',
    (_name, record) => {
      const stream = `packages/model/pi-ai-openai/tests/fixtures/records/${encodeURIComponent(record.name)}/${record.revision}/stream.sse`
      const measured = GPT63[record.name] ?? { stream: '2026-11-18', schema: '2026-12-04' }
      expect(Object.keys(record.provenance).toSorted()).toEqual([...RECORD_FACTS].toSorted())
      for (const fact of STREAM_FACTS)
        expect(record.provenance[fact], fact).toMatchObject({
          measuredAt: measured.stream,
          evidence: stream,
        })
      expect(record.provenance['output-schema']).toMatchObject({
        measuredAt: measured.schema,
        evidence: 'packages/model/pi-ai-openai/tests/fixtures/observations/output-schema.json',
        note: expect.stringMatching(/\S/u),
      })
      for (const fact of [
        'efforts',
        'reasoning-off',
        'forced-tool-choice',
        'ends-with-assistant',
        'replay-binding',
        'cache',
        'system-placement',
      ] as const)
        expect(record.provenance[fact].note, fact).toMatch(/\S/u)
    },
  )

  it('cites for every fact of a measured Pro model its own stream, and leaves the migrated ones without sources', () => {
    for (const record of CHAT_RECORDS) {
      const day = PRO[record.name]
      if (day === undefined) {
        expect(record, record.name).not.toHaveProperty('provenance')
        continue
      }
      expect(Object.keys(record.provenance ?? {}).toSorted()).toEqual([...RECORD_FACTS].toSorted())
      for (const fact of RECORD_FACTS)
        expect(record.provenance?.[fact], `${record.name} ${fact}`).toMatchObject({
          measuredAt: day,
          evidence:
            fact === 'output-schema'
              ? 'packages/model/pi-ai-openai/tests/fixtures/observations/output-schema.json'
              : `packages/model/pi-ai-openai/tests/fixtures/records/${encodeURIComponent(record.name)}/${record.revision}/stream.sse`,
          note: expect.stringMatching(/\S/u),
        })
    }
  })

  it('names the o200k proxy tokenizer of this package', () => {
    for (const record of RECORDS) {
      expect(record.meter.tokenizer.adoption.owner).toBe(OPENAI_OWNER)
      expect(record.meter.tokenizer.implementation).toMatchObject({
        name: 'js-tiktoken',
        revision: '1.0.21',
      })
    }
  })
})

describe('purity and adoption', () => {
  it('the records are plain data that defineFamily accepts, with one digest each', () => {
    const acquire = async () =>
      ({ failure: { kind: 'unavailable', dependency: 'none', diagnostic: 'test' } }) as const
    expect(() => defineFamily({ owner: OPENAI_OWNER, records: RECORDS, acquire })).not.toThrow()
    const digests = RECORDS.map(record => recordAdoption(OPENAI_OWNER, record).digest)
    expect(new Set(digests).size).toBe(RECORDS.length)
  })

  it('a change of a rule name or of the evidence changes the adoption of a chat record', () => {
    const [record] = CHAT_RECORDS
    if (record === undefined) throw new Error('no chat record')
    const before = recordAdoption(OPENAI_OWNER, record).digest
    const rule: OpenAiChatRecord = {
      ...record,
      rules: {
        ...record.rules,
        reasoning: record.rules.reasoning === 'none/1' ? 'openai-encrypted/1' : 'none/1',
      },
    }
    const evidence: OpenAiChatRecord = {
      ...record,
      profile: { ...record.profile, evidence: 'other' },
    }
    expect(recordAdoption(OPENAI_OWNER, rule).digest).not.toBe(before)
    expect(recordAdoption(OPENAI_OWNER, evidence).digest).not.toBe(before)
  })

  it('a change of the replay binding, of what the model accepts or of a source changes the adoption of a Responses record', () => {
    const [record] = RESPONSES_RECORDS
    if (record === undefined) throw new Error('no Responses record')
    const before = recordAdoption(OPENAI_OWNER, record).digest
    const binding: OpenAiResponsesRecord = {
      ...record,
      replay: { ...record.replay, binding: record.replay.binding === 'prefix' ? 'none' : 'prefix' },
    }
    const accepts: OpenAiResponsesRecord = {
      ...record,
      accepts: { ...record.accepts, endsWithAssistant: !record.accepts.endsWithAssistant },
    }
    const source: OpenAiResponsesRecord = {
      ...record,
      provenance: {
        ...record.provenance,
        cache: { ...record.provenance.cache, measuredAt: '2026-11-19' },
      },
    }
    expect(recordAdoption(OPENAI_OWNER, binding).digest).not.toBe(before)
    expect(recordAdoption(OPENAI_OWNER, accepts).digest).not.toBe(before)
    expect(recordAdoption(OPENAI_OWNER, source).digest).not.toBe(before)
  })
})

function directRecord(name: string): OpenAiResponsesRecord {
  const found = DIRECT.find(record => record.name === name)
  if (found === undefined || !('engine' in found)) throw new Error(`no direct record ${name}`)
  return found
}

describe('the models OpenAI serves itself', () => {
  it('are gpt-6.3-astra and gpt-6-luna, current, on the Responses interface with no gateway pin', () => {
    expect(
      DIRECT.map(record => [record.name, record.revision, record.status, record.route]),
    ).toEqual([
      ['gpt-6.3-astra', '2', 'current', { provider: 'openai', model: 'gpt-6.3-astra' }],
      ['gpt-6-luna', '4', 'current', { provider: 'openai', model: 'gpt-6-luna' }],
    ])
    for (const record of DIRECT) if ('engine' in record) expect(record.serving).toBeNull()
  })

  it('prices the two direct records at the published list of the same model, by tier, in usd', () => {
    const prices = DIRECT.map(record => ('price' in record ? record.price : undefined))
    expect(prices.map(price => [price?.unit, price?.tiers.map(tier => tier.fromPrompt)])).toEqual([
      ['usd', ['0', '272000']],
      ['usd', ['0', '272000']],
    ])
    expect(prices[0]?.tiers[0]).toEqual({
      fromPrompt: '0',
      input: '0.000008',
      cacheRead: '0.0000004',
      cacheWrite: '0.00001',
      output: '0.00004',
    })
    for (const price of prices)
      expect(price?.evidence).toContain('https://openrouter.ai/api/v1/models')
  })

  it('gives gpt-6.3-astra the wire of its gateway record and video read through the client, the prefix binding and the parameters, its facts measured at OpenAI on 2026-12-12', () => {
    const astra = directRecord('gpt-6.3-astra')
    const gateway = RESPONSES_RECORDS.find(record => record.name === 'openai/gpt-6.3-astra')
    expect(astra.wire).toEqual({ ...gateway?.wire, video: { read: 'client' } })
    expect(gateway?.wire.video).toBeUndefined()
    expect(astra.profile.input).toEqual(['text', 'image', 'voice'])
    expect(astra.profile.evidence).toContain('input_video_reference')
    expect(astra.parameters).toEqual(gateway?.parameters)
    expect(astra.replay.binding).toBe('prefix')
    const evidence = 'packages/model/pi-ai-openai/tests/fixtures/records/gpt-6.3-astra/2/stream.sse'
    for (const fact of STREAM_FACTS)
      expect(astra.provenance[fact]).toMatchObject({ measuredAt: '2026-12-12', evidence })
    expect(astra.provenance.efforts.note).toContain("Supported values are: 'low', 'medium'")
    expect(astra.provenance['usage-fields'].note).toContain('no cost')
  })

  it('keeps gpt-6-luna on its own wire, with no output schema since the route was not measured with one', () => {
    const luna = directRecord('gpt-6-luna')
    expect(luna.serving).toBeNull()
    expect(luna.wire).toEqual({
      system: 'developer',
      cache: { kind: 'automatic', lifetime: null },
      image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
      reasoning: { summary: 'auto' },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    })
    expect(luna.accepts).toEqual({ forcedToolChoice: true, endsWithAssistant: true })
    expect(luna.replay.binding).toBe('none')
    // The direct route was not measured with an output schema, so it does not offer one.
    expect(luna.parameters).toEqual({
      ...OPENAI_RECORDS.find(r => r.name === 'openai/gpt-6-luna')?.parameters,
      'output-schema': { support: 'unsupported' },
    })
  })

  it('cites for every fact of gpt-6-luna its own stream at OpenAI, measured 2026-11-27, and says how the stream ends', () => {
    const luna = directRecord('gpt-6-luna')
    const evidence = 'packages/model/pi-ai-openai/tests/fixtures/records/gpt-6-luna/4/stream.sse'
    expect(Object.keys(luna.provenance).toSorted()).toEqual([...RECORD_FACTS].toSorted())
    expect(luna.provenance['output-schema']).toMatchObject({
      measuredAt: '2026-12-04',
      note: expect.stringContaining('not measured'),
    })
    for (const fact of STREAM_FACTS)
      expect(luna.provenance[fact]).toMatchObject({ measuredAt: '2026-11-27', evidence })
    expect(luna.provenance.engine.note).toContain('with no end marker')
    expect(luna.provenance['usage-fields'].note).toContain('no cost')
  })
})

const LIVE = OPENAI_LIVE_RECORDS.find(each => each.name === 'gpt-live-1.1')

describe('the live record of gpt-live-1.1', () => {
  it('states the four limits of a session, each with where it was measured or read', () => {
    expect(LIVE?.revision).toBe('5')
    const limits = LIVE?.live.limits
    expect(limits === undefined ? null : Object.keys(limits)).toEqual([
      'instructionsTokens',
      'historyMessages',
      'historyTokens',
      'commandTokens',
    ])
    expect(limits?.instructionsTokens.max).toBe('16384')
    expect(limits?.historyMessages.max).toBe('128')
    expect(limits?.historyTokens.max).toBe('8192')
    expect(limits?.commandTokens.max).toBe('500')
    expect(limits?.historyMessages.evidence).toMatch(/^measured 2026-12-07/)
    expect(limits?.historyTokens.evidence).toMatch(/^measured 2026-12-07/)
    for (const each of [limits?.instructionsTokens, limits?.commandTokens])
      expect(each?.evidence).toMatch(/^measured 2026-12-28/)
  })

  it('states how the upstream counts, measured on both sides of the limit, and its profile says so', () => {
    const counting = LIVE?.live.counting
    expect(counting?.tokenizer.vocabulary.name).toBe('o200k_base')
    expect(counting?.evidence).toMatch(/^measured 2026-12-28/)
    const [profile] = officialOpenAiLiveProfiles({ retryPolicy: RETRY })
    expect(profile?.counting).toEqual({ tokenizer: counting?.tokenizer, perMessage: '4' })
  })

  it('states both ways its voice goes, the direct one with the four things the probe measured (C305)', () => {
    const ways = LIVE?.live.media ?? []
    expect(ways.map(way => way.via)).toEqual(['link', 'direct'])
    const direct = ways.find(way => way.via === 'direct')?.evidence ?? ''
    expect(direct).toMatch(
      /^measured 2026-12-07 \(probe 00, c1 to c9, records c1\.jsonl to c9\.jsonl\)/,
    )
    for (const fact of [
      'connected in 9 calls of 9',
      'to the first inbound audio packet 0.37 to 1.00 s',
      'The side channel',
      'error event_not_allowed',
      'session.closed with the final usage in 0.06 to 0.66 s',
      'A killed browser or a lost network was not measured.',
    ])
      expect(direct).toContain(fact)
    const [profile] = officialOpenAiLiveProfiles({ retryPolicy: RETRY })
    expect(profile?.media).toEqual(['link', 'direct'])
  })

  it('states that it answers the questions of a request, by the calls of probe 503, and its profile says so (C503)', () => {
    const asks = LIVE?.live.asks?.evidence ?? ''
    expect(asks).toMatch(/^measured 2026-12-08 \(probe 503,/)
    for (const fact of [
      'source_event_id',
      'on the side channel of a direct call too',
      'not measured',
    ])
      expect(asks).toContain(fact)
    const [profile] = officialOpenAiLiveProfiles({ retryPolicy: RETRY })
    expect(profile?.asks).toBe(true)
  })

  it('gives its official profile the four limits', () => {
    const [profile] = officialOpenAiLiveProfiles({ retryPolicy: RETRY })
    expect(profile?.limits).toEqual({
      instructionsTokens: '16384',
      historyMessages: '128',
      historyTokens: '8192',
      commandTokens: '500',
    })
  })
})
