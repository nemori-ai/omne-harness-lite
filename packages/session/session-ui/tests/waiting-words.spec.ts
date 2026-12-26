import { describe, expect, it } from 'vitest'
import { inLine } from '../src/model/conversation.ts'
import { toPlain } from '../src/model/plain.ts'
import { wordsOf } from '../src/model/waiting-words.ts'
import { wordsOf as plainWords } from '../src/model/words.ts'
import {
  EMPTY_CONTENT,
  mergeHistory,
  type HistoryEntry,
  type WireEntry,
} from '../src/model/content.ts'
import { userMessage, type UserAttachment } from '@omne-harness/session-protocol'
import { deliveredEntry, plainEntry, userEntry } from './fixtures/frames.ts'

const contentOf = (entries: readonly WireEntry[]) => mergeHistory(EMPTY_CONTENT, entries)

const PICTURE: UserAttachment = {
  kind: 'image',
  ref: { storage: 's', key: 'k', mediaType: 'image/png', bytes: '12', digest: 'd' },
}
const entryOf = (message: unknown): HistoryEntry =>
  ({ entryId: '1', revision: '1', kind: 'message.user', payload: { message } }) as HistoryEntry

describe('words that wait, written again', () => {
  it('give back what was sent, text and attachments alike', async () => {
    const sent = { inputId: 'i', text: '看这张\n和这句', attachments: [PICTURE] }
    const message = toPlain((await userMessage(sent)) as never)
    expect(wordsOf(entryOf(message))).toEqual({
      words: plainWords(sent.text),
      attachments: [PICTURE],
    })
  })

  it('point at the same things, with what was chosen in them, and leave what was put there for the agent', () => {
    const text = '看 @shop/cart.ts:9-12 和 @docs'
    const forAgent = (layer: string, said: string) => ({
      kind: 'text',
      text: said,
      visibility: { toHuman: false, toModel: true },
      origin: { name: 'session.mentions', layer, version: '1', digest: 'd' },
    })
    const held = { source: 'files', version: 'v1', by: 'person' }
    const payload = {
      message: {
        blocks: [
          { kind: 'text', text },
          forAgent('mentions', '"@shop/cart.ts:9-12"  文件'),
          forAgent('quotes', '"@shop/cart.ts:9-12"：人选中的原文。\na\nb'),
        ],
      },
      mentions: [
        {
          ...held,
          identity: 'cart',
          shown: '@shop/cart.ts:9-12',
          lines: { from: 9, to: 12 },
          at: { from: 2, to: 20 },
        },
        { ...held, identity: 'docs', shown: '@docs', at: { from: 23, to: 28 } },
        { ...held, by: 'interface', identity: 'open', shown: 'x', at: null },
      ],
    }
    const { words } = wordsOf({ ...entryOf(null), payload } as HistoryEntry)!
    expect(words.text).toBe(text)
    expect(words.chips).toMatchObject([
      {
        from: 2,
        to: 20,
        pointed: {
          identity: 'cart',
          version: 'v1',
          name: 'cart.ts',
          within: 'shop',
          lines: { from: 9, to: 12 },
          quote: { text: 'a\nb', drafted: false },
        },
      },
      { from: 23, to: 28, pointed: { identity: 'docs', name: 'docs', within: null } },
    ])
  })

  it('are none when a part is nothing the composer can hold, or is not for a person', () => {
    const blocks = (block: unknown) => entryOf({ id: 'm', role: 'user', blocks: [block] })
    expect(wordsOf(blocks({ kind: 'mention', target: 'x' }))).toBeNull()
    const hidden = { toHuman: false, toModel: true }
    expect(wordsOf(blocks({ kind: 'text', text: 'x', visibility: hidden }))).toBeNull()
  })

  it('wait in line also when the run began before the oldest entry read', () => {
    const late = [
      deliveredEntry('40', '9', '早先的话', 'msg_a'),
      userEntry('50', '10', '排着的话', 'msg_b'),
    ]
    expect(inLine(contentOf(late).entries, true)('51')).toMatchObject({
      words: { text: '排着的话' },
    })
    expect(inLine(contentOf(late).entries, false)('51')).toBeUndefined()
    const ended = [
      ...late.slice(0, 1),
      plainEntry('45', '9', 'run.terminal', { terminal: { run: 'r', outcome: 'completed' } }),
      ...late.slice(1),
    ]
    expect(inLine(contentOf(ended).entries, true)('51')).toBeUndefined()
  })
})
