// An entry handed in a worker that does not hold the call reaches the worker that does (#2291): what is asked of
// whom, and what each answer of the holder, or the lack of one, comes back as.
import type { IntakeGive, IntakeGiven, SessionId, TenantId } from '@omne-harness/live-contract'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import {
  INTAKE_GIVE_TOPIC,
  answerGives,
  crossingGive,
} from '../../../src/rows/live/intake-crossing.ts'
import type { Holder } from '../../../src/port-crossing.ts'
import type { SessionHolders } from '../../../src/session-holders.ts'

const GIVE: IntakeGive = {
  tenant: 'tenant-text' as TenantId,
  session: 'ses_1' as SessionId,
  source: 'notes.screen',
  member: 'acc_erin',
  entry: { text: 'now' },
  request: 'r-1',
}
const NO_CALL: IntakeGiven = { kind: 'refused', why: 'no-call', detail: 'no call open here' }

type Asked = Readonly<{ owner: string; topic: string; asking: unknown }>

function holders(
  self: string,
  holder: Holder | null | undefined | 'throws',
  answer: AskAnswer | 'throws' = { kind: 'answered', answer: { kind: 'accepted' } },
) {
  const asked: Asked[] = []
  const looked: string[] = []
  const peers: SessionHolders = {
    self,
    async holderOf(unit) {
      looked.push(unit.transactionDomain)
      if (holder === 'throws') throw new Error('the storage service is away')
      return holder
    },
    async ask(owner, topic, asking) {
      asked.push({ owner, topic, asking })
      if (answer === 'throws') throw new Error('the link broke')
      return answer
    },
    answer: () => () => undefined,
  }
  return { peers, asked, looked }
}

const here = (given: IntakeGiven) => {
  const taken: IntakeGive[] = []
  return {
    taken,
    give: async (input: IntakeGive) => {
      taken.push(input)
      return given
    },
  }
}
const LIVE: Holder = { owner: 'worker-2', live: true }

describe('an entry given where the call is not', () => {
  it('goes to the worker that holds the session, as it was given, and comes back with what that worker said', async () => {
    const local = here(NO_CALL)
    const { peers, asked, looked } = holders('worker-1', LIVE)
    expect(await crossingGive(() => peers, local.give)(GIVE)).toEqual({ kind: 'accepted' })
    expect(looked).toEqual([sessionDomainOf('tenant-text', 'ses_1')])
    expect(asked).toEqual([{ owner: 'worker-2', topic: INTAKE_GIVE_TOPIC, asking: GIVE }])
  })

  it('goes there as well when tenant and session are too long to be read back out of the domain name', async () => {
    const long = {
      ...GIVE,
      tenant:
        `{"organization":"org_${'o'.repeat(26)}","account":"acc_${'a'.repeat(26)}"}` as TenantId,
      session: 'e'.repeat(64) as SessionId,
    }
    const { peers, asked, looked } = holders('worker-1', LIVE)
    expect(await crossingGive(() => peers, here(NO_CALL).give)(long)).toEqual({ kind: 'accepted' })
    expect(looked).toEqual([sessionDomainOf(long.tenant, long.session)])
    expect(looked[0]).toMatch(/^session\/sha256-/)
    expect(asked).toEqual([{ owner: 'worker-2', topic: INTAKE_GIVE_TOPIC, asking: long }])
  })

  it.each<IntakeGiven>([
    { kind: 'accepted' },
    { kind: 'refused', why: 'source-off', detail: 'the person turned it off' },
    { kind: 'refused', why: 'invalid', detail: 'text is empty' },
    { kind: 'refused', why: 'no-call', detail: 'no call open there either' },
    { kind: 'too-fast', waitMs: 400 },
    { kind: 'unknown' },
    { kind: 'unavailable' },
  ])('says what the holder said: %o', async said => {
    const { peers } = holders('worker-1', LIVE, { kind: 'answered', answer: said })
    expect(await crossingGive(() => peers, here(NO_CALL).give)(GIVE)).toEqual(said)
  })

  it('asks nobody when the call is here: any answer but no-call is the answer', async () => {
    for (const said of [
      { kind: 'accepted' },
      { kind: 'refused', why: 'source-off', detail: 'off' },
      { kind: 'too-fast', waitMs: 9 },
      { kind: 'unknown' },
      { kind: 'unavailable' },
    ] satisfies IntakeGiven[]) {
      const { peers, asked, looked } = holders('worker-1', LIVE)
      expect(await crossingGive(() => peers, here(said).give)(GIVE)).toEqual(said)
      expect([asked, looked]).toEqual([[], []])
    }
  })

  it('keeps no-call when this process holds no units of its own, holds the session itself, or nobody holds it', async () => {
    expect(await crossingGive(() => undefined, here(NO_CALL).give)(GIVE)).toEqual(NO_CALL)
    const mine = holders('worker-1', { owner: 'worker-1', live: true })
    expect(await crossingGive(() => mine.peers, here(NO_CALL).give)(GIVE)).toEqual(NO_CALL)
    const nobody = holders('worker-1', null)
    expect(await crossingGive(() => nobody.peers, here(NO_CALL).give)(GIVE)).toEqual(NO_CALL)
    expect([mine.asked, nobody.asked]).toEqual([[], []])
  })

  it('answers unavailable, not no-call, when who holds the session cannot be told or the holder fell', async () => {
    for (const holder of [undefined, 'throws', { owner: 'worker-2', live: false }] as const) {
      const { peers, asked } = holders('worker-1', holder)
      expect(await crossingGive(() => peers, here(NO_CALL).give)(GIVE)).toEqual({
        kind: 'unavailable',
      })
      expect(asked).toEqual([])
    }
  })

  it('answers unknown when the holder was asked and its answer did not come: the entry may be in', async () => {
    for (const answer of [
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
      { kind: 'failed', diagnostic: 'it threw' },
      'throws',
    ] as const) {
      const { peers } = holders('worker-1', LIVE, answer)
      expect(await crossingGive(() => peers, here(NO_CALL).give)(GIVE)).toEqual({ kind: 'unknown' })
    }
  })

  it('answers unknown to what is none of the answers Live gives', async () => {
    for (const answer of [
      null,
      'accepted',
      { kind: 'done' },
      { kind: 'too-fast' },
      { kind: 'refused', why: 'not-its-source', detail: 'x' },
      { kind: 'refused', why: 'no-call' },
    ]) {
      const { peers } = holders('worker-1', LIVE, { kind: 'answered', answer })
      expect(await crossingGive(() => peers, here(NO_CALL).give)(GIVE)).toEqual({ kind: 'unknown' })
    }
  })
})

