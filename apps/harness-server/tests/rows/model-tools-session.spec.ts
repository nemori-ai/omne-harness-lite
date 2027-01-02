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
  text: 'done. What it gave: seven',
  ended: 'done.',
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
    expect(texts(null)).toEqual([RESULT.text])
    expect(texts('This is background call b1.')).toEqual([
      `This is background call b1.\n\n${RESULT.text}`,
    ])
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
    [{ kind: 'refused', reason: 'invalid', detail: '' }, { refused: 'content' }],
  ] as const)('that is %j answers %j', async (sent, answer) => {
    expect((await sending(sent)).answer).toEqual(answer)
  })

  const PICTURE = { kind: 'image', id: 'blk_p', ref: {} } as never
  const ARRIVED = { kind: 'arrived', input: 'in' as never } as const
  const LATER = { kind: 'later', diagnostic: 'the custody of media is not there' } as const
  const BLOCKED = {
    kind: 'refused',
    reason: 'invalid',
    detail: 'value.message: peek.look: not in here',
  } as const
  const REST = 'Not all of what it gave could be put into this conversation: '

  /** The port over a session that answers in turn, the last answer again and again. */
  function answering(...answers: readonly WorkSent[]) {
    const asked: Sending[] = []
    const warned: string[] = []
    const sessions = modelResultSessions(
      { send: async input => (asked.push(input), answers[asked.length - 1] ?? answers.at(-1)!) },
      message => warned.push(message),
    )
    const send = (over: object = {}) =>
      sessions.send(fixtureTenant('a'), { ...RESULT, shown: [PICTURE], ...over })
    const blocks = () => asked.map(({ input }) => input('in' as never, null).message.blocks)
    return { send, asked, warned, blocks }
  }

  it('refused for what it shows, it comes with its words alone, as the same request, and says so; who refused is told once', async () => {
    const { send, asked, warned, blocks } = answering(BLOCKED, ARRIVED)
    expect(await send()).toBe('sent')
    expect(asked.map(({ request }) => request)).toEqual(['r-1', 'r-1'])
    expect(blocks()).toMatchObject([
      [{ text: RESULT.text }, PICTURE],
      [{ text: RESULT.text }, { text: expect.stringContaining(REST) as string }],
    ])
    expect(new Set(blocks()[1]!.map(({ id }) => id)).size).toBe(2)
    expect(warned).toEqual([expect.stringMatching(/r-1.*peek\.look/su)])
  })

  it('refused whatever of it is sent, it is refused for its content, and nobody is asked again', async () => {
    const { send, asked, warned, blocks } = answering(BLOCKED)
    expect(await send()).toEqual({ refused: 'content' })
    expect(asked.map(({ request }) => request)).toEqual(['r-1', 'r-1', 'r-1'])
    expect(blocks()[2]).toMatchObject([
      { text: RESULT.ended },
      { text: expect.stringContaining(REST) as string },
    ])
    expect(JSON.stringify(blocks()[2])).not.toContain('seven')
    expect(warned).toEqual([expect.stringMatching(/r-1.*peek\.look/su)])
    const words = answering(BLOCKED)
    expect(await words.send({ shown: [], text: RESULT.ended })).toEqual({ refused: 'content' })
    expect(words.asked).toHaveLength(1)
  })

  it('told only that it ended, a session has not taken what it gave', async () => {
    const { send, asked } = answering(BLOCKED, BLOCKED, ARRIVED)
    expect(await send()).toEqual({ refused: 'content' })
    expect(asked).toHaveLength(3)
  })

  it('not taken now, it loses nothing: it is sent again whole, and comes once with what it shows', async () => {
    const { send, warned, blocks } = answering(LATER, LATER, ARRIVED)
    expect(await send()).toBe('unknown')
    expect(blocks()).toHaveLength(1)
    expect(await send()).toBe('unknown')
    expect(await send()).toBe('sent')
    expect(blocks()).toMatchObject(
      Array.from({ length: 3 }, () => [{ text: RESULT.text }, PICTURE]),
    )
    expect(warned).toEqual([])
  })

  it('not taken now after a refusal, it is sent again from the start', async () => {
    const { send, blocks } = answering(BLOCKED, LATER, ARRIVED)
    expect(await send()).toBe('unknown')
    expect(blocks()).toHaveLength(2)
    expect(await send()).toBe('sent')
    expect(blocks()[2]).toMatchObject([{ text: RESULT.text }, PICTURE])
  })
})
