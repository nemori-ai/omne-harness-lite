import { describe, expect, it } from 'vitest'
import { askedIn, type Speaker } from '../../src/lab/model-gateway/asked.ts'

const CHAT = '/api/v1/chat/completions'
const RESPONSES = '/api/v1/responses'
const MESSAGES = '/api/v1/messages'

type Turn =
  | Readonly<{ from: 'person' | 'reminder' | 'work'; text: string }>
  | Readonly<{ from: 'assistant'; text: string; call: string }>
  | Readonly<{ from: 'tool'; text: string; answers: string }>

const SYSTEM = 'You are the agent of a session.'
const ARGUMENTS = '{"command":"list","params":{"path":"."}}'
const TURNS: readonly Turn[] = [
  { from: 'person', text: 'List the folder.' },
  {
    from: 'reminder',
    text: 'Runtime context: these values changed. The new values hold from here.',
  },
  { from: 'reminder', text: 'This is background call bkg-1 (Shell execute).' },
  {
    from: 'reminder',
    text: 'The vault__backlinks run call you made through Tools has ended. What came of it:',
  },
  {
    from: 'work',
    text: 'Another agent dispatched one piece of work to you. Nobody attends this session.',
  },
  { from: 'assistant', text: 'I look.', call: 'call_1' },
  { from: 'tool', text: 'a.md "quoted"\nb.md', answers: 'call_1' },
]
const conversations: readonly (readonly Turn[])[] = TURNS.flatMap(first => [
  [first],
  ...TURNS.flatMap(second => [[first, second], ...TURNS.map(third => [first, second, third])]),
])

const isHarness = (turn: Turn): boolean => turn.from === 'reminder' || turn.from === 'work'

/** The role a record gives a reminder on the chat interface: OpenAI, Google and DeepSeek, and one that marks it in the text. */
const chatWith =
  (role: 'developer' | 'system' | 'user', tagged = false) =>
  (turns: readonly Turn[]): object => ({
    model: 'm',
    reasoning: { effort: 'high' },
    messages: [
      { role: 'system', content: SYSTEM },
      ...turns.map(turn => {
        if (turn.from === 'assistant')
          return {
            role: 'assistant',
            content: turn.text,
            tool_calls: [
              {
                id: turn.call,
                type: 'function',
                function: { name: 'Files', arguments: ARGUMENTS },
              },
            ],
          }
        if (turn.from === 'tool')
          return { role: 'tool', tool_call_id: turn.answers, content: turn.text }
        const text =
          tagged && isHarness(turn)
            ? `<system-reminder>\n${turn.text}\n</system-reminder>`
            : turn.text
        return { role: isHarness(turn) ? role : 'user', content: text }
      }),
    ],
    tools: [
      {
        type: 'function',
        function: { name: 'Files', description: 'Files.', parameters: { type: 'object' } },
      },
    ],
  })

const responses = (turns: readonly Turn[]): object => ({
  model: 'm',
  reasoning: { effort: 'high' },
  input: [
    { type: 'message', role: 'developer', content: [{ type: 'input_text', text: SYSTEM }] },
    ...turns.flatMap((turn): object[] => {
      if (turn.from === 'assistant')
        return [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: turn.text }],
          },
          { type: 'function_call', call_id: turn.call, name: 'Files', arguments: ARGUMENTS },
        ]
      if (turn.from === 'tool')
        return [{ type: 'function_call_output', call_id: turn.answers, output: turn.text }]
      return [
        {
          type: 'message',
          role: isHarness(turn) ? 'developer' : 'user',
          content: [{ type: 'input_text', text: turn.text }],
        },
      ]
    }),
  ],
  tools: [
    { type: 'function', name: 'Files', description: 'Files.', parameters: { type: 'object' } },
  ],
})

const messages = (turns: readonly Turn[]): object => ({
  model: 'm',
  thinking: { type: 'adaptive' },
  output_config: { effort: 'high' },
  system: [{ type: 'text', text: SYSTEM }],
  messages: turns.map(turn => {
    if (turn.from === 'assistant')
      return {
        role: 'assistant',
        content: [
          { type: 'text', text: turn.text },
          {
            type: 'tool_use',
            id: turn.call,
            name: 'Files',
            input: JSON.parse(ARGUMENTS) as object,
          },
        ],
      }
    if (turn.from === 'tool')
      return {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: turn.answers,
            content: [{ type: 'text', text: turn.text }],
          },
        ],
      }
    return { role: 'user', content: [{ type: 'text', text: turn.text }] }
  }),
  tools: [{ name: 'Files', description: 'Files.', input_schema: { type: 'object' } }],
})

/** Two assistant turns in a row are one turn on the Responses interface, whose items carry no turn: no release sends them. */
const sendable = (turns: readonly Turn[]): boolean =>
  turns.every((turn, at) => turn.from !== 'assistant' || turns[at + 1]?.from !== 'assistant')

