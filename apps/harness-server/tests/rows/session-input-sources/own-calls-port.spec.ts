import { describe, expect, it } from 'vitest'
import { ownCallsReader } from '../../../src/rows/session-input-sources/own-calls-port.ts'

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

describe('the calls of the tools of one plugin in a session', () => {
  const through = (name: string, args: unknown) => ({
    command: 'execute',
    params: { name, command: 'run', arguments: args },
  })
  const SESSION = [
    ['message.assistant', [asks('c5', 'draw__change', { command: 'run', params: { edits: [] } })]],
    ['message.user', [text('make it darker')]],
    ['message.tool', [{ ...answers('c4'), outcome: 'failed' }, text('did not run')]],
    [
      'message.tool',
      [answers('c3'), text('done draw__ui'), text('seen', { toHuman: true, toModel: false })],
    ],
    [
      'message.assistant',
      [
        asks('c3', 'Tools', through('draw__ui', { code: 'three' })),
        asks('c4', 'draw__ui', { command: 'run', params: { code: 'four' } }),
      ],
    ],
    ['message.tool', [answers('m1'), text('a private letter')]],
    ['message.assistant', [asks('m1', 'mail__read', { id: 7 }), asks('m2', 'drawer__open', {})]],
    ['message.tool', [answers('c3'), text('the first')]],
    ['message.assistant', [asks('c3', 'draw__ui', { command: 'run', params: { code: 'one' } })]],
    ['message.user', [text('draw it')]],
  ] as const
  const recent = (most: number, isOwn = (tool: string) => tool.startsWith('draw__')) => {
    const reader = ownCallsReader(isOwn, most)
    for (const [kind, blocks] of SESSION) if (reader.take(kind, blocks)) break
    return reader.calls
  }

  it('are the newest first, each with how it was called, how it ended and what it gave the model', () => {
    expect(recent(9)).toEqual([
      {
        call: 'c5',
        tool: 'draw__change',
        arguments: { command: 'run', params: { edits: [] } },
        outcome: null,
        texts: null,
      },
      {
        call: 'c4',
        tool: 'draw__ui',
        arguments: { command: 'run', params: { code: 'four' } },
        outcome: 'failed',
        texts: ['did not run'],
      },
      {
        call: 'c3',
        tool: 'draw__ui',
        arguments: { command: 'run', params: { code: 'three' } },
        outcome: 'completed',
        texts: ['done draw__ui'],
      },
      {
        call: 'c3',
        tool: 'draw__ui',
        arguments: { command: 'run', params: { code: 'one' } },
        outcome: 'completed',
        texts: ['the first'],
      },
    ])
  })

  it('leave out every call of another tool, and what the person said', () => {
    expect(JSON.stringify(recent(9))).not.toMatch(/mail|letter|drawer|darker|draw it/u)
    expect(recent(9, () => false)).toEqual([])
  })

  it('are no more than were asked for', () => {
    expect(recent(2).map(({ call }) => call)).toEqual(['c5', 'c4'])
  })
})
