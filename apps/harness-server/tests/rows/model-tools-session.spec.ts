import { describe, expect, it } from 'vitest'
import type { WorkPort, WorkSent } from '@omne-harness/session-contract'
import { modelResultSessions } from '../../src/rows/model-tools-session/index.ts'
import { MODEL_RESULTS_SOURCE } from '../../src/rows/model-tools-session/source.ts'
import { fixtureTenant } from '../entry/support.ts'

type Sending = Parameters<WorkPort['send']>[0]
const RESULT = {
  session: 'ses-1',
  call: 'call-1',
  request: 'r-1',
  text: 'done',
  shown: [],
  wake: true,
}

async function sending(sent: WorkSent) {
  const asked: Sending[] = []
  const sessions = modelResultSessions({ send: async input => (asked.push(input), sent) })
  return { answer: await sessions.send(fixtureTenant('a'), RESULT), asked }
}

describe('a result of Models that no call waits for any more', () => {
  it('goes to the session that asked, as a reminder that wakes when asked to', async () => {
    const { answer, asked } = await sending({ kind: 'arrived', input: 'in' as never })
    expect(answer).toBe('sent')
    expect(asked).toMatchObject([
      { session: 'ses-1', source: MODEL_RESULTS_SOURCE, request: 'r-1', about: 'call-1' },
    ])
    const texts = (opening: string | null) =>
      (asked[0]!.input('in' as never, opening).message.blocks as unknown as { text: string }[]).map(
        ({ text }) => text,
      )
    expect(texts(null)).toEqual(['done'])
    expect(texts('This is background call b1.')).toEqual(['This is background call b1.\n\ndone'])
    const value = asked[0]?.input('in' as never, null)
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

  it('refused for what it shows, it comes with its words alone, as the same request, and the refusal is told', async () => {
    const PICTURE = { kind: 'image', id: 'blk_p', ref: {} } as never
    const answers: WorkSent[] = [
      { kind: 'refused', reason: 'invalid', detail: 'blocks[1]: no such medium' },
      { kind: 'arrived', input: 'in' as never },
    ]
    const asked: Sending[] = []
    const warned: string[] = []
    const sessions = modelResultSessions(
      { send: async input => (asked.push(input), answers.shift()!) },
      message => warned.push(message),
    )
    const sent = await sessions.send(fixtureTenant('a'), { ...RESULT, shown: [PICTURE] })
    expect(sent).toBe('sent')
    expect(asked.map(({ request }) => request)).toEqual(['r-1', 'r-1'])
    expect(asked.map(({ input }) => input('in' as never, null).message.blocks)).toMatchObject([
      [{ text: 'done' }, PICTURE],
      [{ text: 'done' }],
    ])
    expect(warned).toEqual([expect.stringContaining('blocks[1]: no such medium')])
  })
})
