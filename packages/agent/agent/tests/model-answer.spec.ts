import { describe, expect, it } from 'vitest'
import { modelAnswer } from '../src/engine/model-call.ts'

const replied = (...texts: string[]) =>
  ({
    kind: 'reply',
    parts: [],
    reply: {
      blocks: [
        { kind: 'thinking', text: 'let me see' },
        ...texts.map(text => ({ kind: 'text', text })),
      ],
    },
  }) as unknown as Parameters<typeof modelAnswer>[0]
const output = {
  type: 'object',
  properties: { city: { type: 'string' } },
  required: ['city'],
  additionalProperties: false,
}

describe('what a loop hears of a reply of the model of the session', () => {
  it('is its words, without what it thought, and no value when the step asked for none', () => {
    const plain = { ok: true, text: 'one\ntwo', actions: [] }
    expect(modelAnswer(replied('one', 'two'))).toStrictEqual(plain)
    expect(modelAnswer(replied('one', 'two'), { model: 'm-2' })).toStrictEqual(plain)
  })

  it('is also the value under the schema the step wrote, or where the reply does not fit it (#2805)', () => {
    const asked = { output }
    expect(modelAnswer(replied('{"city": "Paris"}'), asked)).toStrictEqual({
      ok: true,
      text: '{"city": "Paris"}',
      value: { city: 'Paris' },
      actions: [],
    })
    expect(modelAnswer(replied('Paris'), asked)).toStrictEqual({
      ok: true,
      text: 'Paris',
      unfit: 'the reply is not JSON',
      actions: [],
    })
    expect(modelAnswer(replied('{}'), { output: 7 })).toMatchObject({
      unfit: expect.any(String) as unknown,
    })
  })
})
