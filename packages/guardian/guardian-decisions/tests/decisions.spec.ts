import { describe, expect, it } from 'vitest'
import type { ModelCallId, ResultVersion } from '@omne-harness/model-contract'
import { GUARDIAN_DECISIONS_CONSUMER, verifyReviewHandoff } from '../src/index.ts'
import { ANSWERS, ask, PRINCIPAL, sealed, TENANT, world } from './world.ts'

const answered = (answers: unknown) => ({
  kind: 'answered',
  answers,
  taken: expect.any(Function) as unknown,
})
const failedWith = (upstreamStatus: string) =>
  ({
    kind: 'failed',
    fault: { cause: 'upstream-unavailable', diagnostic: `http-${upstreamStatus}`, upstreamStatus },
  }) as const
const count = (w: ReturnType<typeof world>, step: string) => w.log.filter(at => at === step).length

describe('the decision call of a review', () => {
  it('is prepared for the model it names and admitted under identities derived from the review', async () => {
    const w = world()
    expect(await w.put()).toEqual(answered(ANSWERS))
    expect(w.log).toEqual(['inspect', 'prepare', 'admit', 'inspect', 'beginRead', 'closeRead'])
    expect(w.prepared[0]).toMatchObject({
      principal: PRINCIPAL,
      model: 'typesafe/jev-1.16',
      ask: { state: ask().state, questions: ask().questions },
      source: { owner: GUARDIAN_DECISIONS_CONSUMER, name: 'review-request', revision: '1' },
    })
    const [id] = [...w.calls.keys()]
    const key = id?.slice('mcall_guardian_'.length)
    expect(key).toMatch(/^[0-9a-f]{40}$/u)
    expect(w.operations).toEqual([`mop_guardian_${key}_admit`])
    expect(w.closed).toEqual([{ call: id, read: 'read-1' }])
    expect(w.only().consumer).toEqual({
      owner: GUARDIAN_DECISIONS_CONSUMER,
      work: 'session-1',
      position: 'review-1/1',
      purpose: 'review',
    })
  })

  it('is let go only once the outcome was kept: until then the same answer is read again', async () => {
    const w = world()
    await w.put()
    const reply = await w.put()
    expect(reply).toEqual(answered(ANSWERS))
    expect(count(w, 'admit')).toBe(1)
    expect(new Set(w.reads).size).toBe(2)
    expect(w.only().acknowledged).toEqual([])
    if (reply.kind === 'answered') await reply.taken?.()
    const [given] = w.only().acknowledged
    const consumer = {
      owner: GUARDIAN_DECISIONS_CONSUMER,
      work: 'session-1',
      position: 'review-1/1',
      purpose: 'review',
    }
    const call = [...w.calls.keys()][0] as ModelCallId
    const evidence = given?.evidence as Parameters<typeof verifyReviewHandoff>[0]['evidence']
    const handed = { call, result: 'v1' as ResultVersion, consumer, evidence }
    expect(verifyReviewHandoff(handed)).toEqual(evidence.completion)
    const others = [
      { ...handed, result: 'v2' as ResultVersion },
      { ...handed, call: `${call.slice(0, -1)}_` as ModelCallId },
      { ...handed, consumer: { ...consumer, owner: '@omne-harness/agent' } },
      { ...handed, evidence: { ...evidence, kind: 'retained' } },
      { ...handed, evidence: { kind: 'processed' } },
    ]
    for (const other of others) expect(verifyReviewHandoff(other)).toBeNull()
  })

  it('is another call for another try, another review and another tenant or session it is read under', async () => {
    const w = world()
    await w.put()
    await w.put(ask({ attempt: 2 }))
    await w.put(ask({ review: 'review-2' }))
    expect(w.calls.size).toBe(3)
  })

  it('is looked at again and again until it settles', async () => {
    const w = world()
    w.state.next.looks = 3
    expect(await w.put()).toEqual(answered(ANSWERS))
    expect(w.state.time).toBe(40)
    expect(w.log).not.toContain('cancel')
  })

  it('out of time while it runs is told to stop, and nobody knows how it ended', async () => {
    const w = world()
    w.state.next.looks = null
    expect(await w.put()).toEqual({ kind: 'unknown' })
    expect(w.only().cancelled).toBe(true)
    expect(w.operations.at(-1)).toMatch(/^mop_guardian_[0-9a-f]{40}_cancel$/u)
    expect(w.log).not.toContain('beginRead')
  })

  it('that Model has no room for is offered again until it is taken, and is silent where it never was', async () => {
    const w = world()
    w.state.full = 2
    expect(await w.put()).toEqual(answered(ANSWERS))
    expect(count(w, 'admit')).toBe(3)
    const never = world()
    never.state.full = Number.POSITIVE_INFINITY
    expect(await never.put()).toEqual({ kind: 'silent' })
    expect(never.log).not.toContain('cancel')
    const unprepared = world()
    unprepared.state.preparationAway = true
    expect(await unprepared.put()).toEqual({ kind: 'silent' })
    expect(unprepared.calls.size).toBe(0)
  })

  it('that Model refuses has no route, and is offered once', async () => {
    const w = world()
    w.state.refuse = 'denied'
    expect(await w.put()).toEqual({ kind: 'no-route' })
    expect(count(w, 'admit')).toBe(1)
  })
})

