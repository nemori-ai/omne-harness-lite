import { describe, expect, it } from 'vitest'
import { recordAdoption } from '@omne-harness/pi-ai-transport'
import { writeJsonText } from '@omne-harness/json-text'
import type { Parameter } from '@omne-harness/model-contract'
import type { AnthropicRecord } from '@omne-harness/pi-ai-anthropic'
import {
  assembledOf,
  bindingOf,
  callBlock,
  encodeInput,
  fixedRequest,
  imageBlock,
  message,
  officialProfile,
  resultBlock,
  supplierOf,
  textBlock,
  tool,
  type RequestParts,
} from './support/anthropic.ts'
import { LAB_MESSAGES as LAB, LAB_OWNER, LAB_PREFIX } from './support/lab.ts'

const CACHE = { type: 'ephemeral', ttl: '1h' }

async function plan(record: AnthropicRecord, parameters: readonly Parameter[]) {
  const binding = await bindingOf(record)
  const request = fixedRequest(record)
  const outcome = binding.rules.plan({
    profile: officialProfile(record),
    supplier: supplierOf(record),
    assembled: { ...assembledOf(request), parameters },
  })
  await binding.release()
  return outcome
}

async function encode(record: AnthropicRecord, parts: RequestParts) {
  const binding = await bindingOf(record)
  const encoded = binding.encode(encodeInput(fixedRequest(record, parts)))
  await binding.release()
  return encoded
}

async function bodyOf(record: AnthropicRecord, parts: RequestParts): Promise<unknown> {
  const encoded = await encode(record, parts)
  if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
  return JSON.parse(writeJsonText(encoded.ok.body))
}

it('sends the same bytes with what a call came to for a person and without it', async () => {
  const sent = async (facts: object) => {
    const result = { ...(resultBlock('r1', 'call_1') as object), ...facts }
    const encoded = await encode(LAB, {
      messages: [
        message('u', 'user', [textBlock('u1', 'run the tests')]),
        message('a', 'assistant', [callBlock('a1', 'call_1', 'Shell')]),
        message('t', 'tool', [result, textBlock('t1', 'Tests  12 passed (12)')]),
      ],
      tools: [tool('Shell')],
    })
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
    return [encoded.ok.body, encoded.ok.representation.tokenInput].map(writeJsonText)
  }
  expect(await sent({ brief: '12 条都过' })).toEqual(await sent({}))
})

describe('parameters', () => {
  it.each(['low', 'medium', 'high', 'xhigh', 'max'] as const)(
    'passes the effort %s and writes it as itself',
    async value => {
      const effort: Parameter = { kind: 'reasoning-effort', value }
      const outcome = await plan(LAB, [effort])
      if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome.failure))
      expect(outcome.ok.parameters.map(item => item.applied)).toEqual([effort])
      expect(await bodyOf(LAB, { parameters: [effort] })).toMatchObject({
        output_config: { effort: value },
      })
    },
  )

  it('refuses the effort none, which the family does not offer', async () => {
    expect(await plan(LAB, [{ kind: 'reasoning-effort', value: 'none' }])).toEqual({
      failure: {
        kind: 'unsupported',
        field: 'reasoning-effort',
        adapter: recordAdoption(LAB_OWNER, LAB),
      },
    })
  })

  it('passes the output limit and stop sequences as explicit adoptions and writes them', async () => {
    const parameters: readonly Parameter[] = [
      { kind: 'max-output-tokens', value: '4096' },
      { kind: 'stop', value: ['END', 'STOP'] },
    ]
    const outcome = await plan(LAB, parameters)
    if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome.failure))
    expect(outcome.ok.parameters.map(item => item.applied)).toEqual(parameters)
    expect(outcome.ok.parameters.every(item => item.origin.kind === 'explicit')).toBe(true)
    expect(await bodyOf(LAB, { parameters })).toMatchObject({
      max_tokens: 4096,
      stop_sequences: ['END', 'STOP'],
    })
  })

  it('adds no default: an omitted parameter is not written', async () => {
    expect(await plan(LAB, [])).toMatchObject({ ok: { parameters: [] } })
  })

  it.each([
    { kind: 'temperature', value: 0.5 },
    { kind: 'top-p', value: 0.5 },
    { kind: 'seed', value: '7' },
    { kind: 'frequency-penalty', value: 0 },
    { kind: 'presence-penalty', value: 0 },
  ] satisfies readonly Parameter[])(
    'refuses $kind $value before sending, never drops it',
    async parameter => {
      expect(await plan(LAB, [parameter])).toEqual({
        failure: {
          kind: 'unsupported',
          field: parameter.kind,
          adapter: recordAdoption(LAB_OWNER, LAB),
        },
      })
    },
  )

  it('refuses values outside the record range', async () => {
    expect(await plan(LAB_PREFIX, [{ kind: 'max-output-tokens', value: '128001' }])).toEqual({
      failure: { kind: 'invalid', field: 'max-output-tokens', reason: 'out-of-range' },
    })
    const many = Array.from({ length: 17 }, (_, index) => `S${index}`)
    expect(await plan(LAB_PREFIX, [{ kind: 'stop', value: many }])).toEqual({
      failure: { kind: 'invalid', field: 'stop', reason: 'out-of-range' },
    })
  })
})

