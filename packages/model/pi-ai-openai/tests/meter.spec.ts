import { describe, expect, it } from 'vitest'
import { sortedJsonText } from '@omne-harness/pi-ai-transport/testing'
import { getEncoding } from 'js-tiktoken'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { MeterRepresentation, ModelInputMeter } from '@omne-harness/model-contract'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import { IMAGE_RULES, type ImageDetail } from '../src/images.ts'
import {
  assembledOf,
  bindingOf,
  fixedRequest,
  imageBlock,
  MARGIN_SOURCE,
  message,
  officialProfile,
  ownerOf,
  stateBlock,
  supplierOf,
  textBlock,
  thinkingBlock,
  type RequestParts,
} from './support/openai.ts'
import {
  OPENAI_REASONING_FORMAT,
  OPENAI_RECORDS,
  type OpenAiRecord,
} from '@omne-harness/pi-ai-openai'
import { LAB_CHAT as LAB, LAB_OWNER, LAB_RECORDS, LAB_RESPONSES, LAB_SCOPE } from './support/lab.ts'
import { TOKENIZER } from './support/openai.ts'

const tokens = (
  rule: keyof typeof IMAGE_RULES,
  width: number,
  height: number,
  detail: ImageDetail,
): number | null => IMAGE_RULES[rule]({ width, height, detail })

describe('image rules (sealed openai-images.ts goldens)', () => {
  it.each([
    [1024, 1024, 'high', 1229],
    [2048, 2048, 'high', 3000],
    [4096, 512, 'high', 2458],
    [4096, 512, 'low', 39],
    [1, 1, 'low', 2],
    [2048, 2048, 'original', 4916],
    [2048, 2048, 'auto', 4916],
    [9600, 3200, 'original', 36000],
    [65536, 32, 'original', 2458],
    [131070, 64, 'auto', 2458],
  ] as const)('astra-patch/1: %s × %s / %s → %s', (width, height, detail, expected) => {
    expect(tokens('astra-patch/1', width, height, detail)).toBe(expected)
  })

  it('astra-patch/1 refuses excess processed patches and invalid dimensions', () => {
    expect(tokens('astra-patch/1', 9601, 3200, 'original')).toBeNull()
    expect(tokens('astra-patch/1', 9601, 3200, 'auto')).toBeNull()
    expect(tokens('astra-patch/1', 9601, 3200, 'high')).toBeLessThanOrEqual(3000)
    for (const [width, height] of [
      [0, 1],
      [-1, 1],
      [1.5, 1],
      [Number.NaN, 1],
      [Infinity, 1],
    ] as const)
      expect(tokens('astra-patch/1', width, height, 'high')).toBeNull()
  })

  it.each([
    [2048, 1536, 'low', 231],
    [2048, 1536, 'high', 2942],
    [2048, 1536, 'original', 3687],
    [2048, 1536, 'auto', 3687],
    [4096, 512, 'high', 615],
    [65536, 32, 'original', 2458],
    [65536, 32, 'high', 77],
  ] as const)('gpt56-patch/1: %s × %s / %s → %s', (width, height, detail, expected) => {
    expect(tokens('gpt56-patch/1', width, height, detail)).toBe(expected)
  })

  it.each([
    [65, 65, 11],
    [1024, 1024, 1229],
    [2049, 2903, 7098],
    [9601, 3200, 36120],
    [131070, 64, 9831],
  ] as const)(
    'sol-luna-auto-proxy/1: %s × %s → %s, without borrowing Astra caps',
    (width, height, expected) => {
      expect(tokens('sol-luna-auto-proxy/1', width, height, 'auto')).toBe(expected)
    },
  )

  it('sol-luna-auto-proxy/1 accepts only auto and refuses unsafe arithmetic', () => {
    for (const detail of ['low', 'high', 'original'] as const)
      expect(tokens('sol-luna-auto-proxy/1', 1024, 1024, detail)).toBeNull()
    expect(tokens('sol-luna-auto-proxy/1', 4294967295, 4294967295, 'auto')).toBeNull()
  })
})

it('the family tokenizer resources count the independent o200k_base vectors', async () => {
  const count = async (text: string) => await TOKENIZER.count([{ kind: 'text', text }])
  expect(await count('Hello, 世界!')).toEqual({ ok: { tokens: '4' } })
  expect(await count('{"role":"developer","content":"Remember the policy."}')).toEqual({
    ok: { tokens: '12' },
  })
  expect(await count('{"role":"tool","tool_call_id":"call_1","content":"sunny"}')).toEqual({
    ok: { tokens: '18' },
  })
})

