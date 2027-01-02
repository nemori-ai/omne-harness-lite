import { OPENAI_RECORDS, type OpenAiRecord } from '@omne-harness/pi-ai-openai'
import type { JsonValue } from '@omne-harness/json-text'
import type { RequestParts } from './openai.ts'
import { chatRecordNamed, message, stateBlock, textBlock, tree } from './openai.ts'
import { LAB_CHAT } from './lab.ts'

export type Slot = 'record' | 'case'

export type FixtureCase = Readonly<{
  id: string
  slot: Slot
  record: string
  source: string
  request: RequestParts
  body: unknown
  stream: string
  facts: readonly unknown[]
}>

function sse(frame: object): string {
  return `data: ${JSON.stringify(frame)}\n\n`
}

function raw(data: string): string {
  return `data: ${data}\n\n`
}

const DONE = raw('[DONE]')

/** The upstream model a record is routed to: what its bodies name and its streams report. */
function routeOf(record: string): string {
  return chatRecordNamed(record).route.model
}

function serving(record: string): Readonly<{ model: string; provider: string }> {
  return { model: routeOf(record), provider: 'OpenAI' }
}

function choice(delta: object, finish?: string): object {
  return { choices: [finish === undefined ? { delta } : { delta, finish_reason: finish }] }
}

function finish(reason = 'stop'): string {
  return sse(choice({}, reason)) + DONE
}

const USAGE_TEXT =
  '{"prompt_tokens":123,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":20,"cache_write_tokens":3},"cost":0.000123456789123456789}'

const SHOWN = { toHuman: true, toModel: true }
const HIDDEN = { toHuman: false, toModel: true }

function open(index: number, content: 'text' | 'thinking' | 'tool-arguments'): object {
  const named = content === 'tool-arguments' ? { content, tool: 'lookup' } : { content }
  return { kind: 'block-open', index: String(index), mode: 'append', ...named }
}

function delta(index: number, text: string): object {
  return { kind: 'block-delta', index: String(index), delta: text }
}

function seal(index: number, kind: 'text' | 'thinking', text: string): object {
  return {
    kind: 'block-seal',
    index: String(index),
    block: { kind, id: `b${index}`, visibility: SHOWN, text },
  }
}

function sealCall(index: number, callId: string, name: string, args: object): object {
  return {
    kind: 'block-seal',
    index: String(index),
    block: { kind: 'tool_call', id: `b${index}`, visibility: SHOWN, callId, name, arguments: args },
  }
}

function sealState(index: number, payload: JsonValue, pairs: readonly string[] = []): object {
  return {
    kind: 'block-seal',
    index: String(index),
    block: { kind: 'reasoning_state', id: `b${index}`, visibility: HIDDEN, payload, pairs },
  }
}

type Counts = Readonly<{
  input: string | null
  output: string | null
  cacheRead: string | null
  cacheWrite: string | null
  reasoning: string | null
}>

const NO_COUNTS: Counts = {
  input: null,
  output: null,
  cacheRead: null,
  cacheWrite: null,
  reasoning: null,
}

const USAGE_COUNTS: Counts = {
  input: '100',
  output: '7',
  cacheRead: '20',
  cacheWrite: '3',
  reasoning: null,
}
const USAGE_COST = '0.000123456789123456789'

function counted(name: string, lexeme: string | null): object {
  return lexeme === null
    ? { name, state: 'unknown', unit: 'token' }
    : { name, state: 'known', lexeme, unit: 'token' }
}

function account(record: string, counts: Counts, cost: string | null = null): object {
  const input = chatRecordNamed(record).rules.usage === 'unknown-scope/1' ? null : counts.input
  return {
    kind: 'account',
    event: 'usage',
    value: {
      usage: [
        counted('input', input),
        counted('output', counts.output),
        counted('cache-read', counts.cacheRead),
        counted('cache-write', counts.cacheWrite),
        counted('reasoning', counts.reasoning),
      ],
      cost:
        cost === null
          ? [{ state: 'unknown', unit: 'openrouter-credit', source: 'billable' }]
          : [{ state: 'known', lexeme: cost, unit: 'openrouter-credit', source: 'billable' }],
      trimmed: { state: 'unknown', unit: 'token' },
      place: 'openrouter/OpenAI',
      duration: { state: 'unknown' },
      revision: '1',
    },
  }
}