describe('the 1h cache marker', () => {
  it('marks the last part of the last message, an image after text, and nothing else', async () => {
    const body = await bodyOf(LAB, {
      messages: [message('u1', 'user', [textBlock('b1', 'question'), imageBlock('i1')])],
    })
    expect(body).toMatchObject({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'question' },
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png' },
              cache_control: CACHE,
            },
          ],
        },
      ],
    })
    expect(JSON.stringify(body).split('cache_control')).toHaveLength(2)
  })

  it('marks the last image of a last user message of images only', async () => {
    const body = await bodyOf(LAB, {
      messages: [
        message('u1', 'user', [textBlock('b1', 'look')]),
        message('a1', 'assistant', [textBlock('t1', 'send it')]),
        message('u2', 'user', [imageBlock('i1'), imageBlock('i2', 'image/jpeg')]),
      ],
    })
    expect(body).toMatchObject({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'look' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'send it' }] },
        {
          role: 'user',
          content: [
            { type: 'image', source: { media_type: 'image/png' } },
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/jpeg', data: 'iVBORw0KGgo=' },
              cache_control: CACHE,
            },
          ],
        },
      ],
    })
    const text = JSON.stringify(body)
    expect(text.split('cache_control')).toHaveLength(2)
  })

  // The gateway took an empty text block, and a cache mark on it, in one request on 2026-11-18.
  it('sends a last user message of images and empty text as it is, marking its last block', async () => {
    for (const [blocks, last] of [
      [[textBlock('b1', ''), imageBlock('i1')], 'image'],
      [[imageBlock('i1'), textBlock('b1', '')], 'text'],
    ] as const) {
      const body = await bodyOf(LAB, { messages: [message('u1', 'user', blocks)] })
      const messages = Reflect.get(Object(body), 'messages') as readonly {
        content: readonly { type: string }[]
      }[]
      const content = messages[0]?.content
      expect(content?.map(part => part.type)).toEqual(
        last === 'image' ? ['text', 'image'] : ['image', 'text'],
      )
      expect(content?.at(-1)).toMatchObject({
        type: last,
        cache_control: { type: 'ephemeral', ttl: '1h' },
      })
    }
  })

  it('marks the tool result of a last message that has no text', async () => {
    const body = await bodyOf(LAB, {
      messages: [
        message('u1', 'user', [textBlock('b1', 'look up x')]),
        message('a1', 'assistant', [callBlock('c1', 'call_1')]),
        message('t1', 'tool', [resultBlock('r1', 'call_1')]),
      ],
      tools: [tool('lookup')],
    })
    expect(body).toMatchObject({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'look up x' }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1' }] },
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'call_1', content: [], cache_control: CACHE },
          ],
        },
      ],
      tools: [{ name: 'lookup', cache_control: CACHE }],
    })
    // The end of the request and the end of the tools.
    expect(JSON.stringify(body).split('cache_control')).toHaveLength(3)
  })
})

describe('request body', () => {
  it('writes every content as parts: tool calls, tool results and tool-result images', async () => {
    const body = await bodyOf(LAB, {
      messages: [
        message('u1', 'user', [textBlock('b1', 'look up x')]),
        message('a1', 'assistant', [callBlock('c1', 'call 1')]),
        message('t1', 'tool', [
          resultBlock('r1', 'call 1'),
          textBlock('b2', 'found'),
          imageBlock('i1'),
        ]),
      ],
      tools: [tool('lookup')],
    })
    expect(body).toMatchObject({
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'look up x' }] },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', name: 'lookup', input: { q: 'x' } }],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              content: [
                { type: 'text', text: 'found' },
                {
                  type: 'image',
                  source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
                },
              ],
              cache_control: CACHE,
            },
          ],
        },
      ],
      tools: [{ name: 'lookup', description: 'lookup tool', input_schema: { type: 'object' } }],
      tool_choice: { type: 'auto' },
    })
    const { messages } = body as {
      messages: [unknown, { content: [{ id: string }] }, { content: [{ tool_use_id: string }] }]
    }
    expect(messages[2].content[0].tool_use_id).toBe(messages[1].content[0].id)
    expect(Object.keys(body as object).toSorted()).toEqual([
      'max_tokens',
      'messages',
      'model',
      'provider',
      'stream',
      'thinking',
      'tool_choice',
      'tools',
    ])
  })

  it('refuses an image media type outside png, jpeg, webp and gif', async () => {
    expect(
      await encode(LAB, {
        messages: [message('u1', 'user', [textBlock('b1', 'look'), imageBlock('i1', 'image/bmp')])],
      }),
    ).toEqual({
      failure: {
        kind: 'unsupported',
        field: '/messages/0/blocks/1',
        adapter: recordAdoption(LAB_OWNER, LAB),
      },
    })
  })

  it('refuses a tool whose schema root is not an object', async () => {
    expect(
      await encode(LAB, { tools: [tool('lookup', { kind: 'string', value: 'object' })] }),
    ).toEqual({
      failure: {
        kind: 'unsupported',
        field: '/tools/0/argumentsSchema',
        adapter: recordAdoption(LAB_OWNER, LAB),
      },
    })
  })
})
