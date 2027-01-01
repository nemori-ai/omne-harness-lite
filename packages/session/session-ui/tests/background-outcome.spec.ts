import { describe, expect, it } from 'vitest'
import { EMPTY_CONTENT, mergeHistory } from '../src/model/content.ts'
import {
  conversationItems,
  toolCallDrawing,
  toolResultText,
  type Item,
} from '../src/model/conversation.ts'
import type { Plain } from '../src/model/plain.ts'
import { messageEntry, plainEntry, toolCallBlock, userEntry } from './fixtures/frames.ts'

// The record of an outcome's source is the tool invocation reference, as Session writes it.
const REFERENCE = '["tool-invocation",2,"call-one","admit-one"]'
const BOTH = { toHuman: true, toModel: true }
const PERSON = { toHuman: true, toModel: false }
const ARGS = { command: 'generate', intent: '画一座灯塔', params: { model: 'm', parameters: {} } }
const IMAGE = {
  kind: 'image',
  id: 'Models.generate.0',
  visibility: PERSON,
  ref: { storage: 'local', key: 'k', mediaType: 'image/png', bytes: '9', digest: 'sha256:d' },
  transcript: null,
  facts: { kind: 'image', widthPixels: 4, heightPixels: 3 },
}
const RECEIPT = {
  kind: 'text',
  id: 'Models.generate.text',
  visibility: BOTH,
  text: 'done Models generate m',
}

const text = (id: string, words: string) => ({ kind: 'text', id, visibility: BOTH, text: words })

/** How Session binds a tool call to Tool: the action and Tool's reference of the call. */
const bound = (entryId: string, action: string, reference: string) =>
  plainEntry(entryId, entryId, 'call.bound', {
    kind: 'call.bound',
    consumption: `con_${action}`,
    registration: {
      kind: 'associated',
      binding: { producer: { kind: 'tool', call: reference }, action },
      purpose: 'action',
    },
    association: null,
  })

/** A call that went to the background: the call, its binding, then its placeholder. */
const backgrounded = [
  userEntry('1', '1', '画一座灯塔'),
  messageEntry('2', '2', 'assistant', [toolCallBlock('c1', 'Models', ARGS)]),
  bound('3', 'act_1', REFERENCE),
  messageEntry('4', '4', 'tool', [
    { kind: 'tool_result', id: 'act_1/result', visibility: BOTH, callId: 'c1' },
    text('act_1/placeholder', 'This call started in the background. It is still running.'),
  ]),
]

function reminder(entryId: string, blocks: readonly Plain[], owner = 'background-tool-execution') {
  return plainEntry(entryId, entryId, 'message.system_reminder', {
    kind: 'message.system_reminder',
    message: { id: `msg_${entryId}`, role: 'system_reminder', blocks: [...blocks] },
    source: { owner, record: REFERENCE, revision: 'rv1', digest: 'sha256:x' },
  })
}

const itemsOf = (...more: ReturnType<typeof reminder>[]): readonly Item[] =>
  conversationItems(mergeHistory(EMPTY_CONTENT, [...backgrounded, ...more]), false)

const callParts = (item: Item | undefined) =>
  item?.kind === 'message' ? item.parts.filter(part => part.kind === 'tool-call') : []

