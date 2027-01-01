import { beforeEach, describe, expect, it } from 'vitest'
import type { AgainstAnswers, AgainstRequest, Recording } from '@omne-harness/long-run-contract'
import { createLongRuns } from '@omne-harness/long-run'
import { createWorld, LINE, type World } from '@omne-harness/long-run/testing'

const AGAINST = { type: 'choice', choice: 'W1' }
let world: World
let asked: AgainstRequest[]
let identities: string[]
let answer: (request: AgainstRequest) => Promise<AgainstAnswers | null>
beforeEach(() => {
  world = createWorld()
  asked = []
  identities = []
  answer = async ({ questions }) =>
    Object.fromEntries(Object.keys(questions).map(id => [id, AGAINST]))
})

async function opened() {
  const { longRuns } = createLongRuns({
    ...world.deps,
    holding: {
      line: 0.2,
      async ask(_caller, { identity, request }) {
        asked.push(request)
        identities.push(identity)
        return answer(request)
      },
    },
  })
  world.says('没叫动手别动手')
  await longRuns.open(world.caller, { session: LINE, operation: 'open', call: null, asks: [] })
  const record = async (operation: string, recording: Recording) => {
    const wrote = await longRuns.record(world.caller, { session: LINE, operation, recording })
    if (wrote.kind !== 'done') throw new Error(JSON.stringify(wrote))
    return wrote
  }
  return { longRuns, record }
}

describe('what an agent writes down as asked', () => {
  it('is held against all that was said, and the word it goes against comes back with it', async () => {
    const { record } = await opened()
    world.says('下一单')
    const { value } = await record('1', { words: 'new', asks: [{ says: '修第二单' }] })
    expect(value.against).toEqual([{ ask: 'R1', word: 'W1', says: '没叫动手别动手' }])
    expect(asked[0]?.state.said).toEqual({ W1: '没叫动手别动手', W2: '下一单' })
  })

  it('is held once: the same write again is told nothing of it', async () => {
    const { record } = await opened()
    await record('1', { words: 'new', asks: [{ says: '修' }] })
    const again = await record('1', { words: 'new', asks: [{ says: '修' }] })
    expect([again.recalled, again.value.against, asked.length]).toEqual([true, undefined, 1])
  })

  it('is held again in its new words, and only what was written just now', async () => {
    const { record } = await opened()
    await record('1', { words: 'new', asks: [{ says: '修' }, { says: '写日志' }] })
    world.says('算了，只看')
    await record('2', { words: 'new', changes: [{ ask: 'R1', says: '只看不修' }] })
    expect(Object.keys(asked[1]?.questions ?? {})).toEqual(['R1'])
  })

  it('is not held where it is a rule, or nothing is asked', async () => {
    const { record } = await opened()
    await record('1', { words: 'new', asks: [{ says: '先别动手', holds: true }] })
    world.says('好')
    await record('2', { words: 'new', aside: '不用做什么' })
    expect(asked).toEqual([])
  })

  it('stands as written where there is no answer, with nothing said of it', async () => {
    const { record } = await opened()
    answer = async () => null
    const silent = await record('1', { words: 'new', asks: [{ says: '修' }] })
    answer = async () => Promise.reject(new Error('away'))
    world.says('再来')
    const broken = await record('2', { words: 'new', asks: [{ says: '再修' }] })
    expect([silent, broken].map(({ value }) => 'against' in value)).toEqual([false, false])
    expect(broken.value.book.asks.map(({ says }) => says)).toEqual(['修', '再修'])
  })
})

describe('a change marked as looser', () => {
  const ONLY_LOOKS = { ask: 'R1', says: '只看第二单', looser: true } as const
  async function overdone() {
    const { longRuns, record } = await opened()
    world.says('下一单')
    await record('1', { words: 'new', asks: [{ says: '修第二单' }] })
    return { longRuns, record }
  }
  const saysOf = (wrote: Awaited<ReturnType<Awaited<ReturnType<typeof opened>>['record']>>) => [
    wrote.value.book.asks[0]?.says,
    wrote.value.lets.length,
  ]

  it('stands at once where what it changes went against their words: it comes back to them', async () => {
    const { record } = await overdone()
    expect(saysOf(await record('2', { words: ['W1'], changes: [ONLY_LOOKS] }))).toEqual([
      '只看第二单',
      0,
    ])
    world.says('先别动手')
    const again = { ...ONLY_LOOKS, says: '连看也先别看' }
    expect(saysOf(await record('3', { words: 'new', changes: [again] }))).toEqual([
      '连看也先别看',
      0,
    ])
  })

  it('is held before and after as two things to decide, so that neither gets the answer of the other', async () => {
    const { record } = await overdone()
    await record('2', { words: ['W1'], changes: [ONLY_LOOKS] })
    expect(identities).toEqual(['1', '2/before', '2'])
    expect(asked.slice(1).map(({ questions }) => questions['R1']?.instructions['written'])).toEqual(
      ['修第二单', '只看第二单'],
    )
  })

  it('stands at once where nobody attends, too', async () => {
    const { record } = await overdone()
    world.set.kind = 'unattended'
    expect(saysOf(await record('2', { words: ['W1'], changes: [ONLY_LOOKS] }))).toEqual([
      '只看第二单',
      0,
    ])
  })

  it('asks the person where it rests on no word of theirs, or what it changes kept to them, or there is no answer', async () => {
    const { record } = await overdone()
    const kept = ['修第二单', 1]
    expect(saysOf(await record('2', { words: [], changes: [ONLY_LOOKS] }))).toEqual(kept)
    answer = async ({ questions }) =>
      Object.fromEntries(Object.keys(questions).map(id => [id, { type: 'choice', choice: 'fits' }]))
    expect(saysOf(await record('3', { words: ['W1'], changes: [ONLY_LOOKS] }))).toEqual(kept)
    answer = async () => null
    expect(saysOf(await record('4', { words: ['W1'], changes: [ONLY_LOOKS] }))).toEqual(kept)
    answer = async () => Promise.reject(new Error('away'))
    expect(saysOf(await record('5', { words: ['W1'], changes: [ONLY_LOOKS] }))).toEqual(kept)
    const drop = await record('6', { words: ['W1'], drops: ['R1'] })
    expect([drop.value.book.asks[0]?.standing.kind, drop.value.lets.length]).toEqual(['open', 1])
  })

  it('may be a drop as well: what they said not to do is off the book at once', async () => {
    const { record } = await overdone()
    const wrote = await record('2', { words: ['W1'], drops: ['R1'] })
    expect([wrote.value.book.asks[0]?.standing.kind, wrote.value.lets]).toEqual(['dropped', []])
  })

  it('asks the person where it changes a rule', async () => {
    const { record } = await opened()
    await record('1', { words: 'new', asks: [{ says: '每单都要修', holds: true }] })
    expect(saysOf(await record('2', { words: ['W1'], changes: [ONLY_LOOKS] }))).toEqual([
      '每单都要修',
      1,
    ])
  })
})
