import { describe, expect, it } from 'vitest'
import { textOf, toolAnswer } from '../src/engine/reading.ts'

type Delivery = Parameters<typeof toolAnswer>[0]
const text = (value: string, toModel = true) => ({
  kind: 'text',
  text: value,
  visibility: { toHuman: true, toModel },
})
const string = (value: string) => ({ kind: 'string', value })
const number = (lexeme: string) => ({ kind: 'number', lexeme })
const delivered = (data: unknown, terminal: unknown = { kind: 'completed' }) =>
  ({ terminal, value: { content: [text('first'), text('second')], data } }) as unknown as Delivery

describe('what a node of a loop hears of a tool result', () => {
  it('is the text of the result and, when the result has a value, that value as plain data', () => {
    const tree = {
      kind: 'object',
      entries: [
        { key: 'said', value: string('the answer is 42') },
        { key: 'n', value: number('42') },
        { key: 'half', value: number('0.5') },
        { key: 'ok', value: { kind: 'boolean', value: true } },
        { key: 'none', value: { kind: 'null' } },
        { key: 'list', value: { kind: 'array', items: [number('1'), string('two')] } },
        { key: '__proto__', value: string('a key like any other') },
      ],
    }
    const heard = toolAnswer(delivered({ kind: 'json', value: tree })) as Record<string, unknown>
    expect(heard).toEqual({
      ok: true,
      text: 'first\nsecond',
      data: {
        said: 'the answer is 42',
        n: 42,
        half: 0.5,
        ok: true,
        none: null,
        list: [1, 'two'],
        ['__proto__']: 'a key like any other',
      },
    })
    expect(Object.keys(heard['data'] as object)).toContain('__proto__')
    expect(({} as Record<string, unknown>)['said']).toBeUndefined()
  })

  it('has nothing of what the result holds for a person alone', () => {
    const { value, terminal } = delivered({ kind: 'none' })
    const beside = { ...value, content: [...value.content, text('{"calls":[]}', false)] }
    expect(toolAnswer({ terminal, value: beside } as unknown as Delivery)).toMatchObject({
      text: 'first\nsecond',
    })
    const words = (...blocks: unknown[]) =>
      textOf({ blocks } as unknown as Parameters<typeof textOf>[0])
    expect(words(text('it ended'), text('{"calls":[]}', false))).toBe('it ended')
    expect(words(text('said aloud', false))).toBe('said aloud')
  })

  it('has no value when the result has none, and a value that is not an object is itself', () => {
    expect(toolAnswer(delivered({ kind: 'none' }))).toMatchObject({ ok: true, data: null })
    expect(toolAnswer(delivered({ kind: 'json', value: string('plain') }))).toMatchObject({
      data: 'plain',
    })
    expect(toolAnswer(delivered({ kind: 'json', value: { kind: 'null' } }))).toMatchObject({
      data: null,
    })
  })

  it('says a call was withdrawn when the control that ended it withdrew it, and only then', () => {
    const by = (withdrawn: boolean) => ({
      kind: 'interrupted',
      cause: { kind: 'control', operation: 'op-1', withdrawn },
    })
    expect(toolAnswer(delivered({ kind: 'none' }, by(true)))).toEqual({
      ok: false,
      text: 'first\nsecond',
      data: null,
      withdrawn: true,
    })
    expect(toolAnswer(delivered({ kind: 'none' }, by(false)))).toEqual({
      ok: false,
      text: 'first\nsecond',
      data: null,
    })
    const stopped = { kind: 'interrupted', cause: { kind: 'cancelled' } }
    expect(toolAnswer(delivered({ kind: 'none' }, stopped))).not.toHaveProperty('withdrawn')
  })

  it('is not ok for a call that failed, and says why after the text', () => {
    const failed = { kind: 'failed', cause: 'executor', diagnostic: 'threw' }
    expect(toolAnswer(delivered({ kind: 'none' }, failed))).toEqual({
      ok: false,
      text: 'first\nsecond\nthrew',
      data: null,
    })
  })
})
