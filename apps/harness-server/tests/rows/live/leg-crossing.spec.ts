// The call of a front reaches the leg of its device in whatever worker holds the session the call is with.
import type { LegCalls } from '@omne-harness/live-adapters'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { createBody, type BodyPeers, type Locality } from '../../../src/locality/index.ts'
import { crossingLegs, HANDSHAKE_TOPIC } from '../../../src/rows/live/leg-crossing.ts'

const LEG = { tenant: 'tenant-text', session: 'ses_1', leg: 'leg-1' }
const CALL = { leg: LEG, tenant: LEG.tenant, call: 'c1' }
const DONE = { kind: 'done', leg: { leg: LEG, state: 'connected' } }

function legs(known: boolean) {
  const asked: unknown[] = []
  const answer = async (input: unknown) => {
    asked.push(input)
    return known ? DONE : { kind: 'unavailable' }
  }
  const calls = { take: answer, answer, notOpened: answer, closed: answer } as unknown as LegCalls
  return { calls, asked }
}

/** Two workers over one table of who answers what; the second holds the session, as far as `live` says. */
function workers(live = true) {
  const answers = new Map<string, (raw: unknown) => Promise<unknown>>()
  const looked: string[] = []
  const peersOf = (self: string): BodyPeers => ({
    self,
    async holderOf(unit) {
      looked.push(unit.transactionDomain)
      return { owner: 'worker-2', live }
    },
    async ask(owner, topic, asking): Promise<AskAnswer> {
      const by = answers.get(`${owner}/${topic}`)
      if (by === undefined) return { kind: 'unknown', diagnostic: 'nobody answers' }
      return { kind: 'answered', answer: await by(JSON.parse(JSON.stringify(asking))) }
    },
    answer(topic, by) {
      answers.set(`${self}/${topic}`, by)
      return () => answers.delete(`${self}/${topic}`)
    },
  })
  const localityOf = (self: string) => {
    const peers = peersOf(self)
    const body: Locality['body'] = (topic, of, here) =>
      createBody(() => peers, new Set(), topic, of, here)
    return { body } as Locality
  }
  return { first: localityOf('worker-1'), second: localityOf('worker-2'), looked, answers }
}

describe('the legs as the front of a call reaches them', () => {
  it.each(['take', 'answer', 'notOpened', 'closed'] as const)(
    '%s goes to the worker that holds the session when the leg is not here, and comes back as it answered',
    async op => {
      const { first, second, looked } = workers()
      const [here, there] = [legs(false), legs(true)]
      crossingLegs(second, there.calls)
      expect(await crossingLegs(first, here.calls)[op](CALL as never)).toEqual(DONE)
      expect([here.asked, there.asked]).toEqual([[CALL], [CALL]])
      expect(looked).toEqual([sessionDomainOf(LEG.tenant, LEG.session)])
    },
  )

  it('asks nobody for a leg that is here', async () => {
    const { first, looked } = workers()
    expect(await crossingLegs(first, legs(true).calls).take(CALL)).toEqual(DONE)
    expect(looked).toEqual([])
  })

  it('is unavailable, not ended, when no worker knows the leg, its holder is down, or gave no answer', async () => {
    const strangers = workers()
    crossingLegs(strangers.second, legs(false).calls)
    for (const { first } of [strangers, workers(false), workers()])
      expect(await crossingLegs(first, legs(false).calls).take(CALL)).toEqual({
        kind: 'unavailable',
      })
  })

  it('refuses an ask that names no operation or no leg, and answers nobody once it is withdrawn', async () => {
    const { second, answers } = workers()
    const { calls, asked } = legs(true)
    const crossing = crossingLegs(second, calls)
    const answer = answers.get(`worker-2/${HANDSHAKE_TOPIC}`)!
    await expect(answer({ op: 'lose', input: CALL })).rejects.toThrow('malformed')
    await expect(answer({ op: 'take', input: { leg: { leg: 'x' } } })).rejects.toThrow('malformed')
    expect(asked).toEqual([])
    crossing.withdraw()
    expect(answers.size).toBe(0)
  })
})
