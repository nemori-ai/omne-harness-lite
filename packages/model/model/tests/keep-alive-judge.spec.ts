import { describe, expect, it } from 'vitest'
import {
  dueOf,
  judgeKeepAlive,
  kept,
  type KeepAlivePolicy,
  type KeptEntry,
} from '../src/cache/keep-alive.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const POLICY: KeepAlivePolicy = { marginMs: 2 * MINUTE, spareMs: 15_000, most: 19 }
const ENTRY: KeptEntry = { touchedMs: 0, lifetimeMs: HOUR, sent: 0 }
const FOREVER = Number.MAX_SAFE_INTEGER
const at = (now: number, over: Partial<Parameters<typeof judgeKeepAlive>[0]> = {}) =>
  judgeKeepAlive({ now, entry: ENTRY, policy: POLICY, last: true, untilMs: FOREVER, ...over })

describe('when the keep-alive of an entry is due', () => {
  it('is a margin before the entry would die, counted from the start of the last request that touched it', () => {
    expect(dueOf(ENTRY, POLICY)).toBe(58 * MINUTE)
    expect(dueOf({ ...ENTRY, touchedMs: 7 * MINUTE }, POLICY)).toBe(65 * MINUTE)
    // An entry that lives no longer than the margin is never due: nothing could be sent in time.
    expect(dueOf({ ...ENTRY, lifetimeMs: 2 * MINUTE }, POLICY)).toBeNull()
  })
})

describe('whether a keep-alive is sent when it is due', () => {
  it('is sent for the last request of an open chain, in time, under the most, while the caller wants the chain warm', () => {
    expect(at(58 * MINUTE)).toEqual({ kind: 'send' })
  })

  it('is not sent for a request that is no longer the last of its chain, or whose session is closed', () => {
    expect(at(58 * MINUTE, { last: false })).toEqual({ kind: 'stop', why: 'not-last' })
  })

  it('is not sent once the caller no longer wants the chain warm, nor when the entry outlives what the caller asked', () => {
    expect(at(58 * MINUTE, { untilMs: null })).toEqual({ kind: 'stop', why: 'over' })
    expect(at(58 * MINUTE, { untilMs: 58 * MINUTE })).toEqual({ kind: 'stop', why: 'over' })
    // The entry lives to the hour by itself: wanted to the hour, it needs no keep-alive; a millisecond past it, it does.
    expect(at(58 * MINUTE, { untilMs: HOUR })).toEqual({ kind: 'stop', why: 'over' })
    expect(at(58 * MINUTE, { untilMs: HOUR + 1 })).toEqual({ kind: 'send' })
  })

  it('is not sent past the most between two real requests', () => {
    expect(at(58 * MINUTE, { entry: { ...ENTRY, sent: 18 } })).toEqual({ kind: 'send' })
    expect(at(58 * MINUTE, { entry: { ...ENTRY, sent: 19 } })).toEqual({
      kind: 'stop',
      why: 'spent',
    })
  })

  it('is given up when it comes late: with less than the spare left it could find the entry dead and write it again', () => {
    expect(at(HOUR - 15_001)).toEqual({ kind: 'send' })
    expect(at(HOUR - 15_000)).toEqual({ kind: 'stop', why: 'late' })
    expect(at(HOUR + MINUTE)).toEqual({ kind: 'stop', why: 'late' })
  })

  it('says the first reason that holds: not the last, then no longer wanted, then spent, then late', () => {
    const all = { last: false, untilMs: null, entry: { ...ENTRY, sent: 19 } }
    expect(at(HOUR, all)).toEqual({ kind: 'stop', why: 'not-last' })
    expect(at(HOUR, { ...all, last: true })).toEqual({ kind: 'stop', why: 'over' })
    expect(at(HOUR, { entry: all.entry })).toEqual({ kind: 'stop', why: 'spent' })
  })

  it('leaves an entry touched at the keep-alive, counted once more', () => {
    expect(kept(ENTRY, 58 * MINUTE)).toEqual({ touchedMs: 58 * MINUTE, lifetimeMs: HOUR, sent: 1 })
  })
})

/**
 * The model of keep-alive (`verification/models/keep-alive/KeepAlive.tla`) as the judge of random runs: the upstream
 * keeps the entry a lifetime from the start of the last request that touched it; a keep-alive that finds it dead
 * writes it again.
 */
