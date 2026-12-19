import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import type { ReasoningDetail } from '@omne-harness/pi-ai-transport/chat-completions'
import { jsonTree } from '@omne-harness/pi-ai-transport/testing'
import { GOOGLE_RECORDS } from '../src/records.ts'
import { googleHooks } from '../src/rules.ts'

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

const SIGNED = { type: 'reasoning.encrypted', format: 'google-gemini-v1', data: 'signature' }
const REFUSED = {
  failure: { kind: 'invalid', field: 'reasoning_state', reason: 'payload-not-replayable' },
}

describe('gemini-signature/1', () => {
  const [record] = GOOGLE_RECORDS
  if (record === undefined) throw new Error('no Google record')
  const codec = googleHooks(record).reasoning
  if (codec === null || codec === undefined) throw new Error('no reasoning codec')

  it('seals each signature as one payload and never a redacted, empty, foreign or visible item', () => {
    expect(
      codec.seal(
        [
          detail({ type: 'reasoning.text', format: 'google-gemini-v1', text: 'visible' }),
          detail({ ...SIGNED, data: '[REDACTED]' }),
          detail({ ...SIGNED, data: '' }),
          detail({ ...SIGNED, format: 'unknown' }),
          detail(SIGNED),
        ],
        [],
      ),
    ).toEqual({
      ok: [
        {
          payload: jsonTree(
            '{"data":"signature","format":"google-gemini-v1","type":"reasoning.encrypted"}',
          ),
        },
      ],
    })
  })

  it('replays carried parts as the sealed items, and refuses a payload that is not one', () => {
    const [part] = okOf(codec.seal([detail(SIGNED)], []))
    if (part === undefined) throw new Error('sealed nothing')
    expect(
      codec.replay(
        [{ payload: part.payload, format: 'google-gemini-v1', paired: [] }],
        ['ignored'],
        'continuable',
      ),
    ).toEqual({
      ok: {
        kind: 'details',
        details: [
          {
            type: str('reasoning.encrypted'),
            format: str('google-gemini-v1'),
            data: str('signature'),
          },
        ],
      },
    })
    for (const payload of [
      str('not a residue'),
      jsonTree('[]'),
      jsonTree(JSON.stringify({ ...SIGNED, format: 'unknown' })),
      jsonTree(JSON.stringify({ ...SIGNED, data: '[REDACTED]' })),
    ])
      expect(
        codec.replay([{ payload, format: 'google-gemini-v1', paired: [] }], [], 'continuable'),
      ).toEqual(REFUSED)
  })

  it('writes thinking of a message without parts as plain reasoning, else nothing', () => {
    for (const source of ['continuable', 'foreign'] as const) {
      expect(codec.replay([], ['a', 'b'], source)).toEqual({ ok: { kind: 'plain', text: 'ab' } })
      expect(codec.replay([], [], source)).toEqual({ ok: { kind: 'none' } })
    }
  })
})