describe('the worker that holds the call', () => {
  function answering(given: IntakeGiven) {
    const local = here(given)
    let topic = ''
    let by: ((asking: unknown) => Promise<unknown>) | undefined
    const peers: SessionHolders = {
      self: 'worker-2',
      holderOf: async () => null,
      ask: async () => ({ kind: 'unknown', diagnostic: 'not asked here' }),
      answer(named, answerer) {
        topic = named
        by = answerer
        return () => {
          by = undefined
        }
      },
    }
    const stop = answerGives(peers, local.give)
    return { local, stop, topic: () => topic, ask: (asking: unknown) => by?.(asking) }
  }

  it('answers on the topic the other side asks on, takes the entry as it came and says what Live said', async () => {
    const { local, topic, ask } = answering({ kind: 'too-fast', waitMs: 250 })
    expect(topic()).toBe(INTAKE_GIVE_TOPIC)
    expect(await ask({ ...GIVE, extra: 'dropped' })).toEqual({ kind: 'too-fast', waitMs: 250 })
    expect(local.taken).toEqual([GIVE])
  })

  it('takes nothing of an asking that names no tenant, session, source, member or request', async () => {
    const { local, ask } = answering({ kind: 'accepted' })
    for (const field of ['tenant', 'session', 'source', 'member', 'request'] as const)
      await expect(ask({ ...GIVE, [field]: '' })).rejects.toThrow(/live\.intake-give/u)
    await expect(ask(null)).rejects.toThrow(/live\.intake-give/u)
    expect(local.taken).toEqual([])
  })

  it('stops answering when it is told to', async () => {
    const { stop, ask } = answering({ kind: 'accepted' })
    stop()
    expect(await ask(GIVE)).toBeUndefined()
  })

  it('the two halves together: what one worker is handed, the other takes', async () => {
    const holder = here({ kind: 'accepted' })
    let by: ((asking: unknown) => Promise<unknown>) | undefined
    const peers = (self: string): SessionHolders => ({
      self,
      holderOf: async () => ({ owner: 'worker-2', live: true }),
      // What crosses is JSON: the asking is copied the way the link copies it.
      ask: async (_owner, _topic, asking) => ({
        kind: 'answered',
        answer: await by?.(JSON.parse(JSON.stringify(asking))),
      }),
      answer(_topic, answerer) {
        by = answerer
        return () => undefined
      },
    })
    answerGives(peers('worker-2'), holder.give)
    const given = await crossingGive(() => peers('worker-1'), here(NO_CALL).give)(GIVE)
    expect(given).toEqual({ kind: 'accepted' })
    expect(holder.taken).toEqual([GIVE])
  })
})
