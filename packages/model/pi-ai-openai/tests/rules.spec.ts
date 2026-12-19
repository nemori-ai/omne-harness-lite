import { describe, expect, it } from 'vitest'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { GatewayUsage, ReasoningDetail } from '@omne-harness/pi-ai-transport/chat-completions'
import { recordAdoption } from '@omne-harness/pi-ai-transport'
import { hooksOf, REASONING_RULES, TOOL_SCHEMA_RULES, USAGE_RULES } from '../src/rules.ts'
import { LAB_CHAT as LAB, LAB_OWNER } from './support/lab.ts'
import { tree } from './support/openai.ts'

function str(value: string): JsonValue {
  return { kind: 'string', value }
}

function detail(members: Readonly<Record<string, string>>): ReasoningDetail {
  const raw = Object.fromEntries(Object.entries(members).map(([key, value]) => [key, str(value)]))
  const type = members['type']
  return {
    type:
      type === 'reasoning.encrypted' || type === 'reasoning.text' || type === 'reasoning.summary'
        ? type
        : 'other',
    format: members['format'] ?? null,
    raw,
  }
}

function okOf<T>(outcome: Readonly<{ ok: T }> | Readonly<{ failure: unknown }>): T {
  if (!('ok' in outcome)) throw new Error(`failure: ${JSON.stringify(outcome.failure)}`)
  return outcome.ok
}

const ENCRYPTED = { type: 'reasoning.encrypted', format: 'openai-responses-v1', data: 'cipher' }

describe('openai-encrypted/1', () => {
  const codec = REASONING_RULES['openai-encrypted/1']()

  it('seals each encrypted OpenAI item with ciphertext as one payload, in arrival order', () => {
    const sealed = codec.seal(
      [
        detail({ type: 'reasoning.summary', format: 'openai-responses-v1', summary: 'visible' }),
        detail({ ...ENCRYPTED, data: 'first', id: 'rs_1' }),
        detail({ ...ENCRYPTED, data: 'second' }),
      ],
      [],
    )
    expect(okOf(sealed).map(({ payload }) => writeJsonText(payload))).toEqual([
      '{"data":"first","format":"openai-responses-v1","id":"rs_1","type":"reasoning.encrypted"}',
      '{"data":"second","format":"openai-responses-v1","type":"reasoning.encrypted"}',
    ])
  })

  it('never seals redacted, empty, foreign-format or visible items', () => {
    expect(
      codec.seal(
        [
          detail({ ...ENCRYPTED, data: '[REDACTED]' }),
          detail({ ...ENCRYPTED, data: '' }),
          detail({ ...ENCRYPTED, format: 'anthropic-claude-v1' }),
          detail({ type: 'reasoning.encrypted', data: 'no format' }),
          detail({ type: 'reasoning.text', format: 'openai-responses-v1', text: 'visible' }),
        ],
        [],
      ),
    ).toEqual({ ok: [] })
  })

  it('replays carried parts as the sealed items, and refuses a payload that is not one', () => {
    const [part] = okOf(codec.seal([detail(ENCRYPTED)], []))
    if (part === undefined) throw new Error('sealed nothing')
    const replayed = codec.replay(
      [{ payload: part.payload, format: 'openai-responses-v1', paired: [] }],
      ['ignored'],
      'continuable',
    )
    expect(replayed).toEqual({
      ok: {
        kind: 'details',
        details: [
          {
            type: str('reasoning.encrypted'),
            format: str('openai-responses-v1'),
            data: str('cipher'),
          },
        ],
      },
    })
    for (const payload of [
      str('not a residue'),
      tree('[]'),
      tree('{"type":"reasoning.summary","summary":"x"}'),
      tree(JSON.stringify({ ...ENCRYPTED, data: '[REDACTED]' })),
    ])
      expect(
        codec.replay([{ payload, format: 'openai-responses-v1', paired: [] }], [], 'continuable'),
      ).toEqual({
        failure: { kind: 'invalid', field: 'reasoning_state', reason: 'payload-not-replayable' },
      })
  })

  it('writes thinking of a message without parts as plain reasoning, else nothing, whatever its source', () => {
    for (const source of ['continuable', 'foreign'] as const) {
      expect(codec.replay([], ['a', 'b'], source)).toEqual({ ok: { kind: 'plain', text: 'ab' } })
      expect(codec.replay([], [], source)).toEqual({ ok: { kind: 'none' } })
    }
  })

  it('none/1 gives no codec', () => {
    expect(REASONING_RULES['none/1']()).toBeNull()
  })
})

