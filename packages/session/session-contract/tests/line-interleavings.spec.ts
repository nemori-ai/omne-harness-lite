// @module-tag slow
import { beforeAll, describe, expect, it } from 'vitest'
import {
  LINE_RULES,
  PAIRS,
  SEGMENTS,
  drive,
  shortened,
  type Driven,
  type LineRule,
} from './line-random.ts'

const replayed = process.env['OMNE_LINE_SEED']
const SEEDS = 40
const FURTHER = 20
const TIMEOUT = 300_000

describe('a line of sessions, driven at random', () => {
  const lines = new Map<number, Driven>()
  const landed = new Set<string>()
  const drives = async (seed: number): Promise<void> => {
    const driven = await drive(seed)
    lines.set(seed, driven)
    for (const pair of driven.landed.keys()) landed.add(pair)
  }
  beforeAll(async () => {
    if (replayed !== undefined) return drives(Number(replayed))
    for (let seed = 1; seed <= SEEDS; seed += 1) await drives(seed)
    // A pair that is rare is looked for in the seeds that favour it.
    for (const [at, pair] of PAIRS.entries())
      for (let round = 1; round <= FURTHER && !landed.has(pair); round += 1)
        await drives(at + round * PAIRS.length)
  }, TIMEOUT)

  it.each(Object.entries(LINE_RULES) as [LineRule, string][])(
    '%s: %s',
    { timeout: TIMEOUT },
    async rule => {
      const failing = [...lines].filter(([, { broken }]) => broken.has(rule)).map(([seed]) => seed)
      if (failing.length === 0) return
      const told: (Driven & { seed: number })[] = []
      for (const seed of failing.slice(0, 3)) told.push({ seed, ...(await shortened(seed, rule)) })
      const { seed, broken, trace } = told.reduce((least, item) =>
        item.drawn < least.drawn ? item : least,
      )
      expect.fail(
        [
          `${String(broken.get(rule))}`,
          `seeds ${failing.join()}; replay with OMNE_LINE_SEED=${String(seed)}`,
          ...trace,
        ].join('\n'),
      )
    },
  )

  it.skipIf(replayed !== undefined)(
    'every act lands in every phase that takes it, and no other',
    () => {
      expect(PAIRS.filter(pair => !landed.has(pair))).toEqual([])
      expect([...landed].filter(pair => !PAIRS.includes(pair))).toEqual([])
      expect(Math.max(...[...lines.values()].map(line => line.segments))).toBe(SEGMENTS)
    },
  )
})
