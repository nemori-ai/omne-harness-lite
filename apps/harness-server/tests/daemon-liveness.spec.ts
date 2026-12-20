// How the daemon judges that a worker stopped (C21 of #2381): it counts the on-time ticks after which nothing
// came back, and only those. The walks drive a clock by hand; two judges that break the rule must fail them.
import { describe, expect, it } from 'vitest'
import { Liveness } from '../src/daemon-liveness.ts'

type Rule = Readonly<{ everyMs: number; unanswered: number }>
type Judge = Readonly<{
  ready: (slot: number) => void
  answered: (slot: number) => void
  fell: (slot: number) => void
  serves: (slot: number) => boolean
  tick: () => readonly number[]
}>
type Make = (rule: Rule, now: () => number) => Judge

const RULE: Rule = { everyMs: 1_000, unanswered: 10 }
const SLOT = 1

function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

type Walk = Readonly<{
  /** When the worker sends its last message; it never sends again after that. */
  stopsAt: number
  /** The longest an answer to one heartbeat takes. */
  answerMs: number
  /** How likely one tick of the daemon is late, and by how much at most. */
  late: number
  stallMs: number
  ticks: number
}>

type Seen = Readonly<{
  judgedAt: number | undefined
  /** On-time ticks after the last thing heard from the worker, counted at the judging tick. */
  onTimeAtJudging: number
  /** On-time ticks after the last thing heard, counted at the end of the walk. */
  onTimeAtEnd: number
}>

/** One worker under one judge: the daemon ticks (on time or late), the worker answers each heartbeat late but
 *  surely, until it stops. Messages at the same moment as a tick are heard before it. */
function walked(make: Make, walk: Walk, rand: () => number): Seen {
  let now = 0
  const judge = make(RULE, () => now)
  judge.ready(SLOT)
  let lastHeard = 0
  let onTime = 0
  let previousTick = 0
  const inFlight: number[] = []
  for (let tick = 0; tick < walk.ticks; tick += 1) {
    const isLate = rand() < walk.late
    const gap = isLate
      ? 2 * RULE.everyMs + 1 + Math.floor(rand() * walk.stallMs)
      : Math.floor(RULE.everyMs * (0.9 + 0.6 * rand()))
    const at = previousTick + gap
    inFlight.sort((a, b) => a - b)
    while (inFlight.length > 0 && (inFlight[0] as number) <= at) {
      const heardAt = inFlight.shift() as number
      if (heardAt > walk.stopsAt) continue
      now = heardAt
      judge.answered(SLOT)
      lastHeard = heardAt
      onTime = 0
    }
    now = at
    if (!isLate && at > lastHeard) onTime += 1
    previousTick = at
    if (judge.tick().includes(SLOT))
      return { judgedAt: at, onTimeAtJudging: onTime, onTimeAtEnd: onTime }
    inFlight.push(at + Math.floor(rand() * walk.answerMs))
  }
  return { judgedAt: undefined, onTimeAtJudging: 0, onTimeAtEnd: onTime }
}

const SEEDS = Array.from({ length: 300 }, (_, at) => at + 1)

/** A worker that answers every heartbeat, however late, is never judged, whatever the daemon's own stalls. */
function neverJudgesOneThatAnswers(make: Make): void {
  for (const seed of SEEDS) {
    const rand = seeded(seed)
    const seen = walked(
      make,
      { stopsAt: Infinity, answerMs: 4_000, late: 0.2, stallMs: 60_000, ticks: 200 },
      rand,
    )
    if (seen.judgedAt !== undefined)
      throw new Error(`seed ${String(seed)}: judged at ${String(seen.judgedAt)} while it answered`)
  }
}

/** A worker that stopped is judged only after the limit of on-time ticks, and by one more at the latest. */
function judgesOneThatStoppedInBound(make: Make): void {
  for (const seed of SEEDS) {
    const rand = seeded(seed)
    const stopsAt = Math.floor(rand() * 30_000)
    const seen = walked(
      make,
      { stopsAt, answerMs: 4_000, late: 0.3, stallMs: 8_000, ticks: 400 },
      rand,
    )
    if (seen.judgedAt === undefined) {
      if (seen.onTimeAtEnd > RULE.unanswered + 1)
        throw new Error(
          `seed ${String(seed)}: not judged after ${String(seen.onTimeAtEnd)} on-time ticks`,
        )
      continue
    }
    if (seen.onTimeAtJudging < RULE.unanswered)
      throw new Error(
        `seed ${String(seed)}: judged after only ${String(seen.onTimeAtJudging)} on-time ticks of silence`,
      )
    if (seen.onTimeAtJudging > RULE.unanswered + 1)
      throw new Error(
        `seed ${String(seed)}: judged only after ${String(seen.onTimeAtJudging)} on-time ticks`,
      )
  }
}

const real: Make = (rule, now) => new Liveness(rule, now)

/** The judge before #2381: the time since the last answer, read off the clock. */
const byDistance: Make = (rule, now) => {
  const last = new Map<number, number>()
  const judged = new Set<number>()
  return {
    ready: slot => {
      last.set(slot, now())
      judged.delete(slot)
    },
    answered: slot => {
      if (last.has(slot)) last.set(slot, now())
    },
    fell: slot => {
      last.delete(slot)
      judged.delete(slot)
    },
    serves: slot => last.has(slot) && !judged.has(slot),
    tick: () => {
      const out = [...last].filter(
        ([slot, at]) => !judged.has(slot) && now() - at >= rule.everyMs * rule.unanswered,
      )
      for (const [slot] of out) judged.add(slot)
      return out.map(([slot]) => slot)
    },
  }
}