describe('the conversation of a model request', () => {
  it('tells the effort asked for, which call a result answers, and the reasoning state brought back', () => {
    const only = askedIn(CHAT, JSON.stringify(chatWith('developer')(TURNS.slice(-1)))).asked
    expect(only.effort).toBe('high')
    expect(only.by('tool').map(each => each.answers)).toEqual(['call_1'])
    expect([only.answerTo('call_1'), only.answerTo('call_2')]).toEqual([
      'a.md "quoted"\nb.md',
      undefined,
    ])
    expect(only.mentions('call_1')).toBe(true)
    const sealed = {
      role: 'assistant',
      content: 'I looked.',
      reasoning_details: [{ type: 'reasoning.encrypted', data: 'SEALED' }, { text: 'shown' }],
    }
    const { asked } = askedIn(CHAT, JSON.stringify({ model: 'm', messages: [sealed] }))
    expect([asked.effort, asked.said[0]?.carried]).toEqual([null, ['SEALED']])
  })

  it('reads the same whatever interface it was sent on, and tells who spoke', () => {
    for (const turns of conversations.filter(sendable)) {
      const read = (path: string, body: object) => askedIn(path, JSON.stringify(body)).asked
      const chat = read(CHAT, chatWith('developer')(turns))
      const spoken: readonly Speaker[] = turns.map(turn => turn.from)
      expect(chat.said.map(each => each.from)).toEqual(['system', ...spoken])
      expect(chat.said.map(each => each.text)).toEqual([SYSTEM, ...turns.map(turn => turn.text)])
      for (const other of [
        read(CHAT, chatWith('system')(turns)),
        read(CHAT, chatWith('user')(turns)),
        read(CHAT, chatWith('user', true)(turns)),
        read(RESPONSES, responses(turns)),
        read(MESSAGES, messages(turns)),
      ]) {
        expect(other).toEqual(chat)
        expect(other.transcript).toBe(chat.transcript)
      }
    }
  })

  it('finds words as they were said, and the identities of calls, and not the declarations of tools', () => {
    const { asked } = askedIn(MESSAGES, JSON.stringify(messages(TURNS)))
    expect(asked.mentions('a.md "quoted"\nb.md')).toBe(true)
    expect(asked.mentions('call_1')).toBe(true)
    expect(asked.mentions('"path":"."')).toBe(true)
    expect(asked.mentions('Files.')).toBe(false)
    expect(asked.tool('Files')?.description).toBe('Files.')
  })

  it('gives what the model is to answer, past the reminders that follow it', () => {
    const [person, reminder] = TURNS as [Turn, Turn]
    const { asked } = askedIn(MESSAGES, JSON.stringify(messages([person, reminder])))
    expect(asked.last?.text).toBe(person.text)
  })

  it('counts the pictures of a tool result with the result, where the interface sends them after it', () => {
    const picture = 'data:image/png;base64,iVBO'
    const after = {
      model: 'm',
      input: [
        { type: 'function_call_output', call_id: 'call_1', output: 'seen' },
        { type: 'message', role: 'user', content: [{ type: 'input_image', image_url: picture }] },
      ],
    }
    const inside = {
      model: 'm',
      thinking: {},
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'call_1',
              content: [
                { type: 'text', text: 'seen' },
                { type: 'image', source: { media_type: 'image/png', data: 'iVBO' } },
              ],
            },
          ],
        },
      ],
    }
    const sent = askedIn(RESPONSES, JSON.stringify(after)).asked
    expect(sent.last).toMatchObject({ from: 'tool', text: 'seen', media: [{ url: picture }] })
    expect(sent.said).toEqual(askedIn(MESSAGES, JSON.stringify(inside)).asked.said)
  })

  it('looks for what must not leave in every member of the bytes, not only in what it reads', () => {
    const { asked } = askedIn(CHAT, '{"messages":[],"metadata":{"key":"sk-\\"a"}}')
    expect(asked.carries('sk-"a')).toBe(true)
    expect(asked.mentions('sk-"a')).toBe(false)
  })

  it('gives a request that is no conversation as its own JSON', () => {
    const read = askedIn(CHAT, '{"model":"v","prompt":"a pond"}')
    expect(read.posted).toEqual({ model: 'v', prompt: 'a pond' })
    expect(read.asked.said).toEqual([])
    expect(askedIn(CHAT, 'not json').posted).toBeNull()
  })

  it('takes a text to be spoken for no conversation, though its member has the name of one', () => {
    const spoken = { model: 'v', input: 'a pond at dusk', voice: 'Kore' }
    const read = askedIn(CHAT, JSON.stringify(spoken))
    expect(read.posted).toEqual(spoken)
    expect(read.asked.said).toEqual([])
  })
})
