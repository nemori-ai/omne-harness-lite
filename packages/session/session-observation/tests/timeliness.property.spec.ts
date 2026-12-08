import fc from 'fast-check'
import { expect, it } from 'vitest'
import { DEFAULT_OBSERVATION_REFRESH_POLICY } from '../src/index.ts'
import { play, streamOf, type Turn } from './timeline.ts'

const {
  pendingInterval: SHORT,
  pendingWindow: WINDOW,
  interval: REFRESH,
  backoff: BACKOFF,
} = DEFAULT_OBSERVATION_REFRESH_POLICY

type Gaps = Readonly<{
  idle: number
  toBound: number
  toAccept: number
  toPublish: number
  length: number
}>

const gaps: fc.Arbitrary<Gaps> = fc.record({
  idle: fc.integer({ min: 0, max: 120_000 }),
  toBound: fc.integer({ min: 10, max: 5_000 }),
  toAccept: fc.integer({ min: 0, max: 2_000 }),
  toPublish: fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: 0, max: 3_000 }) },
    { weight: 1, arbitrary: fc.integer({ min: 0, max: 45_000 }) },
  ),
  length: fc.integer({ min: SHORT + 50, max: 20_000 }),
})

function turnsOf(plan: readonly Gaps[]): Turn[] {
  const turns: Turn[] = []
  let free = 0
  for (const [n, gap] of plan.entries()) {
    const input = free + gap.idle
    const bound = input + gap.toBound
    const accept = bound + gap.toAccept
    const publish = accept + gap.toPublish
    const end = publish + gap.length
    turns.push({ name: `t-${String(n)}`, input, bound, accept, publish, end })
    free = end + 30
  }
  return turns
}

const inWindow = (turn: Turn): boolean => turn.publish - turn.bound < WINDOW

// The looks of the refresh that come before a span is over: each wait is the one before times the backoff.
function refreshLooks(span: number): number {
  let looks = 0
  let wait = REFRESH
  for (let at = wait; at < span; at += wait) {
    looks += 1
    wait *= BACKOFF
  }
  return looks
}

it('及时: a stream published within the window of its main call is subscribed within the short interval', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(gaps, { minLength: 1, maxLength: 3 }), async plan => {
      const turns = turnsOf(plan)
      const told = await play(turns, (turns.at(-1)?.end ?? 0) + 1_000)
      for (const turn of turns.filter(inWindow)) {
        const subscribed = told.subscriptions.find(each => each.ref === streamOf(turn))
        expect(subscribed, turn.name).toBeDefined()
        expect((subscribed?.at ?? Infinity) - turn.publish).toBeLessThanOrEqual(SHORT)
      }
    }),
    { numRuns: 60 },
  )
})

it('有界: before its stream is there a main call is asked for at most once per short interval within the window, and once per look of the backed-off refresh after it', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(gaps, { minLength: 1, maxLength: 3 }), async plan => {
      const turns = turnsOf(plan)
      const told = await play(turns, (turns.at(-1)?.end ?? 0) + 1_000)
      for (const turn of turns) {
        const waited = turn.publish - turn.bound
        const early = told.asks.filter(ask => ask.name === turn.name && ask.at < turn.publish)
        const within = Math.floor(Math.min(waited, WINDOW) / SHORT) + 1
        const after = refreshLooks(waited - WINDOW)
        expect(early.length, turn.name).toBeLessThanOrEqual(within + after)
      }
    }),
    { numRuns: 60 },
  )
})