type Judge = typeof judgeKeepAlive
function run(judge: Judge, seed: number, steps: number) {
  let state = seed >>> 0
  const next = (below: number): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
  const policy: KeepAlivePolicy = { marginMs: 3, spareMs: 1, most: 2 + (seed % 3) }
  const lifetime = 8
  let [now, gen, upstreamDies, wrote, stray, most] = [0, 0, 0, 0, 0, 0]
  let mode: 'busy' | 'open' | 'closed' = 'open'
  let entry: KeptEntry | null = null
  type Timer = { at: number; gen: number }
  const armed: { timer: Timer | null } = { timer: null }
  const arm = (): void => {
    const due = entry === null ? null : dueOf(entry, policy)
    armed.timer = due === null ? null : { at: due, gen }
  }
  const violations: string[] = []
  for (let step = 0; step < steps; step += 1) {
    const kind = next(8)
    if (kind === 0 && mode === 'open') {
      mode = 'busy'
      gen += 1
      upstreamDies = now + lifetime
      entry = { touchedMs: now, lifetimeMs: lifetime, sent: 0 }
      arm()
    } else if (kind === 1 && mode === 'busy') mode = 'open'
    else if (kind === 2 && mode === 'open' && next(4) === 0) mode = 'closed'
    else if (kind >= 3) now += 1 + next(3)
    // The timer fires when it is due, or late: the process may have slept.
    const fired = armed.timer
    if (fired !== null && entry !== null && now >= fired.at && next(3) > 0) {
      const last = mode !== 'closed' && fired.gen === gen
      const verdict = judge({ now, entry, policy, last, untilMs: FOREVER })
      if (verdict.kind === 'send') {
        if (now >= upstreamDies) wrote += 1
        if (!last) stray += 1
        upstreamDies = now + lifetime
        entry = kept(entry, now)
        most = Math.max(most, entry.sent)
        arm()
      } else armed.timer = null
    }
  }
  if (wrote > 0)
    violations.push(`seed ${String(seed)}: ${String(wrote)} keep-alives found the entry dead`)
  if (stray > 0)
    violations.push(
      `seed ${String(seed)}: ${String(stray)} keep-alives for an old request or a closed session`,
    )
  if (most > policy.most)
    violations.push(
      `seed ${String(seed)}: ${String(most)} keep-alives between two requests, ${String(policy.most)} allowed`,
    )
  return { violations, distinct: `${String(gen)}/${String(most)}/${mode}/${String(now)}` }
}
const SEEDS = Array.from({ length: 400 }, (_, index) => index + 1)

describe('random runs of keep-alive, judged by its model', () => {
  it('never write the entry again, never go out for an old request or a closed session, and stay under the most', () => {
    const runs = SEEDS.map(seed => run(judgeKeepAlive, seed, 200))
    console.log(
      `keep-alive: ${String(new Set(runs.map(each => each.distinct)).size)} distinct outcomes of ${String(runs.length)} runs`,
    )
    expect(runs.flatMap(each => each.violations)).toEqual([])
    expect(new Set(runs.map(each => each.distinct)).size).toBeGreaterThan(200)
    expect(runs.some(each => !each.distinct.includes('/0/'))).toBe(true)
  })

  it('turn red for a judge that does not look whether it came late', () => {
    const noLateGuard: Judge = input => {
      const verdict = judgeKeepAlive({ ...input, now: Math.min(input.now, input.entry.touchedMs) })
      return verdict
    }
    const broken = SEEDS.flatMap(seed => run(noLateGuard, seed, 200).violations)
    expect(broken.some(each => each.includes('found the entry dead'))).toBe(true)
  })

  it('turn red for a judge with no most', () => {
    const noMost: Judge = input => judgeKeepAlive({ ...input, entry: { ...input.entry, sent: 0 } })
    const broken = SEEDS.flatMap(seed => run(noMost, seed, 200).violations)
    expect(broken.some(each => each.includes('between two requests'))).toBe(true)
  })

  it('turn red for a judge that takes any request for the last', () => {
    const anyTarget: Judge = input => judgeKeepAlive({ ...input, last: true })
    const broken = SEEDS.flatMap(seed => run(anyTarget, seed, 200).violations)
    expect(broken.some(each => each.includes('old request or a closed session'))).toBe(true)
  })
})