describe('the outcome of a call in the background, in the conversation (C6)', () => {
  it('is drawn as that call with what it ended with, its images under the line; the placeholder stays where it was', () => {
    const items = itemsOf(
      reminder('5', [
        text('blk_a/named', 'This is background call b1 (Models generate: 画一座灯塔).'),
        text('blk_b/returned', 'The background call tcall_one completed. This is its outcome.'),
        RECEIPT,
        IMAGE,
        { ...text('blk_hidden', 'for nobody'), visibility: { toHuman: false, toModel: true } },
      ]),
    )
    expect(callParts(items[1])).toMatchObject([{ callId: 'c1', result: { outcome: 'background' } }])
    expect(items.at(-1)).toEqual({
      kind: 'message',
      key: '5',
      role: 'tool',
      live: false,
      parts: [
        {
          kind: 'tool-call',
          key: '5:outcome',
          callId: 'c1',
          name: 'Models',
          arguments: ARGS,
          raw: null,
          state: 'complete',
          ended: true,
          reference: REFERENCE,
          result: {
            outcome: 'returned',
            parts: [
              {
                kind: 'text',
                key: '5:2',
                text: 'done Models generate m',
                block: 'Models.generate.text',
              },
            ],
          },
        },
        {
          kind: 'media',
          key: '5:3',
          media: 'image',
          detail: '',
          source: { message: 'msg_5', block: 'Models.generate.0', content: IMAGE },
        },
      ],
    })
  })

  it('has what the result holds for its drawing in its own row; the row of the call asks for nothing more from then on', () => {
    const [waiting] = callParts(itemsOf()[1])
    expect(toolCallDrawing(waiting!)).toBeNull()
    const kept = { ...text('omne.call-children', '{"calls":[]}'), visibility: PERSON }
    const items = itemsOf(reminder('5', [text('blk_b/returned', 'It completed.'), RECEIPT, kept]))
    const [call] = callParts(items[1])
    expect(toolCallDrawing(call!)).toEqual([])
    const [outcome] = callParts(items.at(-1))
    expect(toolCallDrawing(outcome!)).toEqual([
      { block: 'omne.call-children', text: '{"calls":[]}' },
    ])
    expect(toolResultText(outcome!)).toBe('done Models generate m')
  })

  it('says a stopped call stopped, from how it ended, and draws neither its label nor the stop note', () => {
    const items = itemsOf(
      reminder('5', [
        text('blk_a/named', 'This is background call b1.'),
        text('blk_b/stopped', 'The background call tcall_one was interrupted (stopped).'),
        text('blk_c/stopped', 'This call was stopped by you.'),
      ]),
    )
    expect(callParts(items.at(-1))).toMatchObject([{ result: { outcome: 'cancelled', parts: [] } }])
  })

  it('draws no other reminder, nor an outcome whose call is not in the conversation', () => {
    const others = itemsOf(
      reminder('5', [text('blk_x', 'a reminder')], 'harness-server/model-tools-session'),
    )
    expect(others.map(item => item.key)).toEqual(itemsOf().map(item => item.key))
    const stray = plainEntry('6', '6', 'message.system_reminder', {
      kind: 'message.system_reminder',
      message: { id: 'msg_6', role: 'system_reminder', blocks: [text('blk_b/returned', 'done')] },
      source: {
        owner: 'background-tool-execution',
        record: '["tool-invocation",2,"call-other","admit-other"]',
        revision: 'r',
        digest: 'd',
      },
    })
    expect(itemsOf(stray).map(item => item.key)).toEqual(itemsOf().map(item => item.key))
  })

  it('gives a call the Tool reference its binding and its result marker name, and none before its result', () => {
    const code = { command: 'execute', code: 'return 1' }
    const program = '["tool-invocation",2,"call-code","admit-code"]'
    const asked = [
      userEntry('1', '1', '跑一段程序'),
      messageEntry('2', '2', 'assistant', [toolCallBlock('c9', 'Code', code)]),
      bound('3', 'act_9', program),
    ]
    const callOf = (items: readonly Item[]) =>
      items
        .flatMap(item => (item.kind === 'message' ? item.parts : []))
        .find(p => p.kind === 'tool-call')
    expect(callOf(conversationItems(mergeHistory(EMPTY_CONTENT, asked), true))).not.toHaveProperty(
      'reference',
    )
    const answered = [
      ...asked,
      messageEntry('4', '4', 'tool', [
        { kind: 'tool_result', id: 'act_9/result', visibility: BOTH, callId: 'c9' },
        text('out', 'done Code execute'),
      ]),
    ]
    expect(callOf(conversationItems(mergeHistory(EMPTY_CONTENT, answered), false))).toMatchObject({
      callId: 'c9',
      reference: program,
    })
  })

  it('is drawn as its own call when the round before made a call at the same place of its round', () => {
    const ran = { command: 'execute', intent: '等一会儿', params: { script: 'sleep 20' } }
    const items = conversationItems(
      mergeHistory(EMPTY_CONTENT, [
        messageEntry('1', '1', 'assistant', [toolCallBlock('c0', 'Shell', ran)]),
        bound('2', 'act_1', '["tool-invocation",2,"call-zero","admit-zero"]'),
        messageEntry('3', '3', 'tool', [
          { kind: 'tool_result', id: 'act_1/result', visibility: BOTH, callId: 'c0' },
          text('out', 'done'),
        ]),
        ...backgrounded.map((entry, at) => ({ ...entry, entryId: String(at + 11) })),
        { ...reminder('5', [text('blk_b/failed', 'it failed')]), entryId: '20' },
      ]),
      false,
    )
    expect(callParts(items.at(-1))).toMatchObject([{ callId: 'c1', name: 'Models' }])
    const calls = items.flatMap(callParts)
    expect(calls.map(part => part.kind === 'tool-call' && part.reference)).toEqual([
      '["tool-invocation",2,"call-zero","admit-zero"]',
      REFERENCE,
      REFERENCE,
    ])
  })

  it('stands where the agent took it, after what the agent said before it took it', () => {
    const blocks = [text('blk_b/returned', 'completed'), IMAGE]
    const written = reminder('5', blocks)
    const taken = plainEntry('7', '7', 'message.delivered', {
      kind: 'message.delivered',
      message: { id: 'msg_5', role: 'system_reminder', blocks },
    })
    const items = conversationItems(
      mergeHistory(EMPTY_CONTENT, [
        ...backgrounded,
        written,
        messageEntry('6', '6', 'assistant', [text('wait', '图还在画')]),
        taken,
        messageEntry('8', '8', 'assistant', [text('done', '画好了：一座灯塔')]),
      ]),
      false,
    )
    const keys = items.map(item => item.key)
    expect(keys.slice(-3)).toEqual(['6', '5', '8'])
    expect(keys.filter(key => key === '5')).toHaveLength(1)
    expect(callParts(items.at(-2))).toMatchObject([{ result: { outcome: 'returned' } }])
  })

  it('ends with what the call came to, as its tool said it', () => {
    const told = (owner: string) =>
      plainEntry('6', '6', 'intake.routed', {
        kind: 'intake.routed',
        input: 'in_1',
        origin: { owner, record: REFERENCE, revision: 'rv1', digest: 'sha256:x' },
        brief: '12 条都过',
      })
    const outcome = reminder('5', [text('blk_b/returned', 'It completed.')])
    const brief = (...entries: Parameters<typeof itemsOf>) =>
      callParts(itemsOf(...entries).at(-1))[0]
    expect(brief(outcome, told('background-tool-execution'))).toMatchObject({
      result: { outcome: 'returned', brief: '12 条都过' },
    })
    expect(brief(outcome)).not.toHaveProperty('result.brief')
    expect(brief(outcome, told('another'))).not.toHaveProperty('result.brief')
  })

  const settled = (disposition: Plain, action = 'act_1') =>
    plainEntry('5', '5', 'call.background-settled', {
      kind: 'call.background-settled',
      consumption: `con_${action}`,
      result: 'rv1',
      disposition,
    })

  it.each([
    [{ kind: 'kept', reason: 'archived' }, 'withdrawn'],
    [{ kind: 'kept', reason: 'frozen' }, 'kept'],
    [{ kind: 'kept', reason: 'once' }, 'kept'],
    [{ kind: 'kept', reason: 'awaited' }, 'kept'],
    [{ kind: 'input', input: 'bg_1' }, 'background'],
  ] as const)(
    'settled as %o, the line of the call says %s and no line is added',
    (disposition, outcome) => {
      const items = itemsOf(settled(disposition))
      expect(items).toHaveLength(itemsOf().length)
      expect(callParts(items[1])).toMatchObject([{ callId: 'c1', result: { outcome } }])
      expect(callParts(items[1])[0]).not.toHaveProperty('result.outcome', 'cancelled')
    },
  )

  it('what was settled for another call changes no line', () => {
    const items = itemsOf(settled({ kind: 'kept', reason: 'archived' }, 'act_2'))
    expect(callParts(items[1])).toMatchObject([{ result: { outcome: 'background' } }])
  })
})
