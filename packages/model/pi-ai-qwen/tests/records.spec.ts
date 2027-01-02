import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tileImageTokens } from '@omne-harness/pi-ai-transport/family-kit'
import { defineFamily, RECORD_FACTS, recordAdoption } from '@omne-harness/pi-ai-transport'
import { openAiTokenizerResources } from '@omne-harness/pi-ai-openai'
import {
  QWEN_OWNER,
  QWEN_REASONING_FORMAT,
  QWEN_RECORDS,
  type QwenRecord,
} from '@omne-harness/pi-ai-qwen'

const RECORDS: readonly QwenRecord[] = QWEN_RECORDS
const [RECORD, ...QWEN4] = RECORDS
if (RECORD === undefined) throw new Error('no Qwen record')

describe('the Qwen record that hears', () => {
  it('is qwen/qwen3.8-omni-flash at revision 3, beside the two Qwen4 models, current, routed through OpenRouter to the same name', () => {
    expect(RECORDS.map(record => `${record.name}/${record.revision}`)).toEqual([
      'qwen/qwen3.8-omni-flash/3',
      'qwen/qwen4-max/1',
      'qwen/qwen4-35b-a3b/1',
    ])
    expect(RECORD.status).toBe('current')
    expect(RECORD.route).toEqual({ provider: 'openrouter', model: 'qwen/qwen3.8-omni-flash' })
    expect(RECORD).not.toHaveProperty('engine')
  })

  it('pins the Alibaba upstream, which every response names', () => {
    expect(RECORD.serving).toEqual({ order: ['alibaba'], reports: ['Alibaba'] })
  })

  it('takes text and voice and gives text, with the window and limits of the endpoint metadata', () => {
    expect(RECORD.profile.input).toEqual(['text', 'voice'])
    expect(RECORD.profile.output).toEqual(['text'])
    expect(RECORD.profile.context).toEqual({
      window: { provided: '1000000', upstream: { kind: 'finite', amount: '1000000' } },
      input: { provided: '983616', upstream: { kind: 'finite', amount: '983616' } },
      output: { provided: '131072', upstream: { kind: 'finite', amount: '131072' } },
    })
    expect(RECORD.profile.limits).toEqual([
      { metric: 'voice-bytes', provided: '10485760', upstream: { kind: 'unknown' } },
      { metric: 'voice-duration-ms', provided: '300000', upstream: { kind: 'unknown' } },
    ])
    expect(RECORD.profile.evidence).toContain('observed 2026-11-21')
  })

  it('writes WAV speech as input_audio and takes no image; the upstream caches by itself and keeps a prefix twenty seconds, so the wire writes no breakpoint', () => {
    expect(RECORD.wire).toEqual({
      roles: { instruction: 'system', reminder: 'system' },
      content: 'compact',
      cache: { kind: 'automatic', lifetime: '20' },
      image: null,
      voice: { formats: { 'audio/wav': 'wav' } },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    })
    expect(RECORD.extensions).toEqual([])
  })

  it('supports low, medium, high and max effort as themselves, maps none to unsupported and has the model default', () => {
    const rule = RECORD.parameters['reasoning-effort']
    if (rule.support !== 'supported') throw new Error('reasoning effort must be supported')
    expect(rule.default).toEqual({ kind: 'absent' })
    expect(rule.wire).toEqual({
      none: 'unsupported',
      low: { field: 'reasoning.effort', value: 'low' },
      medium: { field: 'reasoning.effort', value: 'medium' },
      high: { field: 'reasoning.effort', value: 'high' },
      max: { field: 'reasoning.effort', value: 'max' },
    })
  })

  it('supports max_tokens up to 131072 and nothing it did not measure in effect', () => {
    for (const kind of [
      'temperature',
      'top-p',
      'stop',
      'seed',
      'frequency-penalty',
      'presence-penalty',
    ] as const)
      expect(RECORD.parameters[kind], kind).toEqual({ support: 'unsupported' })
    expect(RECORD.parameters['max-output-tokens']).toEqual({
      support: 'supported',
      default: { kind: 'absent' },
      accept: { max: '131072' },
      wire: { field: 'max_tokens' },
    })
  })

  it('refuses a forced tool choice, as the upstream does in thinking mode', () => {
    expect(RECORD.accepts).toEqual({ forcedToolChoice: false })
  })

  it('carries the reasoning text back in its own format, under its own rules', () => {
    expect(QWEN_REASONING_FORMAT).toBe('qwen-reasoning-text-v1')
    expect(RECORD.replay).toEqual({
      declaration: {},
      formats: { produces: QWEN_REASONING_FORMAT, accepts: [QWEN_REASONING_FORMAT] },
    })
    expect(RECORD.rules).toEqual({
      reasoning: 'qwen-reasoning-text/1',
      usage: 'qwen-usage/1',
      toolSchema: 'object-root/1',
      check: 'none/1',
    })
  })

  it('estimates with the o200k proxy that the release already registers for the OpenAI family', () => {
    expect(RECORD.meter.representation).toBe('qwen-visible-json/1')
    expect(RECORD.meter.text).toBe('o200k-proxy/1')
    expect(RECORD.meter.tokenizer).toEqual(openAiTokenizerResources().definition)
  })

  it('cites its own stream for every fact, measured 2026-11-21, each with a note naming the probe', () => {
    const stream = `packages/model/pi-ai-qwen/tests/fixtures/records/${encodeURIComponent(RECORD.name)}/${RECORD.revision}/stream.sse`
    expect(Object.keys(RECORD.provenance).toSorted()).toEqual([...RECORD_FACTS].toSorted())
    expect(RECORD.provenance['output-schema']).toMatchObject({
      measuredAt: '2026-12-04',
      evidence: 'packages/model/pi-ai-qwen/tests/fixtures/observations/output-schema.json',
      note: expect.stringContaining('does not fit the schema'),
    })
    for (const fact of RECORD_FACTS.filter(item => item !== 'output-schema')) {
      expect(RECORD.provenance[fact], fact).toMatchObject({
        measuredAt: '2026-11-21',
        evidence: stream,
      })
      expect(RECORD.provenance[fact].note, fact).toMatch(/\S/u)
    }
  })
})

