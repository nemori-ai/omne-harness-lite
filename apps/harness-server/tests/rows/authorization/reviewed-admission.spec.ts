import type { ReviewAnswer, ReviewFact, ReviewSubject } from '@omne-harness/authorization'
import { writeJsonText } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import type { ToolPermissionDecision } from '../../../src/rows/authorization/current-tool-permission.ts'
import { reviewedBy, UNTOLD, whileServing } from '../../../src/rows/authorization/reviewing.ts'
import { VERDICT_RELEASE } from '../../support/permission-release.ts'
import { echoCall, toolsCall } from '../../entry/tool-call-support.ts'
import { evidence, gate, world, type Setup } from './admission-world.ts'

type Settled = Extract<ReviewAnswer, { kind: 'settled' }>['fact']
const record = { owner: 'reviewer', record: 'r1', revision: '1', digest: 'd' }
const came = (kind: 'pass' | 'hold' | 'to-person'): Settled => ({
  kind,
  record,
  said: `审过：${kind}`,
})
const settled = (fact: Settled): ReviewAnswer => ({ kind: 'settled', fact })

/** The permission of a session that chose to have its actions looked at: it asks for that once, and goes by what came of it. */
function reviewingWorld(review: NonNullable<Setup['review']> | null) {
  const facts: ReviewFact[] = []
  const made = world({
    review,
    decide(action): ToolPermissionDecision | undefined {
      if (action.definition.name !== 'ToyEcho') return undefined
      const { review: fact } = action
      if (fact === undefined) return { kind: 'review', evidence, gate }
      facts.push(fact)
      if (fact.kind === 'pass')
        return { kind: 'allow', evidence, release: VERDICT_RELEASE, notice: fact.said }
      if (fact.kind === 'hold')
        return { kind: 'deny', category: 'rule', reason: 'held-back', evidence, notice: fact.said }
      return {
        kind: 'ask',
        evidence,
        gate,
        ...(fact.kind === 'no-reviewer' ? {} : { because: fact.said }),
      }
    },
  })
  return made.then(w => ({ ...w, facts }))
}
const detailOf = (decision: { kind: string; card?: { detail?: unknown } }) =>
  JSON.parse(writeJsonText(decision.card!.detail as never)) as { because?: string }