function completed(reason: 'stop' | 'tool-suggestions' | 'limit'): object {
  const termination =
    reason === 'limit'
      ? { kind: 'completed', reason, truncation: 'output-budget' }
      : { kind: 'completed', reason }
  return { kind: 'ended', termination }
}

function failed(cause: string, diagnostic: string, upstreamStatus: string | null = null): object {
  return {
    kind: 'ended',
    termination: { kind: 'failed', fault: { cause, diagnostic, upstreamStatus } },
  }
}

const PROVIDER = { allow_fallbacks: false, order: ['openai'], require_parameters: true }

const BASIC: RequestParts = {
  system: [textBlock('s1', 'instruction')],
  messages: [
    message('r1', 'system_reminder', [textBlock('b1', 'keep going')]),
    message('u1', 'user', [textBlock('b2', 'hello')]),
  ],
  parameters: [{ kind: 'max-output-tokens', value: '128' }],
}

function basicBody(record: string): unknown {
  return {
    max_tokens: 128,
    messages: [
      { content: 'instruction', role: 'system' },
      { content: 'keep going', role: 'developer' },
      { content: 'hello', role: 'user' },
    ],
    model: routeOf(record),
    provider: PROVIDER,
    store: false,
    stream: true,
  }
}

// The cases of the decoder run on the lab chat record. Each product record on chat-completions
// has one record fixture of its own wire; the records on the Responses interface keep the streams
// captured from the gateway instead (tests/live/capture-records.ts).
const LAB = LAB_CHAT.name

function basicCase(
  input: Omit<FixtureCase, 'request' | 'body' | 'slot' | 'record'> &
    Partial<Pick<FixtureCase, 'slot' | 'record'>>,
): FixtureCase {
  const record = input.record ?? LAB
  return { slot: 'case', ...input, record, request: BASIC, body: basicBody(record) }
}

const ENCRYPTED_DETAIL = {
  type: 'reasoning.encrypted',
  data: 'ENCRYPTED_NEVER_TOKENIZE',
  format: 'openai-responses-v1',
  id: 'rs-local',
  index: 0,
}
const ENCRYPTED_PAYLOAD = tree(
  '{"data":"ENCRYPTED_NEVER_TOKENIZE","format":"openai-responses-v1","id":"rs-local","index":0,"type":"reasoning.encrypted"}',
)

function encryptedReplay(record: string): FixtureCase {
  return {
    id: `encrypted-replay-${record.slice(record.indexOf('/') + 1)}`,
    slot: 'case',
    record,
    source:
      'openai-encrypted-replay.spec.ts:49-171 "public TLS runs three rounds, estimates O once, preserves ciphertext and rejects unverifiable mappings" (stream :55-72; round-two request :88-104, :145-158)',
    request: {
      messages: [
        message('u1', 'user', [textBlock('b1', 'STABLE_PREFIX_MARKER')]),
        message(
          'a1',
          'assistant',
          [textBlock('b0', 'visible answer'), stateBlock('b1', ENCRYPTED_PAYLOAD)],
          {
            replay: {
              scope: `openrouter/${routeOf(record)}`,
              format: 'openai-responses-v1',
              at: [1],
            },
          },
        ),
        message('u2', 'user', [textBlock('b2', 'next 1')]),
      ],
      parameters: [
        { kind: 'max-output-tokens', value: '1024' },
        { kind: 'reasoning-effort', value: 'low' },
      ],
    },
    body: {
      max_tokens: 1024,
      messages: [
        { content: 'STABLE_PREFIX_MARKER', role: 'user' },
        { content: 'visible answer', reasoning_details: [ENCRYPTED_DETAIL], role: 'assistant' },
        { content: 'next 1', role: 'user' },
      ],
      model: routeOf(record),
      provider: PROVIDER,
      reasoning: { effort: 'low' },
      store: false,
      stream: true,
    },
    stream:
      sse({
        ...serving(record),
        ...choice({ reasoning_details: [ENCRYPTED_DETAIL], content: 'visible answer' }),
      }) +
      raw(
        '{"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":400,"completion_tokens":18,"completion_tokens_details":{"reasoning_tokens":11},"prompt_tokens_details":{"cached_tokens":0,"cache_write_tokens":0},"cost":0.000123}}',
      ) +
      finish(),
    facts: [
      open(0, 'text'),
      delta(0, 'visible answer'),
      seal(0, 'text', 'visible answer'),
      sealState(1, ENCRYPTED_PAYLOAD),
      account(
        record,
        { input: '400', output: '18', cacheRead: '0', cacheWrite: '0', reasoning: '11' },
        '0.000123',
      ),
      completed('stop'),
    ],
  }
}

