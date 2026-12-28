import type { LoopRelayed } from '@omne-harness/agent-contract'
import type { SessionFailure, SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { createLiveLine, errandText, type CallEnds } from '../src/index.ts'
import { sending, T1, type Accepted } from './world.ts'

const ENDS: CallEnds = {
  tenant: T1,
  front: 'ses_front' as SessionId,
  line: 'ses_1' as SessionId,
}
const AT = '2026-12-28T00:00:00.000Z'
const words = (seq: number, who: 'caller' | 'model', wake = false): LoopRelayed => ({
  kind: 'heard',
  wake,
  said: {
    call: 'c1',
    seq,
    at: AT,
    event: { t: 'transcript', who, text: 'hello', startMs: 10, endMs: 20 },
  },
})
const errand = (seq: number | null = 7): LoopRelayed => ({
  kind: 'errand',
  id: 'd1',
  text: 'a tick',
  media: [],
  seq,
})

function world(
  answer?: (input: Accepted) => SessionFailure | undefined,
  ends: CallEnds | null | 'unavailable' = ENDS,
) {
  const { send, accepted } = sending(answer)
  const line = createLiveLine<string>({ endsOf: async () => ends, send })
  const give = (item: LoopRelayed) =>
    line.give({ principal: 'p', tenant: T1, execution: 'x' as never, call: 'c1', item })
  return { give, accepted, frames: () => accepted.map(({ value }) => value.frame) }
}

describe('what a call says, given to the session it is with', () => {
  it('is one input for each frame, with the frame that folds it; its model reads the words from the frame alone', async () => {
    const { give, accepted, frames } = world()
    expect(await give(words(3, 'caller'))).toEqual({ ok: 'taken' })
    await give({
      kind: 'heard',
      wake: true,
      said: { call: 'c1', seq: 1, at: AT, event: { t: 'started' } },
    })
    await give({ kind: 'heard', wake: true, said: { call: 'c1', gap: { from: 4, to: 6 } } })
    expect(frames()).toEqual([
      {
        call: 'c1',
        kind: 'transcript',
        seq: 3,
        who: 'caller',
        text: 'hello',
        startMs: 10,
        endMs: 20,
      },
      { call: 'c1', kind: 'started', seq: 1, at: AT },
      { call: 'c1', kind: 'gap', from: 4, to: 6 },
    ])
    expect(accepted.map(({ session, value }) => [session, value.source, value.wake])).toEqual(
      accepted.map(() => ['ses_1', 'live.heard', false]),
    )
    const seen = accepted.flatMap(({ value }) => value.message.blocks.map(each => each.visibility))
    expect(seen).toEqual(accepted.map(() => ({ toHuman: true, toModel: false })))
  })

  it.each([
    [{ kind: 'completed' }, { outcome: 'completed' }, 'it ended'],
    [{ kind: 'interrupted' }, { outcome: 'interrupted' }, 'it was interrupted'],
    [
      { kind: 'failed', fault: { cause: 'transport' } },
      { outcome: 'failed', reason: 'transport' },
      'it failed (transport)',
    ],
  ])('tells its model how the call ended: %j', async (ended, frame, how) => {
    const { give, accepted } = world()
    await give({ kind: 'heard', wake: false, said: { call: 'c1', ended } })
    const { value } = accepted[0]!
    expect(value.frame).toEqual({ call: 'c1', kind: 'ended', ...frame })
    expect(value.message.blocks).toMatchObject([
      { text: `Live call c1: ${how}.`, visibility: { toModel: true } },
    ])
  })

  it('wakes the agent only for what the person says while an errand is open', async () => {
    const { give, accepted } = world()
    for (const item of [words(1, 'caller'), words(2, 'model', true), words(3, 'caller', true)])
      await give(item)
    expect(accepted.map(({ value }) => value.wake)).toEqual([false, false, true])
  })

  it('is the same input when it is given again, and another when it is another thing or of another call', async () => {
    const { give, accepted } = world()
    for (const item of [
      words(1, 'caller'),
      words(1, 'caller', true),
      words(2, 'caller'),
      errand(),
      errand(null),
    ])
      await give(item)
    const ids = accepted.map(({ value }) => value.input)
    expect([ids[0] === ids[1], ids[3] === ids[4], new Set(ids).size]).toEqual([true, true, 3])
  })

  it('an errand names itself, its front and its words, and shows in the call where it was made', async () => {
    const { give, accepted } = world()
    await give(errand())
    const { value } = accepted[0]!
    expect(value).toMatchObject({
      source: 'live.errand',
      said: { call: 'c1', front: 'ses_front', errand: 'd1' },
      frame: { call: 'c1', kind: 'delegation', seq: 7 },
      message: { blocks: [{ text: errandText('d1', 'a tick') }] },
    })
    expect('wake' in value).toBe(false)
  })

  it('wakes the agent when so much was said that no more may wait, with the same input', async () => {
    const { give, accepted } = world(({ value }) =>
      value.wake === true
        ? undefined
        : ({
            kind: 'limited',
            resource: 'pending-inputs',
            limit: 1000,
          } as unknown as SessionFailure),
    )
    expect(await give(words(1, 'model'))).toEqual({ ok: 'taken' })
    expect(accepted.map(({ value, operation }) => [value.wake, operation])).toEqual([
      [false, accepted[0]!.operation],
      [true, accepted[0]!.operation],
    ])
  })

  it('an errand wakes by itself: a session that takes no more is asked again, never told to wake', async () => {
    const limited: SessionFailure = { kind: 'limited', resource: 'pending-inputs', limit: 1000 }
    const { give, accepted } = world(() => limited)
    expect(await give(errand())).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(accepted.map(({ value }) => value.wake)).toEqual([undefined])
  })

  it('an errand with no words of its own says only that it is one', () => {
    expect(errandText('d1', null)).not.toContain('\n')
    expect(errandText('d1', null)).toContain('errand d1')
    expect(errandText('d1', 'a tick')).toBe(`${errandText('d1', null)}\na tick`)
  })

  it('is refused for good by a session that is archived, and by an execution that is no front', async () => {
    const archived = world(() => ({ kind: 'archived' }) as SessionFailure)
    expect(await archived.give(words(1, 'caller'))).toEqual({
      ok: { refused: 'archived: archived' },
    })
    expect(await world(undefined, null).give(errand())).toHaveProperty('ok.refused')
  })

  it('is asked again when it is not known to be there or its ends cannot be read', async () => {
    const unknown = world(() => ({ kind: 'commit-unknown' }) as SessionFailure)
    expect(await unknown.give(errand())).toHaveProperty('failure.kind', 'unavailable')
    expect(await world(undefined, 'unavailable').give(errand())).toHaveProperty(
      'failure.kind',
      'unavailable',
    )
  })
})
