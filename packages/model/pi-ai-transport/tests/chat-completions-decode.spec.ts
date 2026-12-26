import type { SentFact } from '@omne-harness/model-contract/provider'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import type { LlmModelRequest, ModelBlock, ModelFault } from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import {
  bindChatCompletions,
  type ChatCompletionsLimits,
  type ChatCompletionsRecord,
  type ChatUsage,
  type GatewayUsage,
  type PairedText,
  type ReasoningDetail,
  type UsageDiagnostic,
  type VendorHooks,
} from '../src/chat-completions/index.ts'
import { decodeBody } from '../src/fact-stream.ts'
import { ResponseBodyReadError, ResponseBodyStoppedError } from '../src/http.ts'
import type { PiChatBinding } from '../src/index.ts'
import { terminationOf } from '../src/termination.ts'
import { GATEWAY_END_MARKER, OPENROUTER_ACCOUNTING, replayStream } from '../src/testing/fixtures.ts'
import {
  LIMITS,
  engineProbe,
  fixedRequest,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  TEST_ARGUMENT_LIMITS,
  TEST_BUDGET,
} from './support/chat-record.ts'

type Seal = NonNullable<VendorHooks['reasoning']>['seal']

type Options = Readonly<{
  record?: ChatCompletionsRecord
  seal?: Seal
  reasoning?: boolean
  limits?: ChatCompletionsLimits
  usage?: VendorHooks['usage']
}>

function bind(options: Options = {}): PiChatBinding {
  const record = options.record ?? testRecord()
  const probe = engineProbe()
  const tested = testHooks(probe, options.reasoning ?? true)
  const hooks = options.usage === undefined ? tested : { ...tested, usage: options.usage }
  const seal = options.seal
  return bindChatCompletions({
    record,
    supplier: supplierOf(record),
    hooks:
      seal === undefined || hooks.reasoning === null
        ? hooks
        : { ...hooks, reasoning: { ...hooks.reasoning, seal } },
    meter: testMeter(record, probe),
    limits: options.limits ?? LIMITS,
    release: async () => undefined,
  })
}

type ChoiceShape = Readonly<{ delta?: Record<string, unknown>; finish?: string | null }>

function chunk(choice?: ChoiceShape, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'gen-1',
    object: 'chat.completion.chunk',
    model: 'lab/model-a',
    provider: 'Lab',
    choices:
      choice === undefined
        ? []
        : [{ index: 0, delta: choice.delta ?? {}, finish_reason: choice.finish ?? null }],
    ...extra,
  }
}

const DONE = '[DONE]'

const REQUEST = fixedRequest(testRecord())