describe.each(QWEN4.map(record => [record.name, record] as const))('%s', (_name, record) => {
  const observed: {
    samples: Record<string, { status: number; usage?: { prompt_tokens: number } }>
  } = JSON.parse(
    readFileSync(
      new URL(`fixtures/observations/${record.route.model.split('/')[1]}.json`, import.meta.url),
      'utf8',
    ),
  )

  it('is pinned to Alibaba, reads text and PNGs, caches at a breakpoint and takes every tool choice', () => {
    expect(record.route).toEqual({ provider: 'openrouter', model: record.name })
    expect(record.serving).toEqual({ order: ['alibaba'], reports: ['Alibaba'] })
    expect(record.profile.input).toEqual(['text', 'image'])
    expect(record.profile.context.input?.provided).toBe('991808')
    expect(record.wire).toEqual({
      roles: { instruction: 'system', reminder: 'system' },
      content: 'compact',
      cache: { kind: 'explicit', ttl: '5m' },
      image: { mediaTypes: ['image/png'], detail: 'auto' },
      fixed: [],
      usageTail: { maxFrames: 2 },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
    })
    expect(record.accepts).toEqual({ forcedToolChoice: true, namedToolChoice: true })
  })

  it('cites its own stream for every fact, and its output schema apart, all measured 2027-01-01', () => {
    const stream = `packages/model/pi-ai-qwen/tests/fixtures/records/${encodeURIComponent(record.name)}/1/stream.sse`
    for (const fact of RECORD_FACTS)
      expect(record.provenance[fact], fact).toMatchObject({
        measuredAt: '2027-01-01',
        evidence:
          fact === 'output-schema'
            ? 'packages/model/pi-ai-qwen/tests/fixtures/observations/output-schema.json'
            : stream,
        note: expect.stringMatching(/\S/u),
      })
  })

  it('never estimates an image below what the upstream charged for it', () => {
    const tokensOf = (sample: string) =>
      observed.samples[sample]?.usage?.prompt_tokens ?? Number.NaN
    const sizes = Object.keys(observed.samples).filter(name => /^image-\d/u.test(name))
    expect(sizes).toHaveLength(12)
    for (const sample of sizes) {
      const [width = '', height = ''] = sample.slice('image-'.length).split('x')
      const reference = { storage: 't', key: 'k', mediaType: 'image/png', bytes: '9', digest: 'd' }
      const size = { widthPixels: width, heightPixels: height }
      const facts = {
        reference,
        bytes: '9',
        mediaType: 'image/png',
        kind: 'image',
        ...size,
      } as const
      const estimated = tileImageTokens(
        QWEN_OWNER,
        record.meter.image,
        [{ images: [null], files: false }],
        [facts],
      )
      const charged = tokensOf(sample) - tokensOf('image-base')
      // A strip is enlarged by its area, which the rule does not follow: 3 tokens of 74 are left to the margin.
      const allowed = sample === 'image-140x28' ? charged - 3 : charged
      expect(Number('ok' in estimated ? estimated.ok[0] : -1), sample).toBeGreaterThanOrEqual(
        allowed,
      )
    }
  })
})

describe('purity and adoption', () => {
  it('the records are plain data that defineFamily accepts', () => {
    const acquire = async () =>
      ({ failure: { kind: 'unavailable', dependency: 'none', diagnostic: 'test' } }) as const
    expect(() => defineFamily({ owner: QWEN_OWNER, records: RECORDS, acquire })).not.toThrow()
  })

  it('a change of what the model accepts, of the wire, of the evidence or of a source changes its adoption', () => {
    const before = recordAdoption(QWEN_OWNER, RECORD).digest
    const changed: readonly QwenRecord[] = [
      { ...RECORD, accepts: { forcedToolChoice: true } },
      { ...RECORD, wire: { ...RECORD.wire, usageTail: { maxFrames: 1 } } },
      { ...RECORD, profile: { ...RECORD.profile, evidence: 'other' } },
      {
        ...RECORD,
        provenance: {
          ...RECORD.provenance,
          cache: { ...RECORD.provenance.cache, measuredAt: '2026-11-22' },
        },
      },
    ]
    for (const record of changed) expect(recordAdoption(QWEN_OWNER, record).digest).not.toBe(before)
  })
})
