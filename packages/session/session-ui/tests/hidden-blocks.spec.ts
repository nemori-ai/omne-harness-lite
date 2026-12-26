import { judgeMessage } from '@omne-harness/message'
import { describe, expect, it } from 'vitest'
import { EMPTY_CONTENT, mergeHistory, type WireEntry } from '../src/model/content.ts'
import { conversationItems, inLine } from '../src/model/conversation.ts'
import type { Plain } from '../src/model/plain.ts'
import { messageEntry, plainEntry, userEntry } from './fixtures/frames.ts'

const HIDDEN = { toHuman: false, toModel: true }
const SHOWN = { toHuman: true, toModel: true }

/** Blocks as the producer makes them: a judged message, the way Live gives the session the input of a leg. */
function blocks(...texts: readonly [string, typeof HIDDEN][]): Plain[] {
  const made = judgeMessage({
    id: 'msg_hidden00000000000000000000000000000000',
    role: 'user',
    blocks: texts.map(([text, visibility], at) => ({
      kind: 'text',
      id: `blk_${String(at).padStart(32, '0')}`,
      visibility,
      text,
    })),
  })
  if (!('ok' in made)) throw new Error(`not a message: ${JSON.stringify(made)}`)
  return JSON.parse(JSON.stringify(made.ok.blocks)) as Plain[]
}

const contentOf = (entries: readonly WireEntry[]) => mergeHistory(EMPTY_CONTENT, entries)
const itemsOf = (entries: readonly WireEntry[]) => conversationItems(contentOf(entries), false)
const textsOf = (entries: readonly WireEntry[]) =>
  itemsOf(entries).flatMap(item =>
    item.kind === 'message'
      ? [[item.role, item.parts.map(part => ('text' in part ? part.text : part.kind))]]
      : [],
  )

describe('blocks a person is not to see', () => {
  it('a message of a person whose only block is hidden draws no row', () => {
    const hidden = messageEntry('10', '10', 'user', blocks(['Started a call', HIDDEN]))
    expect(textsOf([hidden, userEntry('11', '11', 'hello')])).toEqual([['user', ['hello']]])
  })

  it('of two blocks, one shown and one hidden, only the shown one is drawn', () => {
    const mixed = messageEntry('10', '10', 'user', blocks(['seen', SHOWN], ['unseen', HIDDEN]))
    expect(textsOf([mixed])).toEqual([['user', ['seen']]])
  })

  it('a hidden message of the agent draws no empty row', () => {
    const hidden = messageEntry('10', '10', 'assistant', blocks(['for the model', HIDDEN]))
    expect(textsOf([hidden])).toEqual([])
  })

  it('a hidden input a run took is not drawn where the run took it either', () => {
    const delivered = plainEntry('20', '20', 'message.delivered', {
      kind: 'message.delivered',
      message: {
        id: 'msg_hidden00000000000000000000000000000000',
        role: 'user',
        blocks: blocks(['Started a call', HIDDEN]),
      },
    })
    expect(textsOf([delivered])).toEqual([])
  })

  it('a hidden input that came while a run was open does not wait in line', () => {
    const entries = [
      plainEntry('1', '1', 'run.started', {}),
      messageEntry('5', '5', 'user', blocks(['Started a call', HIDDEN])),
      userEntry('7', '7', 'and this'),
    ]
    const lined = inLine(contentOf(entries).entries, true)
    expect([lined('6'), lined('8')?.words.text]).toEqual([undefined, 'and this'])
  })
})