/** A judge that counts unanswered heartbeats but also counts the ticks on which the daemon itself was late. */
const countsLateTicks: Make = (rule, now) => {
  const beats = new Map<number, { heard: boolean; probed: boolean; misses: number }>()
  return {
    ready: slot => beats.set(slot, { heard: false, probed: false, misses: 0 }),
    answered: slot => {
      const beat = beats.get(slot)
      if (beat !== undefined) beat.heard = true
    },
    fell: slot => beats.delete(slot),
    serves: slot => (beats.get(slot)?.misses ?? rule.unanswered) < rule.unanswered,
    tick: () => {
      void now()
      const out: number[] = []
      for (const [slot, beat] of beats) {
        if (beat.misses >= rule.unanswered) continue
        if (beat.heard) beat.misses = 0
        else if (beat.probed) beat.misses += 1
        beat.heard = false
        beat.probed = true
        if (beat.misses >= rule.unanswered) out.push(slot)
      }
      return out
    },
  }
}

describe('the walks that judge a judge of liveness', () => {
  it('a worker that answers every heartbeat, however late, is never judged stopped', () => {
    expect(() => neverJudgesOneThatAnswers(real)).not.toThrow()
  })

  it('a worker that stopped is judged within the limit of on-time ticks, and not before', () => {
    expect(() => judgesOneThatStoppedInBound(real)).not.toThrow()
  })

  it('fail a judge that reads the time since the last answer off the clock', () => {
    expect(() => neverJudgesOneThatAnswers(byDistance)).toThrow(/while it answered/u)
  })

  it('fail a judge that counts the ticks on which the daemon itself was late', () => {
    expect(() => judgesOneThatStoppedInBound(countsLateTicks)).toThrow(
      /judged after only \d+ on-time ticks of silence/u,
    )
  })
})

describe('what the daemon knows of a worker by its messages', () => {
  function clocked(): { liveness: Liveness; at: (ms: number) => void } {
    let now = 1_000_000
    return {
      liveness: new Liveness(RULE, () => now),
      at: ms => {
        now = ms
      },
    }
  }
  const ticked = (liveness: Liveness, at: (ms: number) => void, from: number, count: number) => {
    const judged: number[] = []
    for (let tick = 1; tick <= count; tick += 1) {
      at(from + tick * RULE.everyMs)
      judged.push(...liveness.tick())
    }
    return judged
  }

  it('serves immediately when ready is called again after a worker was judged stopped', () => {
    const { liveness, at } = clocked()
    liveness.ready(1)
    expect(ticked(liveness, at, 1_000_000, RULE.unanswered + 1)).toEqual([1])
    expect(liveness.serves(1)).toBe(false)
    liveness.ready(1)
    expect(liveness.serves(1)).toBe(true)
  })

  it('does not serve before the worker said it accepts, and never judges it then, whatever it sent', () => {
    const { liveness, at } = clocked()
    liveness.answered(SLOT)
    expect(ticked(liveness, at, 1_000_000, 50)).toEqual([])
    expect(liveness.serves(SLOT)).toBe(false)
  })

  it('serves from the moment it accepts and stops serving once judged; judges it once', () => {
    const { liveness, at } = clocked()
    liveness.ready(SLOT)
    expect(liveness.serves(SLOT)).toBe(true)
    expect(ticked(liveness, at, 1_000_000, RULE.unanswered)).toEqual([])
    expect(liveness.serves(SLOT)).toBe(true)
    expect(ticked(liveness, at, 1_000_000 + RULE.unanswered * RULE.everyMs, 5)).toEqual([SLOT])
    expect(liveness.serves(SLOT)).toBe(false)
  })

  it('does not count the first tick after it accepts: no heartbeat went out yet', () => {
    const { liveness, at } = clocked()
    liveness.ready(SLOT)
    const judged = ticked(liveness, at, 1_000_000, RULE.unanswered + 1)
    expect(judged).toEqual([SLOT])
    const { liveness: other, at: otherAt } = clocked()
    other.ready(SLOT)
    expect(ticked(other, otherAt, 1_000_000, RULE.unanswered)).toEqual([])
  })

  it('counts a tick two ticks after the one before it, and not one that comes any later', () => {
    const counted = (gapMs: number) => {
      let now = 0
      const liveness = new Liveness(RULE, () => now)
      liveness.ready(SLOT)
      now += RULE.everyMs
      liveness.tick()
      for (let tick = 1; tick <= RULE.unanswered; tick += 1) {
        now += gapMs
        if (liveness.tick().includes(SLOT)) return tick
      }
      return undefined
    }
    expect(counted(2 * RULE.everyMs)).toBe(RULE.unanswered)
    expect(counted(2 * RULE.everyMs + 1)).toBeUndefined()
  })

  it('forgets that a worker was judged once it fell: the one that takes its slot serves', () => {
    const { liveness, at } = clocked()
    liveness.ready(SLOT)
    expect(ticked(liveness, at, 1_000_000, RULE.unanswered + 1)).toEqual([SLOT])
    liveness.fell(SLOT)
    liveness.ready(SLOT)
    expect(liveness.serves(SLOT)).toBe(true)
  })

  it('forgets a worker that fell: the one that takes its slot starts over', () => {
    const { liveness, at } = clocked()
    liveness.ready(SLOT)
    ticked(liveness, at, 1_000_000, RULE.unanswered)
    liveness.fell(SLOT)
    expect(liveness.serves(SLOT)).toBe(false)
    liveness.ready(SLOT)
    expect(liveness.serves(SLOT)).toBe(true)
    expect(
      ticked(liveness, at, 1_000_000 + RULE.unanswered * RULE.everyMs, RULE.unanswered),
    ).toEqual([])
  })
})