const REFUSAL = 'refusal-stream.spec.ts'

function refusal(record: string, text: string): string {
  return sse({ ...serving(record), ...choice({ refusal: text }) })
}

function toolOrderStream(record: string, withId: boolean): string {
  const call = {
    index: 0,
    ...(withId ? { id: 'call_lookup' } : {}),
    type: 'function',
    function: { name: 'lookup', arguments: '{"x":1}' },
  }
  return (
    sse({ ...serving(record), ...choice({ reasoning: 'think' }) }) +
    sse(choice({ refusal: 'refuse', tool_calls: [call] })) +
    sse(choice({ content: 'after' })) +
    finish('tool_calls')
  )
}

const TOOL_ORDER_FACTS = [
  open(0, 'thinking'),
  delta(0, 'think'),
  open(1, 'text'),
  delta(1, 'refuse'),
  open(2, 'tool-arguments'),
  delta(2, '{"x":1}'),
  delta(1, 'after'),
]

function trailingUsage(
  record: string,
  reason: string,
  ending: Readonly<{ kind: 'completed' | 'failed'; fact: object }>,
  id: string,
): FixtureCase {
  return basicCase({
    id,
    record,
    source: `${REFUSAL}:232-252 "RF-V4 ${reason} uses actual finish and reads normal trailing usage before DONE"`,
    stream:
      refusal(record, 'actual refusal') +
      sse(choice({}, reason)) +
      raw(
        `{"choices":[{"delta":{"refusal":""},"finish_reason":"${reason}"}],"usage":${USAGE_TEXT}}`,
      ) +
      DONE,
    facts: [
      open(0, 'text'),
      delta(0, 'actual refusal'),
      ...(ending.kind === 'completed' ? [seal(0, 'text', 'actual refusal')] : []),
      account(record, USAGE_COUNTS, USAGE_COST),
      ending.fact,
    ],
  })
}

function brokenTail(
  input: Readonly<{ id: string; label: string; tail: string; facts: readonly object[] }>,
): FixtureCase {
  const record = LAB
  return basicCase({
    id: input.id,
    source: `${REFUSAL}:253-286 "RF-V5 ${input.label} keeps delivered text without a successful reply or invented later usage"`,
    stream: refusal(record, 'delivered refusal') + input.tail,
    facts: [open(0, 'text'), delta(0, 'delivered refusal'), ...input.facts],
  })
}

const INVALID_REFUSALS: readonly Readonly<{ id: string; value: unknown }>[] = [
  { id: 'false', value: false },
  { id: 'true', value: true },
  { id: 'zero', value: 0 },
  { id: 'forty-two', value: 42 },
  { id: 'empty-array', value: [] },
  { id: 'array', value: ['private-invalid'] },
  { id: 'object', value: { text: 'private-invalid' } },
]

// The migrated records, whose stream is made here; a record that names its sources has its own captured one.
const CHAT_RECORDS = OPENAI_RECORDS.filter(
  (record: OpenAiRecord) => record.provenance === undefined,
)

/** The record fixture of a product record: the basic request and a reply on its route, nothing more. */
function ownWire(record: string): FixtureCase {
  return basicCase({
    id: `wire-${record}`,
    slot: 'record',
    record,
    source:
      'the wire of the record: the basic request, and a reply with trailing usage on its route',
    stream:
      sse({ ...serving(record), ...choice({ content: 'hello' }) }) +
      raw(`{"choices":[{"delta":{},"finish_reason":"stop"}],"usage":${USAGE_TEXT}}`) +
      DONE,
    facts: [
      open(0, 'text'),
      delta(0, 'hello'),
      seal(0, 'text', 'hello'),
      account(record, USAGE_COUNTS, USAGE_COST),
      completed('stop'),
    ],
  })
}

