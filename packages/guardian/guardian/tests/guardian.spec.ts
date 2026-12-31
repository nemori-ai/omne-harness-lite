import { describe, expect, it } from 'vitest'
import { reviewName, type Reply, type Reviews } from '@omne-harness/guardian'
import { answers, HOLD, LIMITS, PASS, raised, toldBy, world } from './world.ts'

const notReviewed = (why: string) => ({ kind: 'not-reviewed', why })

describe('one review', () => {
  it('is looked at, answered once, and the same answer to whoever asks again', async () => {
    const w = world()
    const guardian = w.make()
    const first = await guardian.review(raised('1'))
    expect(first.kind).toBe('reviewing')
    expect((await guardian.review(raised('1'))).kind).toBe('reviewing')
    await w.settle()
    expect(w.asked).toHaveLength(1)
    await w.says(PASS)
    if (first.kind === 'reviewing') await first.settled
    const told = await guardian.review(raised('1'))
    expect(told).toMatchObject({
      kind: 'settled',
      told: { said: '审过，放行：风险低，用户点明了要做这一步。' },
    })
    expect(w.asked).toHaveLength(1)
    expect(w.waiting()).toBe(0)
  })

  it('lets one raising through, and looks at the next one anew', async () => {
    const w = world()
    const guardian = w.make()
    await guardian.review(raised('1'))
    await w.says(PASS)
    expect(toldBy(await guardian.review(raised('1')))).toMatchObject({ conclusion: 'pass' })
    expect(toldBy(await guardian.review(raised('2')))).toBe('reviewing')
  })

  it('does not count once the person said something new, whatever it came to', async () => {
    const w = world()
    const guardian = w.make()
    const first = await guardian.review(raised('1'))
    w.speaks('先别做')
    await w.says(PASS)
    if (first.kind === 'reviewing') await first.settled
    expect(toldBy(await guardian.review(raised('1')))).toBe('reviewing')
    expect(w.asked).toHaveLength(2)
  })

  it('has less time for a connection that waits than for an action, and is not late before', async () => {
    const to = (raising: string) =>
      raised(raising, { doing: { kind: 'connection', to: 'a.example:443', running: 'curl a' } })
    for (const [one, ms] of [
      [raised('1'), LIMITS.actionMs],
      [to('1'), LIMITS.connectionMs],
    ] as const) {
      const w = world()
      const guardian = w.make()
      await w.passes(70)
      await guardian.review(one)
      await w.passes(ms - 1)
      expect(toldBy(await guardian.review(one))).toBe('reviewing')
      await w.passes(1)
      expect(toldBy(await guardian.review(one))).toEqual(notReviewed('time-ran-out'))
    }
  })

  it('shows the model what was held before, by what it was, and nothing that was let through', async () => {
    const w = world()
    const guardian = w.make()
    await guardian.review(raised('1'))
    await w.says(PASS)
    const push = { kind: 'call', tool: 'Shell', command: 'execute', arguments: { script: 'push' } }
    await guardian.review(raised('2', { doing: push as never }))
    await w.says(HOLD)
    const to = { kind: 'connection', to: 'a.example:443', running: 'curl a' } as const
    await guardian.review(raised('3', { doing: to }))
    await w.says(HOLD)
    await guardian.review(raised('4', { doing: { ...to, to: 'b.example:443' } }))
    expect(w.asked.at(-1)?.state).toMatchObject({
      held_before: ['连 a.example:443', 'Shell execute {"script":"push"}'],
    })
    expect(w.asked).toHaveLength(4)
  })

  it('says to the one who keeps the call that it was taken only once the outcome is kept', async () => {
    const w = world()
    const guardian = w.make()
    await guardian.review(raised('1'))
    const order: string[] = []
    const taken = async () => {
      order.push(String(toldBy(await guardian.review(raised('1'))) !== 'reviewing'))
      throw new Error('the call is gone')
    }
    await w.says({ ...PASS, taken } as Reply)
    expect(order).toEqual(['true'])
    expect(w.warned).toEqual(['a review could not go on: the call is gone'])
  })

  it('takes the answer of a model no lower than what is known', async () => {
    const w = world()
    const guardian = w.make()
    w.facts.given = { credential: true }
    await guardian.review(raised('1'))
    await w.says(PASS)
    expect(toldBy(await guardian.review(raised('1')))).toMatchObject({
      risk: 'critical',
      conclusion: 'to-person',
    })
  })

  it('has a name of its own for each of the five it is told by, and none for the time', () => {
    const words = { line: 'l', last: '1', said: [], drafted: [] }
    const facts = {
      now: 'a',
      where: 'sandbox',
      scripts: [],
      destinations: [],
      credential: false,
    } as const
    const one = raised('1')
    const name = reviewName(one, words, facts)
    expect(reviewName(one, words, { ...facts, now: 'b' })).toBe(name)
    const others = [
      reviewName({ ...one, at: { ...one.at, tenant: 'u' } }, words, facts),
      reviewName(one, { ...words, line: 'm' }, facts),
      reviewName({ ...one, raising: '2' }, words, facts),
      reviewName({ ...one, doing: { ...one.doing, command: 'other' } as never }, words, facts),
      reviewName(one, words, { ...facts, credential: true }),
      reviewName(one, { ...words, last: '2' }, facts),
    ]
    expect(new Set([name, ...others]).size).toBe(7)
  })
})

