import type { Leg, Phase } from '@omne-harness/live-contract'
import type { SessionFailure, SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { CALL_NOTE, frontOf, LineFollower, liveCallBlock, type LineEntry } from '../src/index.ts'
import { sending, T1, T2, textOf, type Accepted } from './world.ts'

const SESSION = 'ses_1' as SessionId
const FRONT = frontOf(T1, 'leg-1').session
const flush = async () => {
  for (let round = 0; round < 12; round += 1) await new Promise(resolve => setImmediate(resolve))
}
const leg = (phase: Phase, name = 'leg-1'): Leg => ({
  ref: { tenant: textOf(T1), session: SESSION, leg: name },
  front: 'leg-1',
  login: 'l',
  request: 'r',
  offer: 'o',
  phase,
})
const CONNECTED: Phase = { state: 'connected', call: 'c1', answer: 'a' }
const LEFT: Phase = { state: 'ended', reason: { kind: 'left' } }
const reply = (id: string): LineEntry => ({
  id,
  kind: 'message.assistant',
  payload: {
    message: { blocks: [{ kind: 'text', text: id, visibility: { toHuman: true, toModel: true } }] },
  },
})
const errand: LineEntry = {
  id: 'e-errand',
  kind: 'intake.routed',
  payload: {
    input: 'in-a',
    source: { name: 'live.errand', entry: 'trusted' },
    said: { front: FRONT, errand: 'a' },
  },
}

function world(answer?: (input: Accepted) => SessionFailure | undefined) {
  const log: LineEntry[] = [reply('old'), reply('early')]
  const pauses: (() => void)[] = []
  let away = 0
  const { send, accepted } = sending(answer)
  const follower = new LineFollower({
    async read({ after }) {
      if (away > 0) {
        away -= 1
        return 'unavailable'
      }
      const rest = log.slice(log.findIndex(({ id }) => id === after) + 1)
      return { entries: rest.slice(0, 1), more: rest.length > 1 }
    },
    send,
    pause: (_ms, until) =>
      new Promise(resolve => {
        pauses.push(resolve)
        until.addEventListener('abort', () => resolve(), { once: true })
      }),
  })
  follower.begins('leg-1', 'old')
  return {
    follower,
    accepted,
    write: async (...entries: LineEntry[]) => {
      log.push(...entries)
      follower.committed(
        T1,
        SESSION,
        entries.map(({ kind }) => kind),
      )
      await flush()
    },
    fail: (times: number) => (away = times),
    resume: async () => {
      pauses.splice(0).forEach(run => run())
      await flush()
    },
    said: () =>
      accepted.map(({ value }) => {
        const [block] = value.message.blocks
        return [
          block !== undefined && 'text' in block ? block.text : '',
          (value.said as { speak: boolean }).speak,
        ]
      }),
  }
}

describe('following the session of an open call', () => {
  it('tells the front what was written since the front began, without a gap; only what is said while the call is open is spoken', async () => {
    const { follower, accepted, write, said } = world()
    await write(reply('ringing'))
    expect(said()).toEqual([])
    follower.changed(leg(CONNECTED))
    await flush()
    await write(reply('one'), reply('two'))
    expect(said()).toEqual([
      ['early', false],
      ['ringing', false],
      ['one', true],
      ['two', true],
    ])
    expect(new Set(accepted.map(({ session }) => session))).toEqual(new Set([FRONT]))
    expect(accepted[0]?.value.source).toBe('live.line')
  })

  it('stops when the leg ends and has the front end the call, and keeps nothing of it', async () => {
    const { follower, accepted, write, said } = world()
    follower.changed(leg(CONNECTED))
    await flush()
    follower.changed(leg(LEFT))
    await write(reply('late'))
    expect(said()).toEqual([
      ['early', false],
      ['The person hung up.', undefined],
    ])
    expect(accepted.at(-1)?.value.said).toEqual({ over: true })
    expect(follower.errandsOf(T1, SESSION)).toBeNull()
    follower.changed(leg(CONNECTED))
    expect(follower.errandsOf(T1, SESSION)).toBeNull()
  })

  it('has the front end nothing when the call itself ended, or never was there', async () => {
    const { follower, accepted } = world()
    follower.changed(leg(LEFT))
    follower.begins('leg-1', 'early')
    follower.changed(leg(CONNECTED))
    const closed = { kind: 'call-closed', outcome: 'completed' } as const
    follower.changed(leg({ state: 'ended', reason: closed }))
    await flush()
    expect(accepted).toEqual([])
  })

  it('a leg that took the place of another before the call was there is the same front', async () => {
    const { follower, said } = world()
    const by = { tenant: textOf(T1), session: SESSION, leg: 'leg-2' }
    follower.changed(leg({ state: 'ended', reason: { kind: 'superseded', by } }))
    follower.changed(leg(CONNECTED, 'leg-2'))
    await flush()
    expect(said()).toEqual([['early', false]])
    follower.changed(leg(LEFT, 'leg-2'))
    expect(follower.errandsOf(T1, SESSION)).toBeNull()
  })

  it('asks again after a log it could not read and a front that could not take it; nothing is lost or told twice', async () => {
    let refusals = 1
    const { follower, accepted, fail, resume } = world(() =>
      (refusals -= 1) >= 0 ? ({ kind: 'commit-unknown' } as SessionFailure) : undefined,
    )
    fail(1)
    follower.changed(leg(CONNECTED))
    await flush()
    expect(accepted).toHaveLength(0)
    await resume()
    expect(accepted).toHaveLength(1)
    await resume()
    expect(accepted.map(({ operation }) => operation)).toEqual([
      accepted[0]!.operation,
      accepted[0]!.operation,
    ])
  })

  it('the block of the session tells that a call is open and which errands wait; of another tenant, or with no call, nothing', async () => {
    const { follower, write } = world()
    const block = liveCallBlock(follower)
    const read = (tenant = T1) =>
      block.read({ principal: 'p', tenant, session: SESSION }, {} as never)
    expect(await read()).toBeNull()
    follower.changed(leg(CONNECTED))
    await flush()
    expect(await read()).toEqual({ note: CALL_NOTE })
    await write(errand)
    expect(await read()).toEqual({ note: CALL_NOTE, errands_not_answered: ['a'] })
    expect(await read(T2)).toBeNull()
  })
})