type Measured = Awaited<ReturnType<ModelInputMeter['measure']>>

async function planAndMeasure(
  record: OpenAiRecord,
  parts: RequestParts,
  change: (representation: MeterRepresentation) => MeterRepresentation = value => value,
): Promise<Readonly<{ measured: Measured; tokenInput: JsonValue }>> {
  const binding = await bindingOf(record)
  const profile = officialProfile(record)
  const request = fixedRequest(record, parts)
  const planned = binding.rules.plan({
    profile,
    supplier: supplierOf(record),
    assembled: assembledOf(request),
  })
  if (!('ok' in planned)) throw new Error(`plan: ${JSON.stringify(planned.failure)}`)
  const representation = change(planned.ok.representation)
  const measured = await binding.meter.measure({
    profile: profile.adoption,
    supplier: profile.definition.suppliers[0],
    context: profile.definition.context,
    limits: profile.definition.limits,
    assembled: assembledOf(request),
    parameters: planned.ok.parameters,
    representation,
  })
  await binding.release()
  return { measured, tokenInput: representation.tokenInput }
}

const o200k = getEncoding('o200k_base')

function memberJson(value: JsonValue, key: string): string {
  const member =
    value.kind === 'object' ? value.entries.find(entry => entry.key === key) : undefined
  if (member === undefined) throw new Error(`no member ${key}`)
  return writeJsonText(member.value)
}

// An encrypted reasoning state in the format of the interface of the record. On chat-completions it
// is one encrypted detail; on Responses it is the output items of the reply, the reasoning item
// first, then the shell of the message that holds the visible text when there is one.
function carriedState(
  record: OpenAiRecord,
  withText: boolean,
): Readonly<{ format: string; payload: string }> {
  if (!('engine' in record))
    return {
      format: 'openai-responses-v1',
      payload: JSON.stringify({
        type: 'reasoning.encrypted',
        format: 'openai-responses-v1',
        data: 'fixture-only-ciphertext',
      }),
    }
  const reasoning = {
    type: 'reasoning',
    item: {
      type: 'reasoning',
      id: 'rs_1',
      summary: [],
      encrypted_content: 'fixture-only-ciphertext',
    },
  }
  const shell = { type: 'message', id: 'msg_1', parts: 1, phase: 'final_answer' }
  return {
    format: OPENAI_REASONING_FORMAT,
    payload: JSON.stringify(withText ? [reasoning, shell] : [reasoning]),
  }
}