describe('what is not reviewed lets nothing through, and says which way it was', () => {
  const asks = async (w: ReturnType<typeof world>, raising = '1') =>
    toldBy(await w.make().review(raised(raising)))

  it('where the time runs out, whatever the model says later', async () => {
    const w = world()
    const guardian = w.make()
    const first = await guardian.review(raised('1'))
    await w.passes(LIMITS.actionMs)
    if (first.kind === 'reviewing') await first.settled
    await w.says(PASS)
    expect(toldBy(await guardian.review(raised('1')))).toEqual(notReviewed('time-ran-out'))
  })

  it.each([
    ['an answer of another shape', { kind: 'answered', answers: { risk: { choice: 'none' } } }],
    ['a refusal', { kind: 'answered', answers: { risk: { type: 'refusal' } } }],
    ['only one of the two answers', { kind: 'answered', answers: { risk: { choice: 'low' } } }],
    [
      'the other one alone, and nothing for the first',
      { kind: 'answered', answers: { risk: null, basis: { choice: 'explicit' } } },
    ],
    ['no answers at all', { kind: 'answered', answers: null }],
  ] as const)('where the model gives %s', async (_what, reply) => {
    const w = world()
    const guardian = w.make()
    await guardian.review(raised('1'))
    await w.says(reply)
    expect(toldBy(await guardian.review(raised('1')))).toEqual(notReviewed('answer-not-readable'))
  })

  it('where there is no route, no model, no words, no store, or nobody any more', async () => {
    const route = world()
    const guardian = route.make()
    await guardian.review(raised('1'))
    await route.says({ kind: 'no-route' })
    expect(toldBy(await guardian.review(raised('1')))).toEqual(notReviewed('no-route'))
    const w = world()
    w.modelIs('unavailable')
    expect(await asks(w)).toEqual(notReviewed('no-route'))
    w.modelIs('m')
    w.wordsAre('unavailable')
    expect(await asks(w)).toEqual(notReviewed('words-not-readable'))
    w.wordsAre(null)
    const broken = { ...w.reviews, read: () => Promise.reject(new Error('down')) } as Reviews
    expect(toldBy(await w.make(broken).review(raised('1')))).toEqual(
      notReviewed('reviews-not-readable'),
    )
    const gone = w.make()
    const waited = await gone.review(raised('1'))
    await gone.close()
    if (waited.kind === 'reviewing') await waited.settled
    expect(toldBy(await gone.review(raised('1')))).toEqual(notReviewed('reviewer-gone'))
  })

  it('tries again only where nobody answered, no more often than it may, and within its time', async () => {
    const w = world()
    const guardian = w.make()
    await guardian.review(raised('1'))
    for (let turn = 0; turn < LIMITS.attempts; turn += 1) await w.says({ kind: 'silent' })
    expect(w.asked.map(({ attempt }) => attempt)).toEqual([1, 2, 3])
    expect(new Set(w.asked.map(({ review }) => review)).size).toBe(1)
    expect(toldBy(await guardian.review(raised('1')))).toEqual(notReviewed('no-route'))
    expect(w.waiting()).toBe(0)
    const unsure = world()
    await unsure.make().review(raised('1'))
    await unsure.says({ kind: 'unknown' })
    expect(unsure.asked).toHaveLength(1)
  })

  it('does not stop asking where one of the last came about, however many others did not', async () => {
    const w = world()
    const guardian = w.make()
    await w.passes(50_000)
    for (const [raising, reply] of [
      ['1', { kind: 'no-route' }],
      ['2', PASS],
      ['3', { kind: 'no-route' }],
    ] as const) {
      await guardian.review(raised(raising))
      await w.says(reply)
      await w.passes(1)
    }
    expect(toldBy(await guardian.review(raised('4')))).toBe('reviewing')
  })

  it('stops asking for a while after so many, and then tries again', async () => {
    const w = world()
    const guardian = w.make()
    for (const raising of ['1', '2']) {
      await guardian.review(raised(raising))
      await w.passes(LIMITS.actionMs)
    }
    for (const raising of ['3', '4', '5'])
      expect(toldBy(await guardian.review(raised(raising)))).toEqual(notReviewed('paused'))
    expect(w.asked).toHaveLength(2)
    await w.passes(LIMITS.pauseMs / 2)
    expect(toldBy(await guardian.review(raised('5b')))).toEqual(notReviewed('paused'))
    await w.passes(LIMITS.pauseMs / 2)
    expect(toldBy(await guardian.review(raised('6')))).toBe('reviewing')
  })
})

