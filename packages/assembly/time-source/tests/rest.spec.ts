import { describe, expect, it } from 'vitest'
import { rested, type Next } from '../src/index.ts'
import { simulatedTime } from '../src/simulated.ts'

const RETRY = { retryMs: 100, retryCapMs: 400 }
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
}

/** A round the test answers by hand: each call waits for its answer. */
function handRounds() {
  const calls: { key: string; answer(next: Next): void; fail(): void }[] = []
  const round = (key: string): Promise<Next> =>
    new Promise((resolve, reject) => {
      calls.push({ key, answer: resolve, fail: () => reject(new Error('failed')) })
    })
  return { calls, round }
}

describe('rested', () => {
  it('runs nothing till it is woken, and a round that answers rest leaves no wait behind', async () => {
    const time = simulatedTime()
    const { calls, round } = handRounds()
    const loop = rested(time.source, round, RETRY)
    time.advance(10_000)
    expect(calls).toHaveLength(0)
    loop.wake('a')
    expect(calls.map(each => each.key)).toEqual(['a'])
    calls[0]?.answer('rest')
    await settle()
    expect(time.pending()).toBe(0)
    time.advance(1_000_000)
    expect(calls).toHaveLength(1)
  })

  it('comes at the instant a round names, and after the wait a round names', async () => {
    const time = simulatedTime({ wall: 1_000 })
    const { calls, round } = handRounds()
    const loop = rested(time.source, round, RETRY)
    loop.wake('a')
    calls[0]?.answer({ at: 1_500 })
    await settle()
    time.advance(499)
    expect(calls).toHaveLength(1)
    time.advance(1)
    expect(calls).toHaveLength(2)
    calls[1]?.answer({ after: 30 })
    await settle()
    time.advance(30)
    expect(calls).toHaveLength(3)
  })

  it('does the round once more for the wakes that arrive while it runs, whatever it answered', async () => {
    const time = simulatedTime()
    const { calls, round } = handRounds()
    const loop = rested(time.source, round, RETRY)
    loop.wake('a')
    loop.wake('a')
    loop.wake('a')
    expect(calls).toHaveLength(1)
    calls[0]?.answer('rest')
    await settle()
    expect(calls).toHaveLength(2)
    calls[1]?.answer('rest')
    await settle()
    expect(calls).toHaveLength(2)
    expect(time.pending()).toBe(0)
  })

  it('starts a round at once when woken while it waits, and the wait it held fires nothing', async () => {
    const time = simulatedTime()
    const { calls, round } = handRounds()
    const loop = rested(time.source, round, RETRY)
    loop.wake('a')
    calls[0]?.answer({ after: 1_000 })
    await settle()
    loop.wake('a')
    expect(calls).toHaveLength(2)
    expect(time.pending()).toBe(0)
    calls[1]?.answer('rest')
    await settle()
    time.advance(5_000)
    expect(calls).toHaveLength(2)
  })

  it('tries a round that threw again after a wait that doubles up to the cap, and starts over once one succeeds', async () => {
    const time = simulatedTime()
    const { calls, round } = handRounds()
    const loop = rested(time.source, round, RETRY)
    loop.wake('a')
    const waits: number[] = []
    for (let attempt = 0; attempt < 5; attempt += 1) {
      calls.at(-1)?.fail()
      await settle()
      const before = time.source.elapsed()
      time.next()
      waits.push(time.source.elapsed() - before)
    }
    expect(waits).toEqual([100, 200, 400, 400, 400])
    calls.at(-1)?.answer({ after: 1 })
    await settle()
    time.advance(1)
    calls.at(-1)?.fail()
    await settle()
    const before = time.source.elapsed()
    time.next()
    expect(time.source.elapsed() - before).toBe(100)
  })

  it('keeps one loop per key', async () => {
    const time = simulatedTime()
    const { calls, round } = handRounds()
    const loop = rested(time.source, round, RETRY)
    loop.wake('a')
    loop.wake('b')
    loop.wake('a')
    expect(calls.map(each => each.key)).toEqual(['a', 'b'])
    calls[1]?.answer('rest')
    await settle()
    expect(calls.map(each => each.key)).toEqual(['a', 'b'])
    calls[0]?.answer('rest')
    await settle()
    expect(calls.map(each => each.key)).toEqual(['a', 'b', 'a'])
  })

  it('takes a round that throws before it returns a promise as a failed round', async () => {
    const time = simulatedTime()
    let calls = 0
    const loop = rested<string>(
      time.source,
      () => {
        calls += 1
        throw new Error('thrown at once')
      },
      RETRY,
    )
    loop.wake('a')
    await settle()
    expect(time.pending()).toBe(1)
    time.advance(100)
    expect(calls).toBe(2)
    loop.stop()
  })

  it('withdraws its waits when stopped and starts nothing afterwards', async () => {
    const time = simulatedTime()
    const { calls, round } = handRounds()
    const loop = rested(time.source, round, RETRY)
    loop.wake('a')
    loop.wake('b')
    calls[0]?.answer({ after: 50 })
    await settle()
    loop.wake('b')
    loop.stop()
    expect(time.pending()).toBe(0)
    calls[1]?.answer({ after: 50 })
    await settle()
    loop.wake('a')
    time.advance(1_000)
    expect(calls).toHaveLength(2)
    expect(time.pending()).toBe(0)
  })
})

function prng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** The domain of the model RestAndWake: work is saved by a commit (with a wake) or comes due at an instant (no wake); a round serves what it read, fails, or sees what is due later. */
async function play(seed: number, steps: number): Promise<void> {
  const random = prng(seed)
  const pick = (below: number): number => Math.floor(random() * below)
  const time = simulatedTime({ wall: 0 })
  let made = 0
  let done = 0
  let dueAt: number | null = null
  let failsLeft = 3
  let rounds = 0
  const comes = (): void => {
    if (dueAt !== null && time.source.now() >= dueAt) {
      dueAt = null
      made += 1
    }
  }
  const loop = rested<string>(
    time.source,
    async () => {
      rounds += 1
      comes()
      const seen = made
      await Promise.resolve()
      if (done < seen && failsLeft > 0 && pick(4) === 0) {
        failsLeft -= 1
        throw new Error('the work failed')
      }
      done = Math.max(done, seen)
      return dueAt === null ? 'rest' : { at: dueAt }
    },
    { retryMs: 10, retryCapMs: 40 },
  )
  loop.wake('k')
  for (let step = 0; step < steps; step += 1) {
    const choice = pick(4)
    if (choice === 0) {
      made += 1
      loop.wake('k')
    } else if (choice === 1 && dueAt === null) {
      dueAt = time.source.now() + 1 + pick(50)
      loop.wake('k')
    } else if (choice === 2) time.advance(pick(30))
    else await settle()
  }
  for (let turn = 0; turn < 200; turn += 1) {
    await settle()
    if (time.pending() === 0) break
    time.next()
  }
  expect({ seed, served: done === made, later: dueAt, waits: time.pending() }).toEqual({
    seed,
    served: true,
    later: null,
    waits: 0,
  })
  const quiet = rounds
  time.advance(1_000_000)
  await settle()
  expect({ seed, rounds }).toEqual({ seed, rounds: quiet })
}

describe('rested against the model of rest and wake', () => {
  it('serves every piece of work saved and ends at rest, over random interleavings', async () => {
    for (let seed = 1; seed <= 300; seed += 1) await play(seed, 40)
  })
})