function usage(input: Partial<GatewayUsage> & Readonly<{ cacheWrite?: string }>): GatewayUsage {
  const details: JsonValue =
    input.cacheWrite === undefined
      ? { kind: 'object', entries: [] }
      : {
          kind: 'object',
          entries: [
            { key: 'cache_write_tokens', value: { kind: 'number', lexeme: input.cacheWrite } },
          ],
        }
  return {
    promptTokens: input.promptTokens ?? null,
    completionTokens: input.completionTokens ?? null,
    cachedTokens: input.cachedTokens ?? null,
    reasoningTokens: input.reasoningTokens ?? null,
    raw: { prompt_tokens_details: details },
  }
}

const item = (name: string, lexeme: string | null) =>
  lexeme === null
    ? { name, state: 'unknown', unit: 'token' }
    : { name, state: 'known', lexeme, unit: 'token' }

describe('usage', () => {
  const unknownScope = USAGE_RULES['unknown-scope/1']()
  const sealed = usage({
    promptTokens: '123',
    completionTokens: '7',
    cachedTokens: '20',
    cacheWrite: '3',
    reasoningTokens: '5',
  })

  const inconsistentInput = { kind: 'usage-inconsistent', field: 'input' }

  it('missing counts stay unknown without a diagnostic', () => {
    expect(unknownScope(usage({ promptTokens: '10', completionTokens: '3' }))).toEqual({
      ok: {
        items: [
          item('input', null),
          item('output', '3'),
          item('cache-read', null),
          item('cache-write', null),
          item('reasoning', null),
        ],
        diagnostics: [],
      },
    })
  })

  it('keeps counts beyond the safe integers exact, and judges them exactly', () => {
    const big = '9007199254740993'
    const below = '9007199254740992'
    const counts = okOf(
      unknownScope(usage({ promptTokens: below, completionTokens: big, cachedTokens: big })),
    )
    expect(counts.items[1]).toEqual(item('output', big))
    const over = usage({ promptTokens: below, cachedTokens: big, cacheWrite: '0' })
    const under = usage({ promptTokens: big, cachedTokens: below, cacheWrite: '0' })
    expect(okOf(unknownScope(over)).diagnostics).toEqual([inconsistentInput])
    expect(okOf(unknownScope(under)).diagnostics).toEqual([])
  })

  it('unknown-scope/1 keeps every count but the input, whose scope is unknown', () => {
    expect(unknownScope(sealed)).toEqual({
      ok: {
        items: [
          item('input', null),
          item('output', '7'),
          item('cache-read', '20'),
          item('cache-write', '3'),
          item('reasoning', '5'),
        ],
        diagnostics: [],
      },
    })
  })

  it('unknown-scope/1 keeps the diagnostic of counts that contradict each other', () => {
    const negative = usage({ promptTokens: '1', cachedTokens: '2', cacheWrite: '0' })
    expect(okOf(unknownScope(negative)).diagnostics).toEqual([inconsistentInput])
    const written = usage({ promptTokens: '5', cachedTokens: '3', cacheWrite: '3' })
    expect(okOf(unknownScope(written)).diagnostics).toEqual([inconsistentInput])
    const exact = usage({ promptTokens: '5', cachedTokens: '2', cacheWrite: '3' })
    expect(okOf(unknownScope(exact)).diagnostics).toEqual([])
  })

  it('unknown-scope/1 judges nothing while the prompt or the cache read is unknown, though the cache write is known', () => {
    for (const partial of [
      usage({ promptTokens: '10', cacheWrite: '3' }),
      usage({ cachedTokens: '2', cacheWrite: '3' }),
    ])
      expect(okOf(unknownScope(partial)).diagnostics).toEqual([])
  })
})

describe('object-root/1', () => {
  const toolSchema = TOOL_SCHEMA_RULES['object-root/1'](LAB_OWNER, LAB)

  it('passes an object schema unchanged and refuses any other root', () => {
    const schema: JsonValue = { kind: 'object', entries: [{ key: 'type', value: str('object') }] }
    expect(toolSchema(schema)).toEqual({ ok: schema })
    expect(toolSchema(str('object'))).toEqual({
      failure: {
        kind: 'unsupported',
        field: 'argumentsSchema',
        adapter: recordAdoption(LAB_OWNER, LAB),
      },
    })
  })
})

describe('check and hooksOf', () => {
  it('none/1 accepts every request', () => {
    expect(hooksOf(LAB_OWNER, LAB).check({ applied: [], messages: [], treatments: [] })).toEqual({
      ok: undefined,
    })
  })

  it('gives a record the usage and reasoning rules it names', () => {
    const hooks = hooksOf(LAB_OWNER, LAB)
    const sealed = usage({ promptTokens: '5', cachedTokens: '0', cacheWrite: '0' })
    expect(okOf(hooks.usage(sealed)).items[0]).toEqual(item('input', null))
    expect(hooks.reasoning).not.toBeNull()
    const plain = { ...LAB, rules: { ...LAB.rules, reasoning: 'none/1' } } as const
    expect(hooksOf(LAB_OWNER, plain).reasoning).toBeNull()
  })
})