function sse(...events: readonly (Record<string, unknown> | string)[]): Uint8Array {
  const text = events
    .map(event => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`)
    .join('')
  return new TextEncoder().encode(`: gateway processing\n\n${text}`)
}

async function replay(
  binding: PiChatBinding,
  ...events: readonly (Record<string, unknown> | string)[]
): Promise<readonly SentFact[]> {
  return replayWithin(REQUEST, binding, ...events)
}

/** A request whose reply may take this many output tokens: eight bytes each in the buffer. */
function limitedTo(tokens: number): LlmModelRequest {
  return fixedRequest(testRecord(), {
    parameters: [{ kind: 'max-output-tokens', value: String(tokens) }],
  })
}

async function replayWithin(
  request: LlmModelRequest,
  binding: PiChatBinding,
  ...events: readonly (Record<string, unknown> | string)[]
): Promise<readonly SentFact[]> {
  const facts = await replayStream(binding, sse(...events), request)
  expect(facts.filter(fact => fact.kind === 'ended')).toHaveLength(1)
  expect(facts.at(-1)?.kind).toBe('ended')
  return facts
}

const BUFFER_TRUNCATED = {
  kind: 'ended',
  termination: { kind: 'completed', reason: 'limit', truncation: 'buffer-budget' },
} as const

function endedOf(facts: readonly SentFact[]): SentFact {
  const last = facts.at(-1)
  if (last === undefined) throw new Error('no fact')
  return last
}

function faultOf(facts: readonly SentFact[]): ModelFault {
  const last = endedOf(facts)
  if (last.kind !== 'ended' || last.termination.kind !== 'failed')
    throw new Error(`not a failure: ${JSON.stringify(last)}`)
  return last.termination.fault
}

function protocolFault(diagnostic: string): TransportFact {
  return {
    kind: 'ended',
    termination: {
      kind: 'failed',
      fault: { cause: 'upstream-protocol', diagnostic, upstreamStatus: null },
    },
  }
}

const SHOWN = { toHuman: true, toModel: true }
const STOP: TransportFact = { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }
const ACCOUNT: TransportFact = {
  kind: 'account',
  event: 'usage',
  value: {
    usage: [],
    cost: [{ state: 'unknown', unit: 'openrouter-credit', source: 'billable' }],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'openrouter/Lab',
    duration: { state: 'unknown' },
    revision: '1',
  },
}

function sealedOf(facts: readonly SentFact[]): readonly ModelBlock[] {
  return facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
}

describe('text channel', () => {
  it('content and refusal fill one text block, and a refusal still completes with stop', async () => {
    const facts = await replay(
      bind(),
      chunk({ delta: { role: 'assistant', content: '' } }),
      chunk({ delta: { content: 'I can' } }),
      chunk({ delta: { refusal: 'not help' } }),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(facts).toEqual([
      { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
      { kind: 'block-delta', index: '0', delta: 'I can' },
      { kind: 'block-delta', index: '0', delta: 'not help' },
      {
        kind: 'block-seal',
        index: '0',
        block: { kind: 'text', id: 'b0', visibility: SHOWN, text: 'I cannot help' },
      },
      ACCOUNT,
      STOP,
    ])
  })
})

describe('visible reasoning', () => {
  it('takes delta.reasoning first and does not repeat the same text from reasoning_details', async () => {
    const detail = (text: string) => ({ type: 'reasoning.text', text, format: 'lab-v1', index: 0 })
    const facts = await replay(
      bind(),
      chunk({ delta: { reasoning: 'Think', reasoning_details: [detail('Think')] } }),
      chunk({ delta: { reasoning: 'ing', reasoning_details: [detail('ing')] } }),
      chunk({ delta: { content: 'Done' } }),
      chunk({ finish: 'stop' }),
    )
    expect(facts.filter(fact => fact.kind === 'block-delta')).toEqual([
      { kind: 'block-delta', index: '0', delta: 'Think' },
      { kind: 'block-delta', index: '0', delta: 'ing' },
      { kind: 'block-delta', index: '1', delta: 'Done' },
    ])
    expect(sealedOf(facts)[0]).toEqual({
      kind: 'thinking',
      id: 'b0',
      visibility: SHOWN,
      text: 'Thinking',
    })
  })

  it('takes reasoning.text, else reasoning.summary, when the delta has no reasoning member', async () => {
    const summaries = await replay(
      bind(),
      chunk({
        delta: { reasoning_details: [{ type: 'reasoning.summary', summary: 'Plan', index: 0 }] },
      }),
      chunk({ finish: 'stop' }),
    )
    expect(sealedOf(summaries)).toEqual([
      { kind: 'thinking', id: 'b0', visibility: SHOWN, text: 'Plan' },
    ])
    const both = await replay(
      bind(),
      chunk({
        delta: {
          reasoning_details: [
            { type: 'reasoning.summary', summary: 'S', index: 0 },
            { type: 'reasoning.text', text: 'T', index: 1 },
          ],
        },
      }),
      chunk({
        delta: { reasoning_details: [{ type: 'reasoning.summary', summary: 'S2', index: 0 }] },
      }),
      chunk({ finish: 'stop' }),
    )
    expect(sealedOf(both)).toEqual([{ kind: 'thinking', id: 'b0', visibility: SHOWN, text: 'T' }])
  })

  it('never shows [REDACTED] as visible text', async () => {
    const facts = await replay(
      bind(),
      chunk({ delta: { reasoning: '[REDACTED]' } }),
      chunk({
        delta: { reasoning_details: [{ type: 'reasoning.text', text: '[REDACTED]', index: 0 }] },
      }),
      chunk({ delta: { content: 'ok' } }),
      chunk({ finish: 'stop' }),
    )
    expect(facts.some(fact => fact.kind === 'block-open' && fact.content === 'thinking')).toBe(
      false,
    )
  })
})

describe('reasoning details and sealing', () => {
  function capture(payloads: readonly string[] = []): {
    seal: Seal
    seen: ReasoningDetail[][]
    paired: (readonly PairedText[])[]
  } {
    const seen: ReasoningDetail[][] = []
    const paired: (readonly PairedText[])[] = []
    return {
      seen,
      paired,
      seal: (details, thinking) => {
        seen.push([...details])
        paired.push(thinking)
        return { ok: payloads.map(payload => ({ payload: { kind: 'string', value: payload } })) }
      },
    }
  }

  function plain(detail: ReasoningDetail): unknown {
    return Object.fromEntries(
      Object.entries(detail.raw).map(([key, value]: [string, JsonValue]) => [
        key,
        value.kind === 'string' ? value.value : value.kind === 'number' ? value.lexeme : value.kind,
      ]),
    )
  }

  it('joins id-less fragments of one index and adopts a signature that arrives alone', async () => {
    const { seal, seen } = capture()
    const text = (value: string) => ({
      type: 'reasoning.text',
      text: value,
      format: 'lab-v1',
      index: 0,
    })
    await replay(
      bind({ seal }),
      chunk({ delta: { reasoning_details: [text('a')] } }),
      chunk({ delta: { reasoning_details: [text('b')] } }),
      chunk({
        delta: {
          reasoning_details: [
            { type: 'reasoning.text', signature: 'sig', format: 'lab-v1', index: 0 },
          ],
        },
      }),
      chunk({ finish: 'stop' }),
    )
    expect(seen).toHaveLength(1)
    expect(seen[0]?.map(plain)).toEqual([
      { type: 'reasoning.text', text: 'ab', format: 'lab-v1', index: '0', signature: 'sig' },
    ])
  })

  it('after a signature only the same signature joins; an item with an id stays apart', async () => {
    const { seal, seen } = capture()
    await replay(
      bind({ seal }),
      chunk({
        delta: {
          reasoning_details: [
            { type: 'reasoning.text', text: 'a', signature: 's1', index: 0 },
            { type: 'reasoning.text', text: 'b', signature: 's1', index: 0 },
            { type: 'reasoning.text', text: 'c', signature: 's2', index: 0 },
            { type: 'reasoning.text', text: 'd', index: 0 },
            { type: 'reasoning.encrypted', data: 'x', id: 'rs_1', index: 1 },
            { type: 'reasoning.encrypted', data: 'y', id: 'rs_1', index: 1 },
          ],
        },
      }),
      chunk({ finish: 'stop' }),
    )
    expect(seen[0]?.map(detail => [detail.type, plain(detail)])).toEqual([
      ['reasoning.text', { type: 'reasoning.text', text: 'ab', signature: 's1', index: '0' }],
      ['reasoning.text', { type: 'reasoning.text', text: 'c', signature: 's2', index: '0' }],
      ['reasoning.text', { type: 'reasoning.text', text: 'd', index: '0' }],
      ['reasoning.encrypted', { type: 'reasoning.encrypted', data: 'x', id: 'rs_1', index: '1' }],
      ['reasoning.encrypted', { type: 'reasoning.encrypted', data: 'y', id: 'rs_1', index: '1' }],
    ])
  })

  it('seals each payload as a reasoning state part at a new index, paired with the thinking block', async () => {
    const { seal, paired } = capture(['p1', 'p2'])
    const facts = await replay(
      bind({ seal }),
      chunk({
        delta: {
          reasoning: 'why',
          reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }],
        },
      }),
      chunk({ delta: { content: 'answer' } }),
      chunk({ finish: 'stop' }),
    )
    const state = (index: string, payload: string): unknown => ({
      kind: 'block-seal',
      index,
      block: {
        kind: 'reasoning_state',
        id: `b${index}`,
        visibility: { toHuman: false, toModel: true },
        payload: { kind: 'string', value: payload },
        pairs: ['b0'],
      },
    })
    expect(facts.slice(-4)).toEqual([state('2', 'p1'), state('3', 'p2'), ACCOUNT, STOP])
    expect(paired).toEqual([[{ id: 'b0', text: 'why' }]])
  })

  it('gives the seal hook no paired thinking when the reply has none', async () => {
    const { seal, paired } = capture(['kept'])
    const facts = await replay(
      bind({ seal }),
      chunk({ delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }] } }),
      chunk({ delta: { content: 'answer' } }),
      chunk({ finish: 'stop' }),
    )
    expect(paired).toEqual([[]])
    expect(sealedOf(facts)).toEqual([
      expect.objectContaining({ kind: 'text', id: 'b0', text: 'answer' }),
      {
        kind: 'reasoning_state',
        id: 'b1',
        visibility: { toHuman: false, toModel: true },
        payload: { kind: 'string', value: 'kept' },
        pairs: [],
      },
    ])
  })

  it('truncates the reply when its reasoning state does not fit in the buffer budget, and seals no state', async () => {
    const { seal } = capture(['x'.repeat(65), 'kept'])
    const facts = await replayWithin(
      limitedTo(8),
      bind({ seal }),
      chunk({ delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }] } }),
      chunk({ delta: { content: 'answer' } }),
      chunk({ finish: 'stop' }),
    )
    expect(facts.filter(fact => fact.kind === 'diagnostic')).toEqual([])
    expect(sealedOf(facts)).toEqual([expect.objectContaining({ kind: 'text', text: 'answer' })])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('ends with the fault of the seal hook', async () => {
    const fault: ModelFault = {
      cause: 'upstream-protocol',
      diagnostic: 'seal-test',
      upstreamStatus: null,
    }
    const facts = await replay(
      bind({ seal: () => ({ failure: fault }) }),
      chunk({ delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }] } }),
      chunk({ delta: { content: 'answer' } }),
      chunk({ finish: 'stop' }),
    )
    expect(faultOf(facts)).toEqual(fault)
  })

  it('truncates where the reasoning outgrows the buffer budget, keeps no state, and reads the rest for its usage', async () => {
    const seen: GatewayUsage[] = []
    const facts = await replayWithin(
      limitedTo(2),
      bind({
        usage: read => {
          seen.push(read)
          return { ok: { items: [], diagnostics: [] } }
        },
      }),
      chunk({ delta: { content: 'abc' } }),
      chunk({
        delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'x'.repeat(20) }] },
      }),
      chunk({ delta: { content: 'late' } }),
      chunk({ finish: 'stop' }),
      chunk(undefined, { usage: { prompt_tokens: 4, completion_tokens: 9 } }),
      DONE,
    )
    expect(sealedOf(facts)).toEqual([expect.objectContaining({ kind: 'text', text: 'abc' })])
    expect(seen.map(read => read.completionTokens)).toEqual(['9'])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('truncates at a stream frame larger than the frame limit: drops it unread, keeps what came before, reads on for the usage', async () => {
    const seen: GatewayUsage[] = []
    const facts = await replayWithin(
      limitedTo(2),
      bind({
        usage: read => {
          seen.push(read)
          return { ok: { items: [], diagnostics: [] } }
        },
      }),
      chunk({ delta: { content: 'abc' } }),
      chunk({ delta: { content: 'x'.repeat(16 + 65_536) } }),
      chunk({ delta: { content: 'late' } }),
      chunk({ finish: 'stop' }),
      chunk(undefined, { usage: { prompt_tokens: 4, completion_tokens: 9 } }),
      DONE,
    )
    expect(sealedOf(facts)).toEqual([expect.objectContaining({ kind: 'text', text: 'abc' })])
    expect(seen.map(read => read.completionTokens)).toEqual(['9'])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('leaves the reasoning unsealed when the frame it dropped came before any answer', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { reasoning: 'why' } }),
      chunk({ delta: { reasoning: 'x'.repeat(16 + 65_536) } }),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(sealedOf(facts)).toEqual([])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('fails as upstream-protocol when the first frame of a stream is larger than the frame limit', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { content: 'x'.repeat(16 + 65_536) } }),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(faultOf(facts)).toMatchObject({
      cause: 'upstream-protocol',
      diagnostic: 'sse-event-too-large',
    })
  })

  it('takes one piece longer than the whole budget as a truncation, not as a frame it cannot read', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { content: 'x'.repeat(100) } }),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(sealedOf(facts)).toEqual([
      expect.objectContaining({ kind: 'text', text: 'x'.repeat(16) }),
    ])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('counts the text a piece at a time in UTF-8 bytes and keeps the start that fits', async () => {
    const facts = await replayWithin(
      limitedTo(1),
      bind(),
      chunk({ delta: { content: 'abcdé' } }),
      chunk({ delta: { content: 'xyz' } }),
      chunk({ finish: 'stop' }),
    )
    expect(sealedOf(facts)).toEqual([expect.objectContaining({ kind: 'text', text: 'abcdéxy' })])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })
})

describe('reasoning detail identity', () => {
  function data(value: JsonValue): unknown {
    switch (value.kind) {
      case 'null':
        return null
      case 'boolean':
      case 'string':
        return value.value
      case 'number':
        return Number(value.lexeme)
      case 'array':
        return value.items.map(data)
      case 'object':
        return Object.fromEntries(value.entries.map(entry => [entry.key, data(entry.value)]))
    }
  }

  async function joined(fragments: readonly Record<string, unknown>[]): Promise<unknown[]> {
    const seen: ReasoningDetail[][] = []
    await replay(
      bind({ seal: details => (seen.push([...details]), { ok: [] }) }),
      ...fragments.map(detail => chunk({ delta: { reasoning_details: [detail] } })),
      chunk({ delta: { content: 'answer' } }),
      chunk({ finish: 'stop' }),
    )
    expect(seen).toHaveLength(1)
    return (seen[0] ?? []).map(detail =>
      Object.fromEntries(Object.entries(detail.raw).map(([key, value]) => [key, data(value)])),
    )
  }

  const base = {
    type: 'reasoning.text',
    id: 'block-1',
    index: 0,
    format: 'fmt-a',
    extension: { source: 'controlled' },
  }
  const { id: _id, ...idless } = base
  const observedText = { type: 'reasoning.text', text: 'Thinking. ', format: 'fmt-a', index: 0 }
  const observedSignature = { type: 'reasoning.text', signature: 'SIG', format: 'fmt-a', index: 0 }

  it('joins same-id text and its late signature and keeps unknown members', async () => {
    expect(
      await joined([
        { ...base, text: 'first ', signature: null },
        { ...base, text: 'second', signature: 'signed-one' },
      ]),
    ).toEqual([{ ...base, text: 'first second', signature: 'signed-one' }])
  })

  it('joins same-id fragments that carry the same signature', async () => {
    expect(
      await joined([
        { ...base, text: 'first ', signature: 'signed-one' },
        { ...base, text: 'second', signature: 'signed-one' },
      ]),
    ).toEqual([{ ...base, text: 'first second', signature: 'signed-one' }])
  })

  it.each([
    ['a different id', { id: 'block-2' }],
    ['a different index', { index: 1 }],
    ['a different format', { format: 'fmt-b' }],
    ['a different unknown member', { extension: { source: 'other' } }],
    ['a conflicting signature', { signature: 'signed-two' }],
    ['a different type', { type: 'reasoning.encrypted', data: 'cipher' }],
  ])('keeps a fragment with %s as its own item', async (_case, change) => {
    const first = { ...base, text: 'first', signature: 'signed-one' }
    const next = { ...base, text: 'second', signature: 'signed-one', ...change }
    expect(await joined([first, next])).toEqual([first, next])
  })

  it('compares unknown members losslessly: key order is free, number lexemes are not', async () => {
    const first = { ...idless, extension: { a: 1, b: 2 }, text: 'x' }
    expect(await joined([first, { ...idless, extension: { b: 2, a: 1 }, text: 'y' }])).toEqual([
      { ...first, text: 'xy' },
    ])
    const seen: ReasoningDetail[][] = []
    await replayStream(
      bind({ seal: details => (seen.push([...details]), { ok: [] }) }),
      new TextEncoder().encode(
        [
          '{"model":"lab/model-a","provider":"Lab","choices":[{"index":0,"delta":{"reasoning_details":[{"type":"reasoning.text","text":"x","index":0,"weight":1}]}}]}',
          '{"model":"lab/model-a","provider":"Lab","choices":[{"index":0,"delta":{"reasoning_details":[{"type":"reasoning.text","text":"y","index":0,"weight":1.0}]}}]}',
          '{"model":"lab/model-a","provider":"Lab","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
        ]
          .map(frame => `data: ${frame}\n\n`)
          .join(''),
      ),
      REQUEST,
    )
    expect(seen[0]).toHaveLength(2)
  })

  it('joins id-less same-index fragments that repeat one signature', async () => {
    expect(
      await joined([
        { ...idless, text: 'first ', signature: 'signed-one' },
        { ...idless, text: 'second', signature: 'signed-one' },
      ]),
    ).toEqual([{ ...idless, text: 'first second', signature: 'signed-one' }])
  })

  it('joins an id-less pair without an index only while both are unsigned', async () => {
    const { index: _index, ...unindexed } = idless
    const first = { ...unindexed, text: 'first', signature: null }
    const next = { ...unindexed, text: 'second', signature: 'signed-one' }
    expect(await joined([first, next])).toEqual([first, next])
    const unsigned = { ...unindexed, text: 'second', signature: null }
    expect(await joined([first, unsigned])).toEqual([
      { ...unindexed, text: 'firstsecond', signature: null },
    ])
  })

  it('rebuilds id-less text and then a signature-only fragment into one signed item', async () => {
    expect(await joined([observedText, observedSignature])).toEqual([
      { ...observedText, signature: 'SIG' },
    ])
    expect(
      await joined([observedText, { ...observedText, text: 'Second.' }, observedSignature]),
    ).toEqual([{ ...observedText, text: 'Thinking. Second.', signature: 'SIG' }])
  })

  it('starts a new item for an unsigned fragment after the late signature', async () => {
    const after = { ...observedText, text: 'next block' }
    expect(await joined([observedText, observedSignature, after])).toEqual([
      { ...observedText, signature: 'SIG' },
      after,
    ])
  })

  it('keeps a late signature on a different index apart', async () => {
    const elsewhere = { ...observedSignature, index: 1 }
    expect(await joined([observedText, elsewhere])).toEqual([observedText, elsewhere])
  })

  it('keeps a text-less fragment without a non-empty signature apart', async () => {
    const { signature: _none, ...textless } = observedSignature
    expect(await joined([observedText, textless])).toEqual([observedText, textless])
    const empty = { ...observedSignature, signature: '' }
    expect(await joined([observedText, empty])).toEqual([observedText, empty])
    const numeric = { ...observedSignature, text: 1 }
    expect(await joined([observedText, numeric])).toEqual([observedText, numeric])
  })

  it('keeps a different second signature apart after the first one arrived', async () => {
    const other = { ...observedSignature, signature: 'SIG-OTHER' }
    expect(await joined([observedText, observedSignature, other])).toEqual([
      { ...observedText, signature: 'SIG' },
      other,
    ])
  })

  it('joins adjacent id-less unsigned fragments whose heads are equal', async () => {
    const { signature: _none, ...absent } = { ...idless, text: 'b ', signature: null }
    expect(
      await joined([
        { ...idless, text: 'a ', signature: null },
        absent,
        { ...idless, text: 'c', signature: null },
      ]),
    ).toEqual([{ ...idless, text: 'a b c', signature: null }])
    const first = { ...idless, text: 'a', signature: null }
    const other = { ...idless, text: 'b', signature: null, index: 1 }
    expect(await joined([first, other])).toEqual([first, other])
  })

  it('fills a null id-less signature from a later same-index signature', async () => {
    expect(
      await joined([
        { ...idless, text: 'first ', signature: null },
        { ...idless, text: 'second', signature: 'signed-one' },
      ]),
    ).toEqual([{ ...idless, text: 'first second', signature: 'signed-one' }])
  })

  it.each([
    ['a signature and then none', 'signed-one', null],
    ['an invalid signature type', null, 7],
    ['an empty signature', null, ''],
  ])('keeps id-less fragments apart when they carry %s', async (_case, early, late) => {
    const first = { ...idless, text: 'first', signature: early }
    const next = { ...idless, text: 'second', signature: late }
    expect(await joined([first, next])).toEqual([first, next])
  })

  it('continues absent and null signatures of one id until the signature arrives', async () => {
    const { signature: _none, ...absent } = { ...base, text: 'b ', signature: null }
    expect(
      await joined([
        { ...base, text: 'a ', signature: null },
        absent,
        { ...base, text: 'c', signature: null },
        { ...base, text: '', signature: 'signed-one' },
      ]),
    ).toEqual([{ ...base, text: 'a b c', signature: 'signed-one' }])
    const { signature: _absent, ...unsigned } = { ...base, text: 'x', signature: null }
    expect(await joined([unsigned, { ...base, text: 'y', signature: null }])).toEqual([
      { ...base, text: 'xy', signature: null },
    ])
  })

  it('keeps an unsigned fragment after a signed fragment of the same id apart', async () => {
    const signed = { ...base, text: 'first', signature: 'signed-one' }
    const unsigned = { ...base, text: 'second', signature: null }
    expect(await joined([signed, unsigned])).toEqual([signed, unsigned])
  })

  it.each([
    ['numeric', 7],
    ['empty string', ''],
    ['object', { value: 'signed-one' }],
  ])('does not let a %s signature join fragments', async (_case, signature) => {
    const unsigned = { ...base, text: 'first', signature: null }
    const invalid = { ...base, text: 'first', signature }
    const next = { ...base, text: 'second', signature }
    expect(await joined([unsigned, next])).toEqual([unsigned, next])
    expect(await joined([invalid, next])).toEqual([invalid, next])
  })

  it.each([
    ['an empty id', { id: '' }],
    ['a non-string text', { text: 1 }],
  ])('keeps fragments with %s apart', async (_case, change) => {
    const first = { ...base, text: 'first', signature: null, ...change }
    const next = { ...base, text: 'second', signature: 'signed-one', ...change }
    expect(await joined([first, next])).toEqual([first, next])
  })

  it('refuses the chunk of a fragment with a non-string id', async () => {
    const facts = await replay(
      bind(),
      chunk({ delta: { reasoning_details: [{ ...base, id: 1, text: 'first' }] } }),
    )
    expect(endedOf(facts)).toEqual(protocolFault('reasoning-detail-shape'))
  })

  it('keeps same-id encrypted items apart and joins summaries by the same identity', async () => {
    const encrypted = { ...base, type: 'reasoning.encrypted', data: 'cipher' }
    expect(await joined([encrypted, encrypted])).toEqual([encrypted, encrypted])
    const summary = { type: 'reasoning.summary', format: 'fmt-b', index: 0 }
    expect(
      await joined([
        { ...summary, summary: 'first ' },
        { ...summary, summary: 'second' },
      ]),
    ).toEqual([{ ...summary, summary: 'first second' }])
    const named = { ...summary, id: 'sum-1' }
    expect(
      await joined([
        { ...named, summary: 'a' },
        { ...named, summary: 'b' },
      ]),
    ).toEqual([{ ...named, summary: 'ab' }])
    const apart = [
      { ...named, summary: 'a' },
      { ...named, id: 'sum-2', summary: 'b' },
    ]
    expect(await joined(apart)).toEqual(apart)
    const empty = [
      { ...summary, id: '', summary: 'a' },
      { ...summary, id: '', summary: 'b' },
    ]
    expect(await joined(empty)).toEqual(empty)
  })
})

describe('tool calls', () => {
  const call = (fields: Record<string, unknown>) => ({
    delta: { tool_calls: [{ index: 0, ...fields }] },
  })

  it('buffers argument text until the name, then streams a tool-arguments block and seals a call', async () => {
    const facts = await replay(
      bind(),
      chunk(call({ id: 'call_1', function: { arguments: '{"q":' } })),
      chunk(call({ type: 'function', function: { name: 'lookup', arguments: '"x"' } })),
      chunk(call({ function: { arguments: '}' } })),
      chunk({ finish: 'tool_calls' }),
    )
    expect(facts).toEqual([
      { kind: 'block-open', index: '0', mode: 'append', content: 'tool-arguments', tool: 'lookup' },
      { kind: 'block-delta', index: '0', delta: '{"q":' },
      { kind: 'block-delta', index: '0', delta: '"x"' },
      { kind: 'block-delta', index: '0', delta: '}' },
      {
        kind: 'block-seal',
        index: '0',
        block: {
          kind: 'tool_call',
          id: 'b0',
          visibility: SHOWN,
          callId: 'call_1',
          name: 'lookup',
          arguments: {
            kind: 'object',
            entries: [{ key: 'q', value: { kind: 'string', value: 'x' } }],
          },
        },
      },
      ACCOUNT,
      { kind: 'ended', termination: { kind: 'completed', reason: 'tool-suggestions' } },
    ])
  })

  it('reads empty argument text as an empty object', async () => {
    const facts = await replay(
      bind(),
      chunk(call({ id: 'call_1', function: { name: 'now', arguments: '' } })),
      chunk({ finish: 'tool_calls' }),
    )
    expect(sealedOf(facts)).toEqual([
      expect.objectContaining({ kind: 'tool_call', arguments: { kind: 'object', entries: [] } }),
    ])
  })

  it('a finish while a fragment still has no name is a protocol fault', async () => {
    const facts = await replay(
      bind(),
      chunk(call({ id: 'c', function: { arguments: '{}' } })),
      chunk({ finish: 'stop' }),
    )
    expect(endedOf(facts)).toEqual(protocolFault('tool-call-without-name'))
  })

  it('truncates where argument text outgrows the buffer budget, before or after the name, and seals no call', async () => {
    const before = await replayWithin(
      limitedTo(1),
      bind(),
      chunk(call({ id: 'c', function: { arguments: '{"a"' } })),
      chunk(call({ function: { arguments: ':1, "b": 2}' } })),
      chunk(call({ function: { name: 'now' } })),
      chunk({ finish: 'tool_calls' }),
    )
    expect(sealedOf(before)).toEqual([])
    expect(endedOf(before)).toEqual(BUFFER_TRUNCATED)
    const after = await replayWithin(
      limitedTo(1),
      bind(),
      chunk(call({ id: 'c', function: { name: 'now', arguments: '{"a"' } })),
      chunk(call({ function: { arguments: ':1, "b": 2}' } })),
    )
    expect(sealedOf(after)).toEqual([])
    expect(endedOf(after)).toEqual(BUFFER_TRUNCATED)
  })

  it('gives a call whose arguments do not decode as the text it came with, beside the calls that do', async () => {
    const facts = await replay(
      bind(),
      chunk(call({ id: 'c', function: { name: 'f', arguments: '{' } })),
      chunk(call({ index: 1, id: 'd', function: { name: 'g', arguments: '{}' } })),
      chunk({ finish: 'tool_calls' }),
    )
    expect(sealedOf(facts)).toEqual([
      expect.objectContaining({ kind: 'tool_call_unparsed', callId: 'c', name: 'f', raw: '{' }),
      expect.objectContaining({ kind: 'tool_call', callId: 'd', name: 'g' }),
    ])
    expect(endedOf(facts)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'tool-suggestions' },
    })
  })

  it('a call without an id or a changed name are protocol faults', async () => {
    const noId = await replay(
      bind(),
      chunk(call({ function: { name: 'f', arguments: '{}' } })),
      chunk({ finish: 'tool_calls' }),
    )
    expect(endedOf(noId)).toEqual(protocolFault('tool-call-without-id'))
    const renamed = await replay(
      bind(),
      chunk(call({ id: 'c', function: { name: 'f' } })),
      chunk(call({ function: { name: 'g' } })),
    )
    expect(endedOf(renamed)).toEqual(protocolFault('tool-name-changed'))
  })
})

describe('finish', () => {
  const toolCall = chunk({
    delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'f', arguments: '{}' } }] },
  })

  it('maps stop, tool_calls and length to completed', async () => {
    for (const [finish, termination, content] of [
      ['stop', { kind: 'completed', reason: 'stop' }, chunk({ delta: { content: 'x' } })],
      ['tool_calls', { kind: 'completed', reason: 'tool-suggestions' }, toolCall],
      [
        'length',
        { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
        chunk({ delta: { content: 'x' } }),
      ],
    ] as const) {
      const facts = await replay(bind(), content, chunk({ finish }))
      expect(endedOf(facts)).toEqual({ kind: 'ended', termination })
    }
  })

  it('completes a stop with thinking only, or with a tool call only', async () => {
    const thinking = await replay(
      bind(),
      chunk({ delta: { reasoning: 'hm' } }),
      chunk({ finish: 'stop' }),
    )
    expect(endedOf(thinking)).toEqual(STOP)
    expect(endedOf(await replay(bind(), toolCall, chunk({ finish: 'stop' })))).toEqual(STOP)
  })

  it('fails a stop or tool_calls finish without content, seals nothing and still reads the usage tail', async () => {
    const usage = { prompt_tokens: 9 }
    const seen: GatewayUsage[] = []
    const usageHook: VendorHooks['usage'] = read => {
      seen.push(read)
      return { ok: { items: [], diagnostics: [] } }
    }
    for (const finish of ['stop', 'tool_calls']) {
      const facts = await replay(
        bind({
          usage: usageHook,
          seal: () => ({ ok: [{ payload: { kind: 'string', value: 'p' } }] }),
        }),
        chunk({ delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }] } }),
        chunk({ delta: { content: '' }, finish }),
        { ...chunk(), choices: [], usage },
        DONE,
      )
      expect(facts).toEqual([ACCOUNT, protocolFault('finish-without-content')])
    }
    expect(seen.map(read => read.promptTokens)).toEqual(['9', '9'])
  })

  it('fails a tool_calls finish without a tool call', async () => {
    const facts = await replay(
      bind(),
      chunk({ delta: { content: 'x' } }),
      chunk({ finish: 'tool_calls' }),
    )
    expect(sealedOf(facts)).toEqual([])
    expect(endedOf(facts)).toEqual(protocolFault('finish-without-tool-call'))
  })

  it('a length finish without content still ends as a limit', async () => {
    const facts = await replay(bind(), chunk({ finish: 'length' }))
    expect(endedOf(facts)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
    })
  })

  it('reads a call cut short as truncation when the upstream says it stopped at its output limit, and only then', async () => {
    const native = (finish: string, reason: string) => {
      const value = chunk({ finish })
      const [choice] = value['choices'] as Record<string, unknown>[]
      return { ...value, choices: [{ ...choice, native_finish_reason: reason }] }
    }
    const call = (index: number, id: string, args: string) =>
      chunk({
        delta: { tool_calls: [{ index, id, function: { name: 'f', arguments: args } }] },
      })
    const cut = await replay(
      bind(),
      call(0, 'c0', '{"a":1}'),
      call(1, 'c1', '{"a":'),
      native('tool_calls', 'length'),
    )
    expect(sealedOf(cut)).toEqual([expect.objectContaining({ kind: 'tool_call', callId: 'c0' })])
    expect(endedOf(cut)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
    })
    const whole = await replay(bind(), call(0, 'c0', '{"a":1}'), native('tool_calls', 'length'))
    expect(endedOf(whole)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'tool-suggestions' },
    })
    const broken = await replay(bind(), call(0, 'c0', '{"a":'), native('tool_calls', 'tool_calls'))
    expect(sealedOf(broken)).toEqual([
      expect.objectContaining({ kind: 'tool_call_unparsed', callId: 'c0', raw: '{"a":' }),
    ])
    expect(endedOf(broken)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'tool-suggestions' },
    })
  })

  it('after length seals text, thinking and reasoning, and keeps a tool-arguments block open', async () => {
    const facts = await replay(
      bind({ seal: () => ({ ok: [{ payload: { kind: 'string', value: 'p' } }] }) }),
      chunk({
        delta: { reasoning: 'r', reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }] },
      }),
      chunk({ delta: { content: 't' } }),
      chunk({
        delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'f', arguments: '{"a":' } }] },
      }),
      chunk({ finish: 'length' }),
    )
    expect(sealedOf(facts).map(block => block.kind)).toEqual([
      'thinking',
      'text',
      'reasoning_state',
    ])
  })

  it('any other finish fails as rejected input with the finish value, and seals nothing', async () => {
    const facts = await replay(
      bind(),
      chunk({ delta: { content: 'x' } }),
      chunk({ finish: 'content_filter' }),
    )
    expect(sealedOf(facts)).toEqual([])
    expect(faultOf(facts)).toEqual({
      cause: 'input-rejected',
      diagnostic: 'finish-reason-content_filter',
      upstreamStatus: null,
    })
  })

  it('does not copy an unusual finish value into the diagnostic', async () => {
    const facts = await replay(bind(), chunk({ finish: 'Bad Value <secret>' }))
    expect(faultOf(facts).diagnostic).toBe('finish-reason-other')
  })
})

describe('tail after finish', () => {
  const usage = { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 }

  it('accepts the same finish again with an empty delta and usage, then a usage-only frame', async () => {
    const facts = await replay(
      bind(),
      chunk({ delta: { content: 'x' } }),
      chunk({ delta: { content: '', role: 'assistant' }, finish: 'stop' }),
      chunk({ delta: { content: '', role: 'assistant' }, finish: 'stop' }, { usage }),
      { ...chunk(), choices: [], usage },
      DONE,
    )
    expect(endedOf(facts)).toEqual(STOP)
  })

  it('refuses more tail frames than usageTail.maxFrames', async () => {
    const record = testRecord()
    const strict = testRecord({ wire: { ...record.wire, usageTail: { maxFrames: 1 } } })
    const facts = await replay(
      bind({ record: strict }),
      chunk({ finish: 'stop' }),
      chunk({ finish: 'stop' }, { usage }),
      chunk(undefined, { usage }),
    )
    expect(endedOf(facts)).toEqual(protocolFault('usage-tail-too-long'))
  })

  it('refuses content or another finish in a tail frame', async () => {
    const content = await replay(
      bind(),
      chunk({ finish: 'stop' }),
      chunk({ delta: { content: 'late' } }),
    )
    expect(endedOf(content)).toEqual(protocolFault('content-after-finish'))
    const changed = await replay(bind(), chunk({ finish: 'stop' }), chunk({ finish: 'length' }))
    expect(endedOf(changed)).toEqual(protocolFault('finish-changed'))
  })
})

describe('account', () => {
  const usage = {
    prompt_tokens: 9,
    completion_tokens: 3,
    prompt_tokens_details: { cached_tokens: 2 },
    completion_tokens_details: { reasoning_tokens: 1 },
    cost: 0.00012345,
  }
  const items: ChatUsage['items'] = [{ name: 'output', state: 'known', lexeme: '3', unit: 'token' }]
  const inconsistent: UsageDiagnostic = { kind: 'usage-inconsistent', field: 'input' }

  it('gives the account of the last usage, then the usage diagnostics, before the termination', async () => {
    const seen: GatewayUsage[] = []
    const facts = await replay(
      bind({
        usage: read => {
          seen.push(read)
          return { ok: { items, diagnostics: [inconsistent] } }
        },
      }),
      chunk({ delta: { content: 'x' } }, { usage: { prompt_tokens: 1 } }),
      chunk({ finish: 'length' }),
      { ...chunk(), choices: [], usage },
      DONE,
    )
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      promptTokens: '9',
      completionTokens: '3',
      cachedTokens: '2',
      reasoningTokens: '1',
    })
    expect(facts.slice(-3)).toEqual([
      {
        kind: 'account',
        event: 'usage',
        value: {
          usage: items,
          cost: [
            {
              state: 'known',
              lexeme: '0.00012345',
              unit: 'openrouter-credit',
              source: 'billable',
            },
          ],
          trimmed: { state: 'unknown', unit: 'token' },
          place: 'openrouter/Lab',
          duration: { state: 'unknown' },
          revision: '1',
        },
      },
      { kind: 'diagnostic', value: inconsistent },
      {
        kind: 'ended',
        termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
      },
    ])
  })

  it('gives the usage hook unknown counts when the response reported no usage, and no cost', async () => {
    const seen: GatewayUsage[] = []
    const facts = await replay(
      bind({
        usage: read => {
          seen.push(read)
          return { ok: { items: [], diagnostics: [] } }
        },
      }),
      chunk({ delta: { content: 'x' } }),
      chunk({ finish: 'stop' }),
    )
    expect(seen).toEqual([
      {
        promptTokens: null,
        completionTokens: null,
        cachedTokens: null,
        reasoningTokens: null,
        raw: {},
      },
    ])
    expect(facts.slice(-2)).toEqual([ACCOUNT, STOP])
  })

  it('writes a cost in exponent form as its exact plain decimal lexeme', async () => {
    const cases = [
      ['2.25e-7', '0.000000225'],
      ['1e-7', '0.0000001'],
      ['1.50E+2', '150'],
      ['0.000858', '0.000858'],
      ['0e0', '0'],
    ] as const
    for (const [lexeme, plain] of cases) {
      const frame = JSON.stringify(chunk({ finish: 'stop' }, { usage: { cost: 0 } })).replace(
        '"cost":0',
        `"cost":${lexeme}`,
      )
      const facts = await replay(bind(), chunk({ delta: { content: 'x' } }), frame)
      expect(facts.find(fact => fact.kind === 'account')).toMatchObject({
        value: {
          cost: [{ state: 'known', lexeme: plain, unit: 'openrouter-credit', source: 'billable' }],
        },
      })
    }
  })

  it('reports the cost unit and the place prefix of the route the response comes from', async () => {
    const facts = await replayStream(
      bind(),
      sse(chunk({ delta: { content: 'x' } }), chunk({ finish: 'stop' }, { usage: { cost: 0.5 } })),
      REQUEST,
      { place: 'test-gateway', costUnit: 'test-credit' },
    )
    expect(facts.find(fact => fact.kind === 'account')).toMatchObject({
      value: {
        cost: [{ state: 'known', lexeme: '0.5', unit: 'test-credit', source: 'billable' }],
        place: 'test-gateway/Lab',
      },
    })
  })

  it('keeps a negative cost or a cost that is not a number as unknown', async () => {
    for (const cost of [-1, -2.5e-7, 'free'])
      expect(
        (
          await replay(
            bind(),
            chunk({ delta: { content: 'x' } }),
            chunk({ finish: 'stop' }, { usage: { cost } }),
          )
        ).find(fact => fact.kind === 'account'),
      ).toMatchObject({
        value: { cost: [{ state: 'unknown', unit: 'openrouter-credit', source: 'billable' }] },
      })
  })

  it('also accounts for a response that a finish rejects', async () => {
    const facts = await replay(bind(), chunk({ finish: 'content_filter' }, { usage }))
    expect(facts.map(fact => fact.kind)).toEqual(['account', 'ended'])
  })

  it('ends with the fault of the usage hook, without an account', async () => {
    const fault: ModelFault = {
      cause: 'upstream-protocol',
      diagnostic: 'usage-test',
      upstreamStatus: null,
    }
    const facts = await replay(
      bind({ usage: () => ({ failure: fault }) }),
      chunk({ finish: 'stop' }),
    )
    expect(facts).toEqual([{ kind: 'ended', termination: { kind: 'failed', fault } }])
  })

  it('gives no account for a stream that fails before its end', async () => {
    const facts = await replay(bind(), chunk({ delta: { content: 'x' } }, { usage }), DONE)
    expect(facts.some(fact => fact.kind === 'account')).toBe(false)
  })
})

describe('account of a response that fails after its finish', () => {
  const usage = { prompt_tokens: 9, completion_tokens: 3 }
  const finished = [chunk({ delta: { content: 'x' } }), chunk({ finish: 'stop' }, { usage })]
  const inconsistent: UsageDiagnostic = { kind: 'usage-inconsistent', field: 'input' }
  const keeping: VendorHooks['usage'] = read => ({
    ok: {
      items:
        read.promptTokens === null
          ? []
          : [{ name: 'input', state: 'known', lexeme: read.promptTokens, unit: 'token' }],
      diagnostics: [inconsistent],
    },
  })
  const account = (items: ChatUsage['items']): TransportFact => ({
    kind: 'account',
    event: 'usage',
    value: {
      usage: items,
      cost: [{ state: 'unknown', unit: 'openrouter-credit', source: 'billable' }],
      trimmed: { state: 'unknown', unit: 'token' },
      place: 'openrouter/Lab',
      duration: { state: 'unknown' },
      revision: '1',
    },
  })
  const kept = account([{ name: 'input', state: 'known', lexeme: '9', unit: 'token' }])

  async function failing(
    events: readonly (Record<string, unknown> | string)[],
    error: Error,
  ): Promise<readonly SentFact[]> {
    const bytes = sse(...events)
    const decoding = decodeBody({
      body: (async function* () {
        yield bytes
        throw error
      })(),
      decoder: bind({ usage: keeping }).createDecoder({
        request: REQUEST,
        accounting: OPENROUTER_ACCOUNTING,
        budget: TEST_BUDGET,
      }),
      url: new URL('https://api.test.example/v1/'),
      endMarker: GATEWAY_END_MARKER,
      limits: { maxEventBytes: 65_536, json: TEST_ARGUMENT_LIMITS },
      letGo: () => undefined,
      progress: { bodyComplete: false },
    })
    const facts: SentFact[] = []
    let step = await decoding.next()
    while (step.done !== true) {
      facts.push(step.value)
      step = await decoding.next()
    }
    return [...facts, { kind: 'ended', termination: terminationOf(step.value) }]
  }

  it('keeps the usage received when the body is lost after the finish', async () => {
    const facts = await failing(finished, new ResponseBodyReadError(new Error('reset')))
    expect(facts.slice(-3)).toEqual([
      kept,
      { kind: 'diagnostic', value: inconsistent },
      {
        kind: 'ended',
        termination: {
          kind: 'failed',
          fault: { cause: 'stream-lost', diagnostic: 'response-body-lost', upstreamStatus: null },
        },
      },
    ])
  })

  it('keeps the usage received when the send is stopped after the finish', async () => {
    const facts = await failing(finished, new ResponseBodyStoppedError())
    expect(facts.slice(-3)).toEqual([
      kept,
      { kind: 'diagnostic', value: inconsistent },
      { kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } },
    ])
  })

  it('keeps the usage received when a later frame is malformed or refused', async () => {
    const record = testRecord()
    const strict = testRecord({ wire: { ...record.wire, usageTail: { maxFrames: 1 } } })
    const cases = [
      { record, events: [...finished, '{not json'], fault: protocolFault('frame-invalid-json') },
      {
        record: strict,
        events: [...finished, chunk(undefined, { usage }), chunk(undefined, { usage })],
        fault: protocolFault('usage-tail-too-long'),
      },
      {
        record,
        events: [...finished, chunk({ delta: { content: 'late' } })],
        fault: protocolFault('content-after-finish'),
      },
    ]
    for (const item of cases) {
      const facts = await replay(bind({ record: item.record, usage: keeping }), ...item.events)
      expect(facts.slice(-3)).toEqual([
        kept,
        { kind: 'diagnostic', value: inconsistent },
        item.fault,
      ])
    }
  })

  it('keeps the unknown usage of a finish without usage, and gives none before the finish', async () => {
    const without = await failing(
      [chunk({ delta: { content: 'x' } }), chunk({ finish: 'stop' })],
      new ResponseBodyReadError(new Error('reset')),
    )
    expect(without.filter(fact => fact.kind === 'account')).toEqual([account([])])
    const before = await failing(
      [chunk({ delta: { content: 'x' } }, { usage })],
      new ResponseBodyReadError(new Error('reset')),
    )
    expect(before.some(fact => fact.kind === 'account' || fact.kind === 'diagnostic')).toBe(false)
  })

  it('the decoder gives the account and the fault from end() after it refused a frame', () => {
    const decoder = bind({ usage: keeping }).createDecoder({
      request: REQUEST,
      accounting: OPENROUTER_ACCOUNTING,
      budget: TEST_BUDGET,
    })
    const frame = (value: Record<string, unknown>) => {
      const read = readJsonText(JSON.stringify(value), TEST_ARGUMENT_LIMITS)
      if (read.kind !== 'ok') throw new Error('not JSON')
      return decoder.accept({ kind: 'data', value: read.value })
    }
    frame(chunk({ delta: { content: 'x' } }))
    frame(chunk({ finish: 'stop' }, { usage }))
    const fault = {
      cause: 'upstream-protocol',
      diagnostic: 'content-after-finish',
      upstreamStatus: null,
    }
    expect(frame(chunk({ delta: { content: 'late' } }))).toEqual({ failure: fault })
    expect(frame(chunk(undefined, { usage }))).toMatchObject({
      failure: { diagnostic: 'frame-after-end' },
    })
    expect(decoder.end()).toEqual({
      ok: [
        kept,
        { kind: 'diagnostic', value: inconsistent },
        { kind: 'ended', termination: { kind: 'failed', fault } },
      ],
    })
    expect(decoder.end()).toMatchObject({ failure: { diagnostic: 'decoder-already-ended' } })
  })
})

describe('served model and provider', () => {
  it('the first chunk must report a pinned provider and a model', async () => {
    const other = await replay(bind(), chunk({ finish: 'stop' }, { provider: 'Elsewhere' }))
    expect(endedOf(other)).toEqual(protocolFault('provider-not-pinned'))
    const silent = await replay(bind(), chunk({ finish: 'stop' }, { provider: null }))
    expect(endedOf(silent)).toEqual(protocolFault('serving-not-reported'))
  })

  it('a later chunk must not change the provider or the model', async () => {
    const record = testRecord({ serving: { order: ['Lab'], reports: ['Lab', 'Lab2'] } })
    const provider = await replay(
      bind({ record }),
      chunk({ delta: { content: 'a' } }),
      chunk({ finish: 'stop' }, { provider: 'Lab2' }),
    )
    expect(endedOf(provider)).toEqual(protocolFault('provider-changed'))
    const model = await replay(
      bind(),
      chunk({ delta: { content: 'a' } }),
      chunk({ finish: 'stop' }, { model: 'lab/other' }),
    )
    expect(endedOf(model)).toEqual(protocolFault('model-changed'))
  })
})

describe('in-band error', () => {
  it('maps a numeric code like an HTTP status and carries what the upstream said, keys taken out', async () => {
    const message = 'Rate limit for key sk-or-v1-0123456789abcdef, see https://openrouter.ai/limits'
    const facts = await replay(
      bind(),
      chunk({ delta: { content: 'x' } }),
      chunk({ finish: 'error' }, { error: { code: 429, message } }),
    )
    expect(faultOf(facts)).toEqual({
      cause: 'upstream-unavailable',
      diagnostic: 'in-band-error: Rate limit for key <secret>, see <url>',
      upstreamStatus: '429',
      throttled: true,
    })
    expect(JSON.stringify(facts)).not.toContain('sk-or')
  })

  it('marks only the code 429 as throttled', async () => {
    for (const code of [500, 502, 503]) {
      const facts = await replay(bind(), { error: { code, message: 'm' } })
      expect(faultOf(facts)).toEqual({
        cause: 'upstream-unavailable',
        diagnostic: 'in-band-error: m',
        upstreamStatus: String(code),
      })
    }
  })

  it('keeps the codes at the edges of the status range as statuses', async () => {
    for (const [code, cause] of [
      [100, 'upstream-protocol'],
      [599, 'upstream-unavailable'],
    ] as const) {
      const facts = await replay(bind(), { error: { code, message: 'm' } })
      expect(faultOf(facts)).toEqual({
        cause,
        diagnostic: 'in-band-error: m',
        upstreamStatus: String(code),
      })
    }
  })

  it('keeps a code as the status only when it is one; any other number gives no status', async () => {
    for (const code of [0, 42, 99, 600, 4290, 1001]) {
      const facts = await replay(bind(), { error: { code, message: 'm' } })
      expect(faultOf(facts)).toEqual({
        cause: 'upstream-protocol',
        diagnostic: 'in-band-error: m',
        upstreamStatus: null,
      })
    }
  })

  it.each([
    [{ code: 'server_error' }, { cause: 'upstream-unavailable' }],
    [{ code: 'something_new' }, { cause: 'unclassified' }],
    [{ metadata: { error_type: 'provider_overloaded' } }, { cause: 'upstream-unavailable' }],
    [
      { metadata: { error_type: 'rate_limit_exceeded' } },
      { cause: 'upstream-unavailable', throttled: true },
    ],
    [
      { metadata: { error_type: 'payment_required' } },
      { cause: 'input-rejected', exhausted: true },
    ],
  ])('an error without a numeric code is what its name says: %j', async (error, fault) => {
    const facts = await replay(bind(), { error: { ...error, message: 'm' } })
    expect(faultOf(facts)).toEqual({
      diagnostic: 'in-band-error: m',
      upstreamStatus: null,
      ...fault,
    })
  })
})

describe('end of the stream', () => {
  it('a body that ends after the finish without the end marker completes', async () => {
    const facts = await replay(
      bind(),
      chunk({ delta: { content: 'x' } }),
      chunk({ finish: 'stop' }),
    )
    expect(endedOf(facts)).toEqual(STOP)
  })

  it('a stream without a finish is lost, with or without the end marker', async () => {
    const lost = { cause: 'stream-lost', diagnostic: 'ended-without-finish', upstreamStatus: null }
    expect(faultOf(await replay(bind(), chunk({ delta: { content: 'x' } })))).toEqual(lost)
    expect(faultOf(await replay(bind(), chunk({ delta: { content: 'x' } }), DONE))).toEqual(lost)
  })

  it('seals what had arrived whole when a passing fault breaks the stream off, and nothing when the fault does not pass', async () => {
    const call = (index: number, id: string, args: string) =>
      chunk({
        delta: {
          tool_calls: [
            { index, id, type: 'function', function: { name: 'look', arguments: args } },
          ],
        },
      })
    const begun = [
      chunk({ delta: { content: 'x' } }),
      call(0, 'c1', '{"q":1}'),
      call(1, 'c2', '{"q":'),
    ]
    const seals = (facts: readonly SentFact[]) =>
      facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    const kept = [
      { kind: 'text', text: 'x' },
      { kind: 'tool_call', callId: 'c1' },
    ]
    const lost = await replay(bind(), ...begun)
    expect(faultOf(lost).cause).toBe('stream-lost')
    expect(seals(lost)).toMatchObject(kept)
    const away = await replay(bind(), ...begun, { error: { code: 502, message: 'went away' } })
    expect(faultOf(away).cause).toBe('upstream-unavailable')
    expect(seals(away)).toMatchObject(kept)
    const wrong = await replay(bind(), ...begun, 'not json')
    expect(faultOf(wrong).cause).toBe('upstream-protocol')
    expect(seals(wrong)).toEqual([])
  })

  it('reads a refusal of reasoning state only through the hook its family gives, with no place', () => {
    expect(
      bind().createDecoder({
        request: REQUEST,
        accounting: OPENROUTER_ACCOUNTING,
        budget: TEST_BUDGET,
      }).refused,
    ).toBe(undefined)
    const record = testRecord()
    const probe = engineProbe()
    const decoder = bindChatCompletions({
      record,
      supplier: supplierOf(record),
      hooks: {
        ...testHooks(probe, true),
        replayRefused: (status, body) =>
          status === 400 && body.includes('THOUGHT_SIGNATURE') ? 'signature_invalid' : null,
      },
      meter: testMeter(record, probe),
      limits: LIMITS,
      release: async () => undefined,
    }).createDecoder({ request: REQUEST, accounting: OPENROUTER_ACCOUNTING, budget: TEST_BUDGET })
    expect(decoder.refused?.(400, 'INVALID_THOUGHT_SIGNATURE')).toEqual({
      fault: {
        cause: 'replay-rejected',
        replayCarried: true,
        diagnostic: 'replay-signature',
        upstreamStatus: '400',
      },
      at: null,
      reason: 'signature_invalid',
    })
    expect(decoder.refused?.(400, 'max_tokens: too large')).toBeNull()
  })

  it('an ended decoder refuses every later frame and a second end', () => {
    const decoder = bind().createDecoder({
      request: REQUEST,
      accounting: OPENROUTER_ACCOUNTING,
      budget: TEST_BUDGET,
    })
    expect(decoder.accept({ kind: 'end-marker' })).toEqual({ ok: [] })
    expect(decoder.end()).toMatchObject({ failure: { cause: 'stream-lost' } })
    expect(decoder.accept({ kind: 'data', value: { kind: 'object', entries: [] } })).toEqual({
      failure: { cause: 'upstream-protocol', diagnostic: 'frame-after-end', upstreamStatus: null },
    })
    expect(decoder.end()).toMatchObject({ failure: { diagnostic: 'decoder-already-ended' } })
  })

  it('each dispatch has its own decoder state', async () => {
    const binding = bind()
    await replay(binding, chunk({ delta: { content: 'first' } }), chunk({ finish: 'stop' }))
    const second = await replay(
      binding,
      chunk({ delta: { content: 'second' } }),
      chunk({ finish: 'stop' }),
    )
    expect(second[0]).toEqual({ kind: 'block-open', index: '0', mode: 'append', content: 'text' })
  })
})

describe('chunk shape', () => {
  it('refuses a chunk with two choices, a non-object chunk and unsupported output members', async () => {
    const two = await replay(bind(), {
      ...chunk(),
      choices: [
        { index: 0, delta: {} },
        { index: 1, delta: {} },
      ],
    })
    expect(endedOf(two)).toEqual(protocolFault('multiple-choices'))
    const scalar = await replay(bind(), '42')
    expect(endedOf(scalar)).toEqual(protocolFault('chunk-not-object'))
    const audio = await replay(bind(), chunk({ delta: { audio: { data: 'x' } } }))
    expect(endedOf(audio)).toEqual(protocolFault('unsupported-delta-member'))
  })
})

describe('synthetic streams in the shape of real gateway streams', () => {
  it('summary reasoning with an encrypted item and a doubled finish chunk', async () => {
    const summary = (text: string) => ({
      content: '',
      role: 'assistant',
      reasoning: text,
      reasoning_details: [{ type: 'reasoning.summary', summary: text, format: 'fmt-a', index: 0 }],
    })
    const seen: ReasoningDetail[][] = []
    const facts = await replay(
      bind({
        seal: details => {
          seen.push([...details])
          return { ok: [{ payload: { kind: 'string', value: 'sealed' } }] }
        },
      }),
      chunk({ delta: summary('**Plan**') }),
      chunk({ delta: summary(' greet') }),
      chunk({
        delta: {
          content: '',
          role: 'assistant',
          reasoning: null,
          reasoning_details: [
            { type: 'reasoning.encrypted', data: 'opaque', format: 'fmt-a', id: 'rs_1', index: 1 },
          ],
        },
      }),
      chunk({ delta: { content: 'Hello', role: 'assistant' } }),
      chunk({ delta: { content: '!', role: 'assistant' } }),
      chunk({ delta: { content: '', role: 'assistant', reasoning: null }, finish: 'stop' }),
      chunk(
        { delta: { content: '', role: 'assistant' }, finish: 'stop' },
        { service_tier: 'default', usage: { prompt_tokens: 9, completion_tokens: 54 } },
      ),
      DONE,
    )
    expect(seen[0]?.map(detail => detail.type)).toEqual([
      'reasoning.summary',
      'reasoning.encrypted',
    ])
    expect(sealedOf(facts)).toEqual([
      { kind: 'thinking', id: 'b0', visibility: SHOWN, text: '**Plan** greet' },
      { kind: 'text', id: 'b1', visibility: SHOWN, text: 'Hello!' },
      {
        kind: 'reasoning_state',
        id: 'b2',
        visibility: { toHuman: false, toModel: true },
        payload: { kind: 'string', value: 'sealed' },
        pairs: ['b0'],
      },
    ])
    expect(endedOf(facts)).toEqual(STOP)
  })

  it('text reasoning whose signature arrives alone, then the doubled finish chunk', async () => {
    const text = (value: string) => ({
      content: '',
      role: 'assistant',
      reasoning: value,
      reasoning_details: [{ type: 'reasoning.text', text: value, format: 'fmt-b', index: 0 }],
    })
    const seen: ReasoningDetail[][] = []
    const facts = await replay(
      bind({
        seal: details => {
          seen.push([...details])
          return { ok: [{ payload: { kind: 'string', value: 'group' } }] }
        },
      }),
      chunk({ delta: text('17×20') }),
      chunk({ delta: text(' is 340') }),
      chunk({
        delta: {
          content: '',
          role: 'assistant',
          reasoning_details: [
            { type: 'reasoning.text', signature: 'SIG', format: 'fmt-b', index: 0 },
          ],
        },
      }),
      chunk({ delta: { content: '340', role: 'assistant' } }),
      chunk({ delta: { content: '', role: 'assistant', reasoning: null }, finish: 'stop' }),
      chunk(
        { delta: { content: '', role: 'assistant' }, finish: 'stop' },
        { usage: { prompt_tokens: 19 } },
      ),
      DONE,
    )
    expect(seen[0]).toHaveLength(1)
    expect(seen[0]?.[0]?.raw['signature']).toEqual({ kind: 'string', value: 'SIG' })
    expect(seen[0]?.[0]?.raw['text']).toEqual({ kind: 'string', value: '17×20 is 340' })
    expect(sealedOf(facts).map(block => block.kind)).toEqual([
      'thinking',
      'text',
      'reasoning_state',
    ])
    expect(endedOf(facts)).toEqual(STOP)
  })
})

describe('binding limits', () => {
  it('refuses limits that are not positive integers', () => {
    expect(() =>
      bind({ limits: { ...LIMITS, toolArguments: { ...LIMITS.toolArguments, maxItems: 0 } } }),
    ).toThrow(RangeError)
    expect(() =>
      bind({ limits: { ...LIMITS, toolArguments: { ...LIMITS.toolArguments, maxDepth: 1.5 } } }),
    ).toThrow(RangeError)
  })
})

describe('the buffer budget, case by case', () => {
  const huge = () => chunk({ delta: { content: 'x'.repeat(16 + 65_536) } })
  const callChunk = (index: number, id: string, args: string, name: string | null = 'f') =>
    chunk({
      delta: {
        tool_calls: [
          { index, id, function: name === null ? { arguments: args } : { name, arguments: args } },
        ],
      },
    })
  const native = (finish: string, reason: string) => {
    const value = chunk({ finish })
    const [choice] = value['choices'] as Record<string, unknown>[]
    return { ...value, choices: [{ ...choice, native_finish_reason: reason }] }
  }

  it('skips a frame too large for it once the reply is cut: the cut stands', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { content: 'abc' } }),
      huge(),
      huge(),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(sealedOf(facts)).toEqual([expect.objectContaining({ kind: 'text', text: 'abc' })])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('cannot read a frame too large for it after the finish', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { content: 'abc' } }),
      chunk({ finish: 'stop' }),
      chunk(undefined, { pad: 'x'.repeat(16 + 65_536) }),
      DONE,
    )
    expect(faultOf(facts)).toMatchObject({
      cause: 'upstream-protocol',
      diagnostic: 'sse-event-too-large',
    })
  })

  it('cuts the answer at a frame too large for it during a tool call: the reasoning and the calls that closed whole are sealed', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { reasoning: 'why' } }),
      callChunk(0, 'c0', '{"a":1}'),
      callChunk(1, 'c1', '{"a":'),
      huge(),
      chunk({ finish: 'tool_calls' }),
      DONE,
    )
    expect(sealedOf(facts)).toEqual([
      expect.objectContaining({ kind: 'thinking', text: 'why' }),
      expect.objectContaining({ kind: 'tool_call', callId: 'c0' }),
    ])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('counts plain reasoning after the text it follows, cuts it where the budget runs out, leaves it growing, and adds no empty piece', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { content: 'xy' } }),
      chunk({ delta: { reasoning: 'abcde' } }),
      chunk({ delta: { reasoning: 'fghij' } }),
      chunk({ delta: { reasoning: 'klmnopq' } }),
      chunk({ delta: { reasoning: 'r' } }),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(facts).toContainEqual({
      kind: 'block-open',
      index: '1',
      mode: 'append',
      content: 'thinking',
    })
    expect(facts.filter(fact => fact.kind === 'block-delta' && fact.delta === '')).toEqual([])
    expect(sealedOf(facts)).toEqual([expect.objectContaining({ kind: 'text', text: 'xy' })])
    const thought = facts.flatMap(fact =>
      fact.kind === 'block-delta' && fact.index === '1' ? [fact.delta] : [],
    )
    expect(thought.join('')).toBe('abcdefghijklmn')
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('takes arguments that fill the budget to the byte, and cuts at the next byte', async () => {
    const whole = await replayWithin(
      limitedTo(1),
      bind(),
      callChunk(0, 'c0', '{"a":12}'),
      chunk({ finish: 'tool_calls' }),
      DONE,
    )
    expect(endedOf(whole)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'tool-suggestions' },
    })
    const over = await replayWithin(
      limitedTo(1),
      bind(),
      callChunk(0, 'c0', '{"a":123}'),
      chunk({ finish: 'tool_calls' }),
      DONE,
    )
    expect(endedOf(over)).toEqual(BUFFER_TRUNCATED)
  })

  it('takes reasoning details that fill the budget to the byte, every string of them counted, and cuts at the next byte', async () => {
    const detail = (text: string) =>
      chunk({ delta: { reasoning_details: [{ type: 'reasoning.text', text }] } })
    const filled = 16 - Buffer.byteLength('reasoning.text')
    const whole = await replayWithin(
      limitedTo(2),
      bind({ seal: () => ({ ok: [] }) }),
      detail('x'.repeat(filled)),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(endedOf(whole)).toMatchObject({ termination: { kind: 'completed', reason: 'stop' } })
    const over = await replayWithin(
      limitedTo(2),
      bind({ seal: () => ({ ok: [] }) }),
      detail('x'.repeat(filled + 1)),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(endedOf(over)).toEqual(BUFFER_TRUNCATED)
  })

  it('reads a call without a name, or with no arguments yet, as cut when the upstream stopped at its output limit', async () => {
    const unnamed = await replay(
      bind(),
      callChunk(0, 'c0', '{"a":1}'),
      callChunk(1, 'c1', '{"a":', null),
      native('tool_calls', 'length'),
    )
    expect(sealedOf(unnamed)).toEqual([expect.objectContaining({ callId: 'c0' })])
    expect(endedOf(unnamed)).toMatchObject({
      termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
    })
    const empty = await replay(
      bind(),
      callChunk(0, 'c0', '{"a":1}'),
      callChunk(1, 'c1', ''),
      chunk({ finish: 'length' }),
    )
    expect(sealedOf(empty)).toEqual([expect.objectContaining({ callId: 'c0' })])
  })

  it('ends with the fault of the seal hook also when it cuts the answer', async () => {
    const fault: ModelFault = {
      cause: 'upstream-protocol',
      diagnostic: 'seal-test',
      upstreamStatus: null,
    }
    const facts = await replayWithin(
      limitedTo(4),
      bind({ seal: () => ({ failure: fault }) }),
      chunk({ delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }] } }),
      chunk({ delta: { content: 'x'.repeat(40) } }),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(faultOf(facts)).toEqual(fault)
  })

  it('seals the reasoning state when a frame too large for it cuts an answer in text', async () => {
    const facts = await replayWithin(
      limitedTo(4),
      bind({ seal: () => ({ ok: [{ payload: { kind: 'string', value: 'p' } }] }) }),
      chunk({ delta: { reasoning_details: [{ type: 'reasoning.encrypted', data: 'e' }] } }),
      chunk({ delta: { content: 'ab' } }),
      huge(),
      chunk({ finish: 'stop' }),
      DONE,
    )
    expect(sealedOf(facts).map(block => block.kind)).toEqual(['text', 'reasoning_state'])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('drops a call that has no id when the reply is cut, and does not fail on it', async () => {
    const facts = await replayWithin(
      limitedTo(2),
      bind(),
      chunk({ delta: { tool_calls: [{ index: 0, function: { name: 'f', arguments: '{}' } }] } }),
      huge(),
      chunk({ finish: 'tool_calls' }),
      DONE,
    )
    expect(sealedOf(facts)).toEqual([])
    expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
  })

  it('adds no empty piece of text or reasoning when the budget is already full', async () => {
    for (const delta of [{ content: 'z' }, { reasoning: 'z' }]) {
      const facts = await replayWithin(
        limitedTo(2),
        bind(),
        chunk({ delta: { content: 'x'.repeat(16) } }),
        chunk({ delta }),
        chunk({ finish: 'stop' }),
        DONE,
      )
      expect(facts.filter(fact => fact.kind === 'block-delta' && fact.delta === '')).toEqual([])
      expect(facts.filter(fact => fact.kind === 'block-open')).toHaveLength(1)
      expect(endedOf(facts)).toEqual(BUFFER_TRUNCATED)
    }
  })

  it('does not take a finish word it does not know as a limit, whatever the upstream says', async () => {
    const facts = await replay(bind(), callChunk(0, 'c0', '{"a":'), native('weird_stop', 'length'))
    expect(endedOf(facts)).toMatchObject({ termination: { kind: 'failed' } })
  })
})