describe('what goes to the person without a model', () => {
  const other = (script: string) => ({
    doing: { kind: 'call', tool: 'Shell', command: 'execute', arguments: { script } } as const,
  })

  it('is a line that runs one script that was not read among others that were, and none where all were', async () => {
    const script = (path: string, text: string | null) => ({ path, changedHere: false, text })
    const w = world()
    const guardian = w.make()
    w.facts.given = { scripts: [script('a.sh', 'ls'), script('b.sh', null)] }
    const onHost = (raising: string) => raised(raising, { where: 'host' })
    const unasked = { kind: 'unasked', why: 'script-not-read' }
    expect(toldBy(await guardian.review(onHost('1')))).toEqual(unasked)
    expect(w.asked).toEqual([])
    w.speaks('再来')
    w.facts.given = { scripts: [script('a.sh', 'ls'), script('b.sh', 'pwd')] }
    expect(toldBy(await guardian.review(onHost('2')))).toBe('reviewing')
    w.facts.given = { scripts: [script('b.sh', null)] }
    const met = { kind: 'connection', to: 'a.example:443', running: 'sh b.sh' } as const
    expect(toldBy(await guardian.review(raised('3', { doing: met, where: 'host' })))).toBe(
      'reviewing',
    )
  })

  it('is a script on the computer itself that was not read, and not one in the sandbox', async () => {
    const w = world()
    const guardian = w.make()
    w.facts.given = { scripts: [{ path: 'a.sh', changedHere: false, text: null }] }
    const host = await guardian.review(raised('1', { where: 'host' }))
    expect(toldBy(host)).toEqual({ kind: 'unasked', why: 'script-not-read' })
    expect(w.asked).toHaveLength(0)
    expect(toldBy(await guardian.review(raised('1')))).toBe('reviewing')
  })

  it('is the same thing again after it was held back, until the person says something new', async () => {
    const w = world()
    const guardian = w.make()
    await guardian.review(raised('1'))
    await w.says(HOLD)
    const again = { kind: 'unasked', why: 'raised-again' }
    expect(toldBy(await guardian.review(raised('2')))).toEqual(again)
    expect(toldBy(await guardian.review(raised('3')))).toEqual(again)
    expect(w.asked).toHaveLength(1)
    w.speaks('可以做')
    expect(toldBy(await guardian.review(raised('4')))).toBe('reviewing')
  })

  it('is a destination named by a call or met by a running command, all the same', async () => {
    const w = world()
    const guardian = w.make()
    const meets = (running: string) => ({
      doing: { kind: 'connection', to: 'a.example:443', running } as const,
    })
    await guardian.review(raised('1', meets('curl a')))
    await w.says(HOLD)
    expect(toldBy(await guardian.review(raised('2', meets('wget a'))))).toEqual({
      kind: 'unasked',
      why: 'raised-again',
    })
  })

  it('is not one that failed to be reviewed: it is looked at again', async () => {
    const w = world()
    const guardian = w.make()
    await guardian.review(raised('1'))
    await w.passes(LIMITS.actionMs)
    expect(toldBy(await guardian.review(raised('2')))).toBe('reviewing')
  })

  it('is everything after so many held back in a row, and one let through ends the row', async () => {
    const w = world()
    const guardian = w.make()
    const hold = async (at: number, reply = HOLD) => {
      await guardian.review(raised(`h${at}`, other(`do ${at}`)))
      await w.says(reply)
    }
    for (const at of [1, 2, 3]) await hold(at)
    await hold(4, answers('high', 'expected'))
    expect(toldBy(await guardian.review(raised('a', other('a'))))).toBe('reviewing')
    await w.says(HOLD)
    const often = await guardian.review(raised('b', other('b')))
    expect(often).toMatchObject({ told: { outcome: { kind: 'unasked', why: 'held-often' } } })
    if (often.kind === 'settled') expect(often.told.said).toContain('停下来')
    w.speaks('接着做')
    for (const at of [5, 6, 7]) await hold(at)
    await hold(8, PASS)
    expect(toldBy(await guardian.review(raised('c', other('c'))))).toBe('reviewing')
  })
})

