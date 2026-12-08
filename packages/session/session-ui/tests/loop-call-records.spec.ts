import { describe, expect, it } from 'vitest'
import { EMPTY_CONTENT, mergeHistory } from '../src/model/content.ts'
import { conversationItems } from '../src/model/conversation.ts'
import { plainEntry, userEntry } from './fixtures/frames.ts'

describe('the record a loop keeps of a call it made, in the conversation', () => {
  it('is not drawn between the messages, not even as a record that cannot be shown', () => {
    const record = {
      call: 2,
      node: 'step_2',
      request: 'sha256:a',
      outcome: { kind: 'received', answer: 'sha256:b' },
    }
    const entries = [
      userEntry('1', '1', '读一下笔记'),
      plainEntry('2', '2', 'run.call-recorded', {
        kind: 'run.call-recorded',
        run: 'run-1',
        record,
      }),
    ]
    const items = conversationItems(mergeHistory(EMPTY_CONTENT, entries), false)
    expect(items.map(item => item.kind)).not.toContain('unknown')
    expect(items).toHaveLength(
      conversationItems(mergeHistory(EMPTY_CONTENT, entries.slice(0, 1)), false).length,
    )
  })
})
