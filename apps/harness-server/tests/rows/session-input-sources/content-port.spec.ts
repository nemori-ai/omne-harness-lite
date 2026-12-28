import { describe, expect, it } from 'vitest'
import { callReader } from '../../../src/rows/session-input-sources/content-port.ts'

const visible = { toHuman: true, toModel: true }
const text = (words: string, visibility: object = visible) => ({
  kind: 'text',
  text: words,
  visibility,
})
const asks = (callId: string, name: string, args: unknown) => ({
  kind: 'tool_call',
  callId,
  name,
  arguments: args,
})
const answers = (callId: string) => ({ kind: 'tool_result', callId })

/** The entries of a session from the newest back, as its history is read. */
function read(call: string, entries: readonly (readonly [string, readonly object[]])[]) {
  const reader = callReader(call)
  for (const [kind, blocks] of entries) {
    const known = reader.take(kind, blocks)
    if (known !== undefined) return known
  }
  return reader.end()
}

describe('one call of a session, read for a plugin', () => {
  const SESSION = [
    [
      'message.tool',
      [answers('c2'), text('[2]'), text('for people', { toHuman: true, toModel: false })],
    ],
    ['message.assistant', [asks('c2', 'shop__orders', { kind: 'object', entries: [] })]],
    ['message.tool', [answers('c1'), text('[1]')]],
    [
      'message.assistant',
      [
        text('looking'),
        asks('c1', 'Tools', {
          command: 'execute',
          params: { name: 'shop__stock', arguments: { sku: 7 } },
        }),
      ],
    ],
    ['message.user', [text('what is left?')]],
    ['message.user', [text('hello')]],
  ] as const

  it('has what the model was given, the tool with its arguments, and what the person had said last before it', () => {
    expect(read('c2', SESSION)).toEqual({
      said: 'what is left?',
      tool: 'shop__orders',
      arguments: {},
      texts: ['[2]'],
    })
  })

  it('names the tool a call reached through Tools, with what it was handed', () => {
    expect(read('c1', SESSION)).toMatchObject({ tool: 'shop__stock', arguments: { sku: 7 } })
  })

  it('hands on the command of the tool it reached, as a direct call of that tool has it', () => {
    const through = {
      command: 'execute',
      params: { name: 'Notes', command: 'read', arguments: { id: 1 } },
    }
    const entries = [['message.assistant', [asks('c3', 'Tools', through)]]] as const
    expect(read('c3', entries)).toMatchObject({
      tool: 'Notes',
      arguments: { command: 'read', params: { id: 1 } },
    })
  })

  it('takes for said what the person said, not what the app put beside it for the model', () => {
    const forModel = text('[a note of the app]', { toHuman: false, toModel: true })
    const entries = [SESSION[1], ['message.user', [forModel, text('and the orders?')]]] as const
    expect(read('c2', entries)?.said).toBe('and the orders?')
  })

  it('is the newest call where two of one turn have the same id', () => {
    const older = [
      ['message.tool', [answers('c2'), text('[old]')]],
      ['message.assistant', [asks('c2', 'shop__old', {})]],
    ] as const
    const entries = [...SESSION.slice(0, 2), ...older, ['message.user', [text('all')]]] as const
    expect(read('c2', entries as never)).toMatchObject({ tool: 'shop__orders', texts: ['[2]'] })
  })

  it('has no texts while the call is not answered, and no words when they are further back than it reads', () => {
    expect(read('c2', SESSION.slice(1, 2))).toEqual({
      said: '',
      tool: 'shop__orders',
      arguments: {},
      texts: null,
    })
  })

  it('is nothing for a call the session does not have, or whose asking is not reached', () => {
    expect(read('c9', SESSION)).toBeUndefined()
    expect(read('c2', SESSION.slice(0, 1))).toBeUndefined()
  })
})