describe('measure', () => {
  it('estimates the visible projection with the o200k proxy and the configured margin', async () => {
    const { measured, tokenInput } = await planAndMeasure(LAB, {
      system: [textBlock('s1', 'instruction')],
      messages: [message('u1', 'user', [textBlock('b1', 'hello <|endoftext|> world')])],
      parameters: [{ kind: 'max-output-tokens', value: '128' }],
    })
    if (!('ok' in measured)) throw new Error(JSON.stringify(measured.failure))
    const amount = o200k.encode(sortedJsonText(tokenInput), [], []).length
    expect(measured.ok.kind).toBe('complete')
    expect(measured.ok.counting).toHaveLength(1)
    expect(measured.ok.checks).toEqual([
      {
        supplier: supplierOf(LAB).adoption,
        metric: 'input-tokens',
        subject: 'request',
        measurement: {
          kind: 'estimate',
          amount: String(amount),
          margin: String(Math.ceil(amount / 10)),
          method: componentAdoption(LAB_OWNER, LAB, 'meter'),
          marginSource: MARGIN_SOURCE,
        },
        limit: '922000',
        constraint: {
          profile: officialProfile(LAB).adoption,
          upstream: {
            kind: 'finite',
            amount: '922000',
            source: componentAdoption(LAB_OWNER, LAB, 'evidence'),
          },
        },
      },
    ])
    expect(writeJsonText(tokenInput)).toContain('"role":"system"')
  })

  // A record that binds its reasoning to the prefix carries none of it here: these histories hold
  // no prefix digest.
  const UNBOUND = [...LAB_RECORDS, ...OPENAI_RECORDS].filter(
    (record: OpenAiRecord) => !('engine' in record) || record.replay.binding === 'none',
  )
  it.each(UNBOUND.map(record => [record.name, record] as const))(
    '%s has no estimate for carried encrypted reasoning and never tokenizes it',
    async (_name, record) => {
      for (const mixed of [false, true]) {
        const { format, payload } = carriedState(record, mixed)
        const blocks = mixed
          ? [textBlock('t1', 'Visible answer.'), stateBlock('s1', payload)]
          : [stateBlock('s1', payload)]
        const { measured, tokenInput } = await planAndMeasure(record, {
          messages: [
            message('u1', 'user', [textBlock('b1', 'hello')]),
            message('a1', 'assistant', blocks, {
              replay: {
                scope: `${record.route.provider}/${record.route.model}`,
                format,
                at: [mixed ? 1 : 0],
              },
            }),
            message('u2', 'user', [textBlock('b2', 'next')]),
          ],
        })
        expect(measured).toEqual({
          failure: {
            kind: 'unavailable',
            dependency: ownerOf(record),
            diagnostic: 'encrypted-reasoning-not-countable',
          },
        })
        expect(writeJsonText(tokenInput)).not.toContain('fixture-only-ciphertext')
      }
    },
  )

  it('estimates history whose reasoning is visible thinking only', async () => {
    const { measured, tokenInput } = await planAndMeasure(LAB, {
      messages: [
        message('u1', 'user', [textBlock('b1', 'hello')]),
        message(
          'a1',
          'assistant',
          [thinkingBlock('k1', 'Consider the visible facts.'), textBlock('t1', 'Answer.')],
          {
            replay: {
              scope: LAB_SCOPE,
              format: 'openai-responses-v1',
              at: [],
            },
          },
        ),
        message('u2', 'user', [textBlock('b2', 'next')]),
      ],
    })
    expect('ok' in measured).toBe(true)
    expect(writeJsonText(tokenInput)).toContain('"reasoning":"Consider the visible facts."')
  })

  it('an inline image without a measurement fact has no estimate', async () => {
    const { measured } = await planAndMeasure(LAB_RESPONSES, {
      messages: [message('u1', 'user', [textBlock('b1', 'look'), imageBlock('i1')])],
    })
    expect(measured).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: LAB_OWNER,
        diagnostic: 'image-measurement-missing',
      },
    })
  })

  const reference = {
    storage: 'test',
    key: 'image-1',
    mediaType: 'image/png',
    bytes: '1000',
    digest: 'd',
  }
  const fact = {
    reference,
    bytes: '1000',
    mediaType: 'image/png',
    kind: 'image',
    widthPixels: '1024',
    heightPixels: '1024',
  } as const

  it('adds the record image rule per measured image and checks each image size exactly', async () => {
    const parts = { messages: [message('u1', 'user', [textBlock('b1', 'look'), imageBlock('i1')])] }
    const { measured, tokenInput } = await planAndMeasure(LAB_RESPONSES, parts, value => ({
      ...value,
      media: [fact],
    }))
    if (!('ok' in measured)) throw new Error(JSON.stringify(measured.failure))
    const [input, image] = measured.ok.checks
    const text = o200k.encode(sortedJsonText(tokenInput), [], []).length
    expect(input?.measurement).toMatchObject({ kind: 'estimate', amount: String(text + 1229) })
    expect(image).toMatchObject({
      metric: 'image-bytes',
      subject: 'image-1',
      measurement: {
        kind: 'exact',
        amount: '1000',
        method: componentAdoption(LAB_OWNER, LAB_RESPONSES, 'media'),
      },
      limit: '4194304',
      constraint: { upstream: { kind: 'unknown' } },
    })
  })

  it('adds the rule of every image of a message, when one message holds two', async () => {
    const parts = {
      messages: [
        message('u1', 'user', [imageBlock('i1'), textBlock('b1', 'and'), imageBlock('i2')]),
      ],
    }
    const second = { ...fact, reference: { ...reference, key: 'image-2' } }
    const { measured, tokenInput } = await planAndMeasure(LAB_RESPONSES, parts, value => ({
      ...value,
      media: [fact, second],
    }))
    if (!('ok' in measured)) throw new Error(JSON.stringify(measured.failure))
    const text = o200k.encode(sortedJsonText(tokenInput), [], []).length
    expect(measured.ok.checks[0]?.measurement).toMatchObject({
      kind: 'estimate',
      amount: String(text + 2 * 1229),
    })
  })

  it('writes no instruction unit for a request without an instruction', async () => {
    const { tokenInput } = await planAndMeasure(LAB, {
      messages: [message('u1', 'user', [textBlock('b1', 'hello')])],
    })
    const written = writeJsonText(tokenInput)
    expect(written).toMatch(/^\{"messages":\[\{"role":"user",/u)
    expect(written).not.toContain('"role":"system"')
  })

  it.each([
    ['chat-completions', LAB, 'system'],
    ['Responses', LAB_RESPONSES, 'developer'],
  ] as const)(
    'on %s writes the instruction in the role the interface sends it in and the image with the auto detail',
    async (_engine, record, role) => {
      const { tokenInput } = await planAndMeasure(record, {
        system: [textBlock('s1', 'instruction')],
        messages: [message('u1', 'user', [textBlock('b1', 'look'), imageBlock('i1')])],
      })
      expect(memberJson(tokenInput, 'messages')).toBe(
        `[{"role":"${role}","content":[{"type":"text","text":"instruction"}]},{"role":"user","content":[{"type":"text","text":"look"},{"type":"image","mediaType":"image/png","detail":"auto"}]}]`,
      )
    },
  )

  it('an image the rule does not cover is unsupported, never a guess', async () => {
    const parts = { messages: [message('u1', 'user', [textBlock('b1', 'look'), imageBlock('i1')])] }
    const { measured } = await planAndMeasure(LAB_RESPONSES, parts, value => ({
      ...value,
      media: [{ ...fact, widthPixels: '4294967295', heightPixels: '4294967295' }],
    }))
    expect(measured).toEqual({
      failure: {
        kind: 'unsupported',
        field: 'image 0',
        adapter: componentAdoption(LAB_OWNER, LAB_RESPONSES, 'media'),
      },
    })
  })

  it('refuses a representation of another adoption', async () => {
    const parts = { messages: [message('u1', 'user', [textBlock('b1', 'hi')])] }
    const other = await planAndMeasure(LAB, parts, value => ({
      ...value,
      adoption: componentAdoption(LAB_OWNER, LAB_RESPONSES, 'representation'),
    }))
    expect(other.measured).toEqual({
      failure: {
        kind: 'unsupported',
        field: 'representation',
        adapter: componentAdoption(LAB_OWNER, LAB, 'meter'),
      },
    })
  })

  it('counts a recording at ten tokens a second of its length, from the facts on its block', async () => {
    const astra = OPENAI_RECORDS.find(record => record.name === 'openai/gpt-6.3-astra')
    if (astra === undefined) throw new Error('no GPT-6.3 Astra record')
    const recording = {
      kind: 'voice',
      id: 'v1',
      visibility: { toHuman: true, toModel: true },
      ref: { ...reference, mediaType: 'audio/mpeg', bytes: '16640' },
      transcript: null,
      facts: { kind: 'voice', durationMs: 4100, sampleRate: 16000, channels: 1 },
    }
    const parts = { messages: [message('u1', 'user', [textBlock('b1', 'listen'), recording])] }
    const { measured, tokenInput } = await planAndMeasure(astra, parts)
    if (!('ok' in measured)) throw new Error(JSON.stringify(measured.failure))
    const [input] = measured.ok.checks
    const text = o200k.encode(sortedJsonText(tokenInput), [], []).length
    expect(input?.measurement).toMatchObject({ kind: 'estimate', amount: String(text + 50) })
  })

  it('counts an image by reference from the facts on its block, and leaves its bytes to the read', async () => {
    const referred = {
      kind: 'image',
      id: 'i1',
      visibility: { toHuman: true, toModel: true },
      ref: { ...reference, bytes: '9000000' },
      transcript: null,
      facts: { kind: 'image', widthPixels: 1024, heightPixels: 1024 },
    }
    const parts = { messages: [message('u1', 'user', [textBlock('b1', 'look'), referred])] }
    const { measured, tokenInput } = await planAndMeasure(LAB_RESPONSES, parts)
    if (!('ok' in measured)) throw new Error(JSON.stringify(measured.failure))
    expect(measured.ok).toMatchObject({
      kind: 'deferred-media',
      references: [{ ...reference, bytes: '9000000' }],
    })
    const [input, image] = measured.ok.checks
    expect(input?.measurement).toMatchObject({
      kind: 'estimate',
      amount: String(o200k.encode(sortedJsonText(tokenInput), [], []).length + 1229),
    })
    // What is sent is read later and may be a smaller version: its bytes are not checked here.
    expect(image).toBeUndefined()
    expect(measured.ok.checks.map(check => check.metric)).toEqual(['input-tokens'])
  })
})
