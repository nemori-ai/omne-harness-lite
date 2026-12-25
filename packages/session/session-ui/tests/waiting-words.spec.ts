import { describe, expect, it } from 'vitest'
import { inLine } from '../src/model/conversation.ts'
import { toPlain } from '../src/model/plain.ts'
import { wordsOf } from '../src/model/waiting-words.ts'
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
    expect(wordsOf(entryOf(message))).toEqual({ text: sent.text, attachments: [PICTURE] })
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
    expect(inLine(contentOf(late).entries, true)('51')).toMatchObject({ text: '排着的话' })
    expect(inLine(contentOf(late).entries, false)('51')).toBeUndefined()
    const ended = [
      ...late.slice(0, 1),
      plainEntry('45', '9', 'run.terminal', { terminal: { run: 'r', outcome: 'completed' } }),
      ...late.slice(1),
    ]
    expect(inLine(contentOf(ended).entries, true)('51')).toBeUndefined()
  })
})