describe('an action that is to be looked at before a person is asked', () => {
  it('waits while somebody looks, is woken when they are done, and is then judged by what came of it', async () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    let isDone = false
    const w = await reviewingWorld(async () =>
      isDone ? settled(came('pass')) : { kind: 'reviewing', settled: promise },
    )
    const call = echoCall(w.forward, {})
    const waiting = await w.admit('ToyEcho', call)
    expect(waiting).toMatchObject({ kind: 'unavailable', wake: expect.any(Promise) })
    isDone = true
    resolve()
    await (waiting as { wake: Promise<void> }).wake
    expect(await w.admit('ToyEcho', call)).toMatchObject({ kind: 'allow', notice: '审过：pass' })
    expect(w.facts).toEqual([came('pass')])
  })

  it('held back is refused, and the agent is told why', async () => {
    const w = await reviewingWorld(async () => settled(came('hold')))
    expect(await w.admit('ToyEcho', echoCall(w.forward, {}))).toMatchObject({
      kind: 'deny',
      reason: 'held-back',
      notice: '审过：hold',
    })
  })

  it('left to a person gets a card that says why it comes to them', async () => {
    const w = await reviewingWorld(async () => settled(came('to-person')))
    const decision = await w.admit('ToyEcho', echoCall(w.forward, {}))
    expect(decision.kind).toBe('need-decision')
    expect(detailOf(decision as never).because).toBe('审过：to-person')
  })

  it('is told as what it does, whoever carries it, under a name of its own for each raising', async () => {
    const subjects: ReviewSubject[] = []
    const w = await reviewingWorld(async subject => {
      subjects.push(subject)
      return settled(came('hold'))
    })
    const call = echoCall(w.forward, { text: 'x' })
    await w.admit('ToyEcho', call)
    await w.admit('ToyEcho', call)
    await w.admit('ToyEcho', call, { action: 'b' })
    await w.admit(
      'Tools',
      toolsCall(w.forward, { name: 'ToyEcho', command: 'info', arguments: {} }),
    )
    const [first, again, other, carried] = subjects
    expect(first).toMatchObject({
      tenant: w.forward.tenant,
      gate: { capability: gate.capabilityId, key: gate.enforcementKey },
      tool: 'ToyEcho',
      command: 'info',
      arguments: '{"text":"x"}',
      target: null,
      where: 'host',
    })
    expect(again).toEqual(first)
    expect(other).toEqual({ ...first, raising: '["e","p","b"]' })
    expect(carried).toMatchObject({ tool: 'ToyEcho', command: 'info', arguments: '{}' })
  })

  it.each([
    ['is away', null],
    ['throws', () => Promise.reject(new Error('gone'))],
    [
      'throws at once',
      () => {
        throw new Error('gone')
      },
    ],
    ['answers nothing', async () => undefined as never],
    [
      'answers in a shape nobody knows',
      async () => ({ kind: 'settled', fact: { kind: 'sure' } }) as never,
    ],
    [
      'answers that it passes, with no record of it',
      async () => ({ kind: 'settled', fact: { kind: 'pass', said: 'ok' } }) as never,
    ],
    ['says it is looking, with nothing to wait for', async () => ({ kind: 'reviewing' }) as never],
  ] as const)(
    'goes to the person where the one who looks %s: that is nobody having looked',
    async (_what, review) => {
      const w = await reviewingWorld(review)
      const decision = await w.admit('ToyEcho', echoCall(w.forward, {}))
      expect(decision.kind).toBe('need-decision')
      expect(w.facts).toMatchObject([{ kind: 'not-reviewed' }])
      expect(detailOf(decision as never).because).toContain('没审成')
    },
  )
})

describe('the one who looks', () => {
  const subject = {} as ReviewSubject
  const at = () => {
    const timers: { ms: number; fire: () => void; isLive: boolean }[] = []
    const after = (ms: number, fire: () => void) => {
      const timer = { ms, fire, isLive: true }
      timers.push(timer)
      return () => void (timer.isLive = false)
    }
    return { timers, time: { after } as never }
  }

  it('that does not answer in time has not reviewed, and no timer is left behind', async () => {
    const slow = at()
    const asked = reviewedBy({ review: () => new Promise(() => {}) }, subject, slow.time)
    slow.timers[0]!.fire()
    expect(await asked).toMatchObject({ kind: 'not-reviewed', why: 'time-ran-out' })
    const quick = at()
    await reviewedBy({ review: async () => settled(came('pass')) }, subject, quick.time)
    expect(quick.timers.map(({ isLive }) => isLive)).toEqual([false])
  })

  it('that breaks off while it looks wakes whoever waits all the same', async () => {
    const answer = await reviewedBy(
      { review: async () => ({ kind: 'reviewing', settled: Promise.reject(new Error('gone')) }) },
      subject,
      at().time,
    )
    if (answer.kind !== 'reviewing') throw new Error(answer.kind)
    await expect(answer.settled).resolves.toBeUndefined()
  })

  it('is still looking for whoever asks while the server stops, whatever comes back meanwhile', async () => {
    const asked: string[] = []
    const answerOf = (before: boolean, after: boolean) => {
      const stops = [before, after]
      return whileServing(
        () => stops.shift()!,
        async () => {
          asked.push(String(before))
          return UNTOLD
        },
      )
    }
    expect(await answerOf(true, true)).toMatchObject({ kind: 'reviewing' })
    expect(asked).toEqual([])
    expect(await answerOf(false, true)).toMatchObject({ kind: 'reviewing' })
    expect(await answerOf(false, false)).toBe(UNTOLD)
  })

  it('is told nothing of a call nobody can read, which is no review either', () => {
    expect(UNTOLD).toMatchObject({ kind: 'not-reviewed', why: 'call-not-readable' })
  })
})
