/**
 * The line of the domains that want a writer, driven by random steps and judged by the properties of the model
 * WriterLine (docs/architecture/verification/writer-line): Within, OneLeaves, the order, and Served.
 */
import { describe, expect, it } from 'vitest'
import { WriterLine } from '../src/writer-line.ts'
import { advance } from './gate.ts'

const DOMAINS = ['a', 'b', 'c', 'd', 'e'] as const
const SLOTS = 3
const KEPT = 1
const WAIT_MS = 1_000
const STAY_MS = 40

type Rules = Readonly<{ marks: boolean }>

/** The slots a line waits on, as the model has them: writers with operations under way, readers at work or at rest. */
function slots(rules: Rules) {
  const open = new Map<string, { ops: number; since: number }>()
  const readers = { working: 0, resting: 0 }
  const seen: string[] = []
  const violations: string[] = []
  let now = 0
  let closing = false
  const used = () => open.size + readers.working + readers.resting
  const goes = async (free: () => void) => {
    await Promise.resolve()
    free()
    line.wake()
  }
  const line = new WriterLine(
    {
      takeIfFree(domain) {
        if (used() >= SLOTS) return false
        open.set(domain, { ops: 1, since: now })
        seen.push(domain)
        return true
      },
      yieldAtRest() {
        if (readers.resting > 0) return goes(() => void (readers.resting -= 1))
        for (const [domain, { ops }] of open)
          if (ops === 0 && !line.isLeaving(domain)) return goes(() => void open.delete(domain))
        return null
      },
      claimSeat: () => null,
      longestAtWork() {
        if (!rules.marks) return null
        const [first] = [...open].sort(([, left], [, right]) => left.since - right.since)
        return first === undefined ? null : { domain: first[0], since: first[1].since }
      },
      leaveOnceQuiet: leaveIfQuiet,
      now: () => now,
      closing: () => closing,
    },
    STAY_MS,
  )
  function leaveIfQuiet(domain: string) {
    if (!line.isLeaving(domain) || open.get(domain)?.ops !== 0) return
    open.delete(domain)
    line.left(domain)
    line.wake()
  }
  const check = () => {
    if (used() > SLOTS) violations.push(`within ${String(used())}`)
  }
  return {
    line,
    closes: () => void (closing = true),
    open,
    seen,
    violations,
    check,
    readers,
    later(ms: number) {
      now += ms
      advance(ms)
    },
    begin(domain: string) {
      const writer = open.get(domain)
      if (writer !== undefined && !line.isLeaving(domain)) writer.ops += 1
    },
    end(domain: string) {
      const writer = open.get(domain)
      if (writer === undefined || writer.ops === 0) return
      writer.ops -= 1
      leaveIfQuiet(domain)
      line.wake()
    },
    readerStarts() {
      if (used() < SLOTS && readers.working + readers.resting < SLOTS - KEPT) readers.working += 1
    },
    readerRests() {
      if (readers.working === 0) return
      readers.working -= 1
      readers.resting += 1
      line.wake()
    },
  }
}

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return state / 2 ** 32
  }
}

const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
}

async function run(seed: number, rules: Rules = { marks: true }) {
  const next = random(seed)
  const world = slots(rules)
  const asked: string[] = []
  const waiting = new Set<string>()
  const refused: string[] = []
  const steps: ((domain: string) => void)[] = [
    domain => {
      if (world.open.has(domain) || waiting.has(domain)) return
      asked.push(domain)
      const taken = world.line.take(domain, WAIT_MS)
      if (taken === true) return
      waiting.add(domain)
      void taken.then(got => {
        waiting.delete(domain)
        if (!got) refused.push(domain)
      })
    },
    world.begin,
    world.end,
    world.readerStarts,
    world.readerRests,
    () => world.later(5),
  ]
  for (let step = 0; step < 60; step += 1) {
    steps[Math.floor(next() * steps.length)]!(DOMAINS[Math.floor(next() * DOMAINS.length)]!)
    await settle()
    world.check()
  }
  return { ...world, asked, waiting, refused, settle }
}

const SEEDS = Array.from({ length: 60 }, (_, index) => index * 7919 + 1)

describe('the line for writers', () => {
  it('whatever comes, no more slots are used than there are, and each domain gets its writer in the order it asked', async () => {
    let waited = 0
    for (const seed of SEEDS) {
      const world = await run(seed)
      expect(world.violations, String(seed)).toEqual([])
      expect(world.seen, String(seed)).toEqual(world.asked.slice(0, world.seen.length))
      waited += world.waiting.size
      world.line.close()
      await settle()
    }
    // The plans do make domains wait: a line nobody waits in would pass as well.
    expect(waited).toBeGreaterThan(20)
  })

  /** Every domain that has a writer is used without a break: a next operation begins before the last one ends. */
  async function alwaysUsed(rules: Rules) {
    const world = slots(rules)
    for (const domain of ['a', 'b', 'c']) expect(world.line.take(domain, WAIT_MS)).toBe(true)
    let got: boolean | null = null
    void Promise.resolve(world.line.take('d', WAIT_MS)).then(taken => (got = taken))
    for (let round = 0; round < 20 && got === null; round += 1) {
      for (const domain of world.open.keys()) {
        world.begin(domain)
        world.end(domain)
      }
      world.later(5)
      await settle()
    }
    world.line.close()
    await settle()
    return got
  }

  it('a domain gets a writer though all the others are used without a break: one is told to take nothing new', async () => {
    expect(await alwaysUsed({ marks: true })).toBe(true)
  })

  it('negative control: without telling one to leave, that domain gets none (Served)', async () => {
    expect(await alwaysUsed({ marks: false })).toBe(false)
  })

  it('a wait ends at its limit, and the domains behind it keep their place', async () => {
    const world = slots({ marks: false })
    for (const domain of ['a', 'b', 'c']) world.line.take(domain, WAIT_MS)
    const first = world.line.take('d', WAIT_MS)
    world.later(WAIT_MS / 2)
    const second = world.line.take('e', WAIT_MS)
    world.later(WAIT_MS / 2)
    expect(await first).toBe(false)
    world.end('b')
    expect(await second).toBe(true)
    expect(world.seen).toEqual(['a', 'b', 'c', 'e'])
  })

  it('once nothing more is opened, the next wake tells everyone who waits that there is none', async () => {
    const world = slots({ marks: true })
    for (const domain of ['a', 'b', 'c']) world.line.take(domain, WAIT_MS)
    const waits = [world.line.take('d', WAIT_MS), world.line.take('e', WAIT_MS)]
    world.closes()
    world.line.wake()
    expect(await Promise.all(waits)).toEqual([false, false])
  })

  it('closed, it tells everyone who waits that there is none', async () => {
    const world = slots({ marks: true })
    for (const domain of ['a', 'b', 'c']) world.line.take(domain, WAIT_MS)
    const waits = [world.line.take('d', WAIT_MS), world.line.take('e', WAIT_MS)]
    world.line.close()
    expect(await Promise.all(waits)).toEqual([false, false])
  })
})