describe('how a decision call ended', () => {
  it('failed: silent, but no route where the gateway found none; let go at once either way', async () => {
    for (const [status, kind] of [
      ['503', 'silent'],
      ['429', 'silent'],
      ['404', 'no-route'],
    ] as const) {
      const w = world()
      w.state.next.termination = failedWith(status)
      expect(await w.put()).toEqual({ kind })
      expect(w.log).not.toContain('beginRead')
      expect(w.only().acknowledged).toHaveLength(1)
    }
  })

  it('answered in several pages: read in order; without a whole decision block the answers are null', async () => {
    const pagesOf = (more: number) => [...Array.from({ length: more }, () => []), sealed(ANSWERS)]
    const answersFor = async (change: (w: ReturnType<typeof world>) => void) => {
      const w = world()
      change(w)
      return w.put()
    }
    const whole = await answersFor(w => (w.state.next.pages = pagesOf(63)))
    expect(whole).toEqual(answered(ANSWERS))
    const tooLong = await answersFor(w => (w.state.next.pages = pagesOf(64)))
    expect(tooLong).toEqual(answered(null))
    const cut = await answersFor(w => {
      w.state.next.pages = pagesOf(1)
      w.state.endsAt = 1
    })
    expect(cut).toEqual(answered(null))
    const shut = await answersFor(w => w.state.fail.add('beginRead'))
    expect(shut).toEqual(answered(null))
    const odd = await answersFor(
      w => (w.state.next.pages = [[{ kind: 'partial', content: 'text', value: '{}', trims: [] }]]),
    )
    expect(odd).toEqual(answered(null))
  })
})

describe('what it stands on', () => {
  it('asks nothing while Model is away, for no tenant, or as nobody', async () => {
    const away = world()
    away.state.modelAway = true
    expect(await away.put()).toEqual({ kind: 'silent' })
    const w = world()
    const at = { tenant: 'not-a-tenant', session: 'session-1' }
    expect(await w.put(ask({ at }))).toEqual({ kind: 'silent' })
    expect(await w.put(ask({ at: { tenant: TENANT, session: 'nobody' } }))).toEqual({
      kind: 'silent',
    })
    expect([...away.log, ...w.log]).toEqual([])
  })

  it('does not know, and admits nothing, where Model cannot say whether it has the call', async () => {
    const w = world()
    w.state.fail.add('inspect')
    expect(await w.put()).toEqual({ kind: 'unknown' })
    expect(w.calls.size).toBe(0)
  })
})
