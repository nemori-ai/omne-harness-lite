import { describe, expect, it } from 'vitest'
import type { SessionId, WorkPort, WorkSent } from '@omne-harness/session-contract'
import {
  MODEL_RESULTS_SOURCE,
  modelResultSessions,
} from '../../src/rows/model-tools-session/index.ts'
import { fixtureTenant } from '../entry/support.ts'

type Sending = Parameters<WorkPort['send']>[0]
const RESULT = { session: 'ses-1', request: 'r-1', text: 'done', shown: [], wake: true }

async function sending(sent: WorkSent) {
  const asked: Sending[] = []
  const sessions = modelResultSessions({ send: async input => (asked.push(input), sent) })
  return { answer: await sessions.send(fixtureTenant('a'), RESULT), asked }
}

describe('a result of Models that no call waits for any more', () => {
  it('goes to the work of the session that asked, from that session on, as a reminder that wakes when asked to', async () => {
    const arrived = {
      kind: 'arrived',
      session: 'ses-2' as SessionId,
      input: 'in' as never,
    } as const
    const { answer, asked } = await sending(arrived)
    expect(answer).toBe('sent')
    expect(asked).toMatchObject([
      { address: 'ses-1', source: MODEL_RESULTS_SOURCE, request: 'r-1' },
    ])
    const value = asked[0]?.input('in' as never, 'ses-2' as SessionId)
    expect(value).toMatchObject({
      input: 'in',
      source: MODEL_RESULTS_SOURCE,
      wake: true,
      message: { role: 'system_reminder' },
    })
  })

  it.each([
    [{ kind: 'later', diagnostic: 'not created yet' }, 'unknown'],
    [{ kind: 'unknown' }, 'unknown'],
    [{ kind: 'refused', reason: 'archived', detail: '' }, { refused: 'archived' }],
    [{ kind: 'refused', reason: 'frozen', detail: '' }, { refused: 'archived' }],
    [{ kind: 'refused', reason: 'denied', detail: '' }, { refused: 'no-such-session' }],
    [{ kind: 'refused', reason: 'invalid', detail: '' }, 'unknown'],
  ] as const)('that is %j answers %j', async (sent, answer) => {
    expect((await sending(sent)).answer).toEqual(answer)
  })
})