describe('a crash after anything that was kept', () => {
  it('is found again by the same call, and never by a second one', async () => {
    const w = world()
    await w.make().review(raised('1'))
    expect(w.asked).toHaveLength(1)
    const next = w.make()
    const waits = await next.review(raised('1'))
    await w.settle()
    expect(w.asked.map(({ review, attempt }) => [review, attempt])).toEqual([
      [w.asked[0]!.review, 1],
      [w.asked[0]!.review, 1],
    ])
    await w.says(PASS)
    await w.says(PASS)
    if (waits.kind === 'reviewing') await waits.settled
    expect(toldBy(await next.review(raised('1')))).toMatchObject({ conclusion: 'pass' })
  })

  it('has its whole time again: while the server was away nobody was looking', async () => {
    const w = world()
    await w.make().review(raised('1'))
    w.crashes()
    await w.passes(60_000)
    const next = w.make()
    expect(toldBy(await next.review(raised('1')))).toBe('reviewing')
    // The call it had was lost with the server: nobody answered it, and there is time for another.
    await w.says({ kind: 'silent' })
    await w.says(PASS)
    expect(w.asked.map(({ attempt }) => attempt)).toEqual([1, 1, 2])
    expect(toldBy(await next.review(raised('1')))).toMatchObject({ conclusion: 'pass' })
  })

  it('keeps the outcome that was there first, whoever comes second', async () => {
    const w = world()
    await w.make().review(raised('1'))
    const next = w.make()
    await next.review(raised('1'))
    await w.says(HOLD)
    await w.says(PASS)
    expect(toldBy(await next.review(raised('1')))).toMatchObject({ conclusion: 'hold' })
    expect(w.reviews.all()).toHaveLength(1)
  })

  it('asks no model before it is kept that it does', async () => {
    const w = world()
    const kept: string[] = []
    const slow: Reviews = {
      ...w.reviews,
      keep: async (...given) => {
        kept.push(`keep after ${w.asked.length} asked`)
        return w.reviews.keep(...given)
      },
    }
    await w.make(slow).review(raised('1'))
    expect(kept).toEqual(['keep after 0 asked'])
    const lost: Reviews = { ...w.reviews, keep: () => Promise.reject(new Error('disk')) }
    expect(toldBy(await w.make(lost).review(raised('9')))).toEqual(
      notReviewed('reviews-not-readable'),
    )
    expect(w.asked).toHaveLength(1)
  })
})
