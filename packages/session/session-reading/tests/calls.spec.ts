import { describe, expect, it } from 'vitest'
import { madeCalls, plainOf } from '../src/index.ts'

const text = (value: string) => ({ kind: 'string', value })
/** A number as the session log writes it (`toJsonValue` of session-contract): its JSON lexeme. */
const number = (value: number) => ({ kind: 'number', lexeme: String(value) })
const object = (entries: Readonly<Record<string, unknown>>) => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})
/** An assistant entry that asks for tool calls, with the arguments in the tagged form the history keeps. */
const asking = (...calls: readonly (readonly [string, string, unknown])[]) => ({
  kind: 'message.assistant',
  payload: {
    message: {
      role: 'assistant',
      blocks: [
        { kind: 'text', text: 'on it' },
        ...calls.map(([callId, name, args]) => ({
          kind: 'tool_call',
          callId,
          name,
          arguments: args,
        })),
      ],
    },
  },
})
const answering = (callId: string, ...texts: readonly string[]) => ({
  kind: 'message.tool',
  payload: {
    message: {
      role: 'tool',
      blocks: [
        { kind: 'tool_result', callId },
        ...texts.map(value => ({ kind: 'text', text: value })),
      ],
    },
  },
})
/** An answer that also holds a text for the person alone. */
const answeringBeside = (callId: string, said: string, forPerson: string) => {
  const entry = answering(callId, said)
  const { message } = entry.payload
  const beside = {
    kind: 'text',
    text: forPerson,
    visibility: { toHuman: true, toModel: false },
  }
  return { ...entry, payload: { message: { ...message, blocks: [...message.blocks, beside] } } }
}
const run = (script: string) => object({ command: text('execute'), script: text(script) })

describe('the plain data of a value the history keeps in its tagged form', () => {
  it('reads objects, arrays, texts, numbers, booleans and null, to any depth', () => {
    const tagged = object({
      command: text('write'),
      params: object({
        lines: { kind: 'array', items: [number(12), { kind: 'null' }] },
        force: { kind: 'boolean', value: true },
      }),
    })
    expect(plainOf(tagged)).toEqual({
      command: 'write',
      params: { lines: [12, null], force: true },
    })
  })

  it('reads a number as the session log writes it', () => {
    const tagged = object({
      command: text('inbox'),
      params: object({ limit: number(50), ratio: number(0.5) }),
    })
    expect(plainOf(tagged)).toEqual({ command: 'inbox', params: { limit: 50, ratio: 0.5 } })
  })

  it('keeps a value of another shape as it is', () => {
    expect(plainOf('raw')).toBe('raw')
    expect(plainOf(null)).toBeNull()
    expect(plainOf({ kind: 'another', odd: 1 })).toEqual({ kind: 'another', odd: 1 })
  })
})

describe('the answered tool calls of a history', () => {
  it('are each a call with its result, in the order they were answered; a call without a result is left out', () => {
    const entries = [
      asking(['c1', 'Shell', run('pnpm test')], ['c2', 'Files', object({ command: text('read') })]),
      answering('c2', 'the file'),
      answering('c1', 'done', 'exit 0'),
      asking(['c3', 'Shell', run('pnpm lint')]),
      { kind: 'message.user', payload: { message: { blocks: [{ kind: 'text', text: 'hi' }] } } },
      answering('c9', 'a result of no call that was read'),
    ]
    expect(madeCalls(entries)).toEqual([
      { ref: 'c2', tool: 'Files', arguments: { command: 'read' }, result: 'the file' },
      {
        ref: 'c1',
        tool: 'Shell',
        arguments: { command: 'execute', script: 'pnpm test' },
        result: 'done\nexit 0',
      },
    ])
  })

  it('hold as their result what the agent read, without what stands beside it for the person alone', () => {
    const entries = [
      asking(['c1', 'Code', run('pnpm test')]),
      answeringBeside('c1', 'calls: 1 completed', '{"calls":[],"more":0}'),
    ]
    expect(madeCalls(entries)).toMatchObject([{ ref: 'c1', result: 'calls: 1 completed' }])
  })

  it('reads entries of any other shape as holding no call', () => {
    expect(madeCalls([null, 'text', { payload: null }, { payload: { message: {} } }])).toEqual([])
  })
})