export const LEGACY_CASES: readonly FixtureCase[] = [
  encryptedReplay(LAB),
  basicCase({
    id: 'rf-v1-v2-same-frame-order',
    source: `${REFUSAL}:161-193 "RF-V1/V2 actual whitespace/unicode, frame order and deterministic same-frame order share one text block"`,
    stream:
      refusal(LAB, '拒答🙂') +
      sse(choice({ refusal: ' R ', content: 'C' })) +
      sse(choice({ content: 'later', refusal: '\n', reasoning: 'thinking' })) +
      finish(),
    facts: [
      open(0, 'text'),
      delta(0, '拒答🙂'),
      delta(0, 'C'),
      delta(0, ' R '),
      delta(0, 'later'),
      delta(0, '\n'),
      open(1, 'thinking'),
      delta(1, 'thinking'),
      seal(0, 'text', '拒答🙂C R later\n'),
      seal(1, 'thinking', 'thinking'),
      account(LAB, NO_COUNTS),
      completed('stop'),
    ],
  }),
  basicCase({
    id: 'rf-v2-tool-order',
    source: `${REFUSAL}:194-231 "RF-V2 shared text channel keeps existing thinking and tool opening order" (call id added)`,
    stream: toolOrderStream(LAB, true),
    facts: [
      ...TOOL_ORDER_FACTS,
      seal(0, 'thinking', 'think'),
      seal(1, 'text', 'refuseafter'),
      sealCall(2, 'call_lookup', 'lookup', {
        kind: 'object',
        entries: [{ key: 'x', value: { kind: 'number', lexeme: '1' } }],
      }),
      account(LAB, NO_COUNTS),
      completed('tool-suggestions'),
    ],
  }),
  basicCase({
    id: 'rf-v2-tool-without-id',
    source: `${REFUSAL}:194-231 "RF-V2 shared text channel keeps existing thinking and tool opening order" (sealed input, no call id)`,
    stream: toolOrderStream(LAB, false),
    facts: [...TOOL_ORDER_FACTS, failed('upstream-protocol', 'tool-call-without-id')],
  }),
  trailingUsage(LAB, 'stop', { kind: 'completed', fact: completed('stop') }, 'rf-v4-stop'),
  trailingUsage(
    LAB,
    'tool_calls',
    { kind: 'failed', fact: failed('upstream-protocol', 'finish-without-tool-call') },
    'rf-v4-tool-calls',
  ),
  trailingUsage(LAB, 'length', { kind: 'completed', fact: completed('limit') }, 'rf-v4-length'),
  basicCase({
    id: 'rf-v5-content-filter',
    source: `${REFUSAL}:253-286 "RF-V5 content_filter keeps delivered text without a successful reply or invented later usage"`,
    stream: refusal(LAB, 'delivered refusal') + sse(choice({}, 'content_filter')),
    facts: [
      open(0, 'text'),
      delta(0, 'delivered refusal'),
      account(LAB, NO_COUNTS),
      failed('input-rejected', 'finish-reason-content_filter'),
    ],
  }),
  basicCase({
    id: 'rf-v1-whitespace',
    source: `${REFUSAL}:62-67 "RF-V1 pure whitespace is actual content"`,
    stream: refusal(LAB, ' \t\n') + finish(),
    facts: [
      open(0, 'text'),
      delta(0, ' \t\n'),
      seal(0, 'text', ' \t\n'),
      account(LAB, NO_COUNTS),
      completed('stop'),
    ],
  }),
  basicCase({
    id: 'rf-v5-late-in-band-error',
    source: `${REFUSAL}:68-84 "RF-V5 late in-band error preserves refusal and earlier facts without reading future usage"`,
    stream:
      raw(
        `{"model":"${routeOf(LAB)}","provider":"OpenAI","choices":[{"delta":{"refusal":"already delivered"}}],"usage":${USAGE_TEXT}}`,
      ) +
      sse({ error: { code: 503, message: 'unavailable' } }) +
      sse({ choices: [], usage: { prompt_tokens: 999 } }) +
      finish(),
    facts: [
      open(0, 'text'),
      delta(0, 'already delivered'),
      seal(0, 'text', 'already delivered'),
      failed('upstream-unavailable', 'in-band-error: unavailable', '503'),
    ],
  }),
  basicCase({
    id: 'rf-v6-accounting-around-refusal',
    source: `${REFUSAL}:303-320 "RF-V6 accounting before/same/after refusal is one account and conflicts remain unavailable"`,
    stream:
      raw(`{"model":"${routeOf(LAB)}","provider":"OpenAI","choices":[],"usage":${USAGE_TEXT}}`) +
      raw(`{"choices":[{"delta":{"refusal":"text"}}],"usage":${USAGE_TEXT}}`) +
      raw(
        `{"choices":[{"delta":{},"finish_reason":"stop"}],"usage":${USAGE_TEXT.replace('"prompt_tokens":123', '"prompt_tokens":124')}}`,
      ) +
      DONE,
    facts: [
      open(0, 'text'),
      delta(0, 'text'),
      seal(0, 'text', 'text'),
      account(LAB, USAGE_COUNTS, USAGE_COST),
      completed('stop'),
    ],
  }),
  ...(
    [
      ['missing', {}],
      ['null', { refusal: null }],
      ['empty', { refusal: '' }],
    ] as const
  ).map(([label, value]) =>
    basicCase({
      id: `rf-v1-${label}-refusal`,
      source: `${REFUSAL}:124-135 "RF-V1 ${label} neither opens a block nor passes the first-content gate"`,
      stream: sse({ ...serving(LAB), ...choice(value) }) + finish(),
      facts: [account(LAB, NO_COUNTS), failed('upstream-protocol', 'finish-without-content')],
    }),
  ),
  ...INVALID_REFUSALS.map(({ id, value }) =>
    basicCase({
      id: `rf-v1-invalid-refusal-${id}`,
      source: `${REFUSAL}:136-160 "RF-V1 invalid ${JSON.stringify(value)} rejects before same-frame content and preserves facts"`,
      stream:
        raw(
          `{"model":"${routeOf(LAB)}","provider":"OpenAI","choices":[{"delta":{"content":"must-not-leak","refusal":${JSON.stringify(value)}}}],"usage":${USAGE_TEXT}}`,
        ) +
        sse({ choices: [], usage: { prompt_tokens: 999 } }) +
        finish(),
      facts: [failed('upstream-protocol', 'delta-shape')],
    }),
  ),
  brokenTail({
    id: 'rf-v5-error-finish',
    label: 'error finish',
    tail: sse(choice({}, 'error')),
    facts: [account(LAB, NO_COUNTS), failed('input-rejected', 'finish-reason-error')],
  }),
  brokenTail({
    id: 'rf-v5-eof',
    label: 'EOF',
    tail: '',
    facts: [seal(0, 'text', 'delivered refusal'), failed('stream-lost', 'ended-without-finish')],
  }),
  brokenTail({
    id: 'rf-v5-bad-json',
    label: 'bad JSON',
    tail: 'data: {bad}\n\n',
    facts: [failed('upstream-protocol', 'frame-invalid-json')],
  }),
  brokenTail({
    id: 'rf-v5-duplicate-key',
    label: 'duplicate key',
    tail: 'data: {"choices":[],"choices":[]}\n\n',
    facts: [failed('upstream-protocol', 'frame-invalid-json')],
  }),
  brokenTail({
    id: 'rf-v5-changed-finish',
    label: 'changed finish',
    tail: sse(choice({}, 'stop')) + sse(choice({}, 'length')),
    facts: [
      seal(0, 'text', 'delivered refusal'),
      account(LAB, NO_COUNTS),
      failed('upstream-protocol', 'finish-changed'),
    ],
  }),
  brokenTail({
    id: 'rf-v5-late-refusal',
    label: 'late refusal',
    tail: sse(choice({}, 'stop')) + sse(choice({ refusal: 'late' })),
    facts: [
      seal(0, 'text', 'delivered refusal'),
      account(LAB, NO_COUNTS),
      failed('upstream-protocol', 'content-after-finish'),
    ],
  }),
  brokenTail({
    id: 'rf-v5-done-without-finish',
    label: 'DONE without finish',
    tail: DONE,
    facts: [seal(0, 'text', 'delivered refusal'), failed('stream-lost', 'ended-without-finish')],
  }),
  basicCase({
    id: 'rf-v5-v8-same-frame-error',
    source: `${REFUSAL}:287-302 "RF-V5/V8 same-frame error wins over refusal/content, preserves independent 503 and same-frame exact usage"`,
    stream:
      raw(
        `{"error":{"code":503,"message":"503"},"usage":${USAGE_TEXT},"choices":[{"delta":{"content":"must-not-leak","refusal":"must-not-leak"}}]}`,
      ) + sse({ choices: [], usage: { prompt_tokens: 999 } }),
    facts: [failed('upstream-unavailable', 'in-band-error: 503', '503')],
  }),
  basicCase({
    id: 'rf-v8-reply-text-503',
    source: `${REFUSAL}:321-325 "RF-V8 legal reply text is unchanged by credential policy and diagnostics do not copy it"`,
    stream: refusal(LAB, '503') + finish(),
    facts: [
      open(0, 'text'),
      delta(0, '503'),
      seal(0, 'text', '503'),
      account(LAB, NO_COUNTS),
      completed('stop'),
    ],
  }),
  ...CHAT_RECORDS.map(record => ownWire(record.name)),
]
