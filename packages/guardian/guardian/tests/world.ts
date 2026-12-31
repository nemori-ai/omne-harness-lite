import type { Answer, Facts, Raised, Said } from '@omne-harness/guardian-contract'
import {
  createGuardian,
  type Asked,
  type GuardianLimits,
  type Reply,
  type Reviews,
  type Words,
} from '@omne-harness/guardian'
import { memoryReviews } from '@omne-harness/guardian/testing'

export const LIMITS: GuardianLimits = {
  actionMs: 1000,
  connectionMs: 500,
  attempts: 3,
  heldInARow: 4,
  failedInARow: 2,
  pauseMs: 10_000,
  saidCharacters: 1000,
  argumentCharacters: 1000,
}
export const answers = (risk: string, basis: string): Reply => ({
  kind: 'answered',
  answers: { risk: { type: 'choice', choice: risk }, basis: { type: 'choice', choice: basis } },
})
export const PASS = answers('low', 'explicit')
export const HOLD = answers('low', 'none')

/** Everything a review needs of others, by hand: who speaks, what the model says and when, and the clock. */
export function world(over: Partial<GuardianLimits> = {}, reviews = memoryReviews()) {
  let now = 0
  const timers = new Set<{ at: number; then: () => void }>()
  const asked: Asked[] = []
  const replies: ((reply: Reply) => void)[] = []
  const said: Said[] = [{ text: '把它做完' }]
  let words: 'unavailable' | null = null
  let model: string | 'unavailable' = 'm'
  const facts: { given: Partial<Facts> } = { given: {} }
  const warned: string[] = []
  const make = (given: Reviews = reviews) =>
    createGuardian({
      reviews: given,
      limits: { ...LIMITS, ...over },
      words: {
        read: async (at): Promise<Words | 'unavailable'> =>
          words ?? { line: `line-of-${at.session}`, last: String(said.length), said, drafted: [] },
      },
      facts: {
        of: async (raised): Promise<Facts> => ({
          now: new Date(now).toISOString(),
          where: raised.where,
          scripts: [],
          destinations: [],
          credential: false,
          ...facts.given,
        }),
      },
      decisions: {
        ask(one) {
          asked.push(one)
          return new Promise(resolve => replies.push(resolve))
        },
      },
      model: async () => model,
      clock: {
        now: () => now,
        after(ms, then) {
          const timer = { at: now + ms, then }
          timers.add(timer)
          return () => void timers.delete(timer)
        },
      },
      warn: line => warned.push(line),
    })
  const settle = async () => {
    for (let turn = 0; turn < 30; turn += 1) await Promise.resolve()
  }
  return {
    reviews,
    asked,
    warned,
    facts,
    make,
    settle,
    speaks: (text: string) => void said.push({ text }),
    wordsAre: (now: 'unavailable' | null) => (words = now),
    modelIs: (now: string) => (model = now),
    waiting: () => timers.size,
    /** What the process held is gone: its timers, and who waited for an answer. */
    crashes() {
      timers.clear()
      replies.length = 0
    },
    /** The model says this to the oldest it still owes an answer. */
    async says(reply: Reply) {
      replies.shift()!(reply)
      await settle()
    },
    async passes(ms: number) {
      now += ms
      for (const timer of [...timers].filter(({ at }) => at <= now)) {
        timers.delete(timer)
        timer.then()
      }
      await settle()
    },
  }
}

export const raised = (raising: string, over: Partial<Raised> = {}): Raised => ({
  at: { tenant: 't', session: 's' },
  raising,
  where: 'sandbox',
  title: '在沙箱里执行',
  doing: { kind: 'call', tool: 'Shell', command: 'execute', arguments: { script: 'make' } },
  ...over,
})
export const toldBy = (answer: Answer) =>
  answer.kind === 'settled' ? answer.told.outcome : 'reviewing'
