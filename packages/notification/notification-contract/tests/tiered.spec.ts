import { describe, expect, it } from 'vitest'
import {
  boundsHold,
  planStrong,
  remindable,
  tieredDefaults,
  tieredKind,
  type BoxEntry,
  type DestinationFacts,
  type Instant,
  type PendingNotification,
  type RecipientRef,
} from '@omne-harness/notification-contract'
import { agent, identity, person, source, typeName } from './fixtures.ts'

/** A seeded generator: the same seed gives the same box, so a failure names the box that shows it. */
function generator(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
  return { int, chance: (p: number) => next() < p }
}

const BASE = Date.parse('2026-11-30T00:00:00.000Z')
const minute = (n: number): Instant => new Date(BASE + n * 60_000).toISOString() as Instant

function boxOf(seed: number) {
  const random = generator(seed)
  const recipient: RecipientRef = random.chance(0.5) ? person : agent('a1')
  const beatMinutes = random.int(1, 30)
  const now = minute(random.int(0, 240))
  const box: BoxEntry[] = []
  for (let n = random.int(0, 8); n > 0; n -= 1) {
    const id = `e${String(box.length)}`
    const acceptedAt = minute(random.int(0, 240))
    if (acceptedAt > now) continue
    box.push({
      identity: identity(id),
      recipient,
      sequence: box.length + 1,
      level: random.chance(0.5) ? 'strong' : 'weak',
      cause: { kind: 'type-default' },
      acceptedAt,
      marks: {
        seenAt: random.chance(0.3) ? acceptedAt : null,
        resolved: random.chance(0.2) ? { how: 'done', at: acceptedAt } : null,
        supersededBy: random.chance(0.15) ? identity('newer') : null,
      },
      replaceKey: null,
      quiet: false,
      source,
      type: typeName,
      title: id,
      body: '',
      locator: null,
      external: false,
      origin: null,
    })
  }
  return { box, now, beatMinutes, recipient }
}

const pendingOf = (entry: BoxEntry): PendingNotification => ({
  id: entry.identity.eventId,
  level: entry.level,
  source: entry.source,
  type: entry.type,
  attributes: {},
  acceptedAt: entry.acceptedAt,
  batch: 'beat',
  replaceKey: entry.replaceKey,
  named: false,
})

const facts = (minLevel: 'weak' | 'strong'): DestinationFacts => ({
  enabled: true,
  minLevel,
  lastStrongAt: null,
  channelPresent: true,
  minIntervalMs: 0,
})

const answered = (entries: readonly BoxEntry[], now: Instant, beatMinutes: number) =>
  new Set(
    tieredKind.plan({
      now,
      pending: entries.map(pendingOf),
      situation: { kind: 'person', focus: false },
      lastUnitAt: null,
      params: tieredDefaults(beatMinutes),
    }).remind,
  )
const ids = (entries: readonly BoxEntry[]) => new Set(entries.map(entry => entry.identity.eventId))

const RUNS = 3000

function forBoxes(property: (made: ReturnType<typeof boxOf>) => void): number {
  const distinct = new Set<string>()
  for (let seed = 1; seed <= RUNS; seed += 1) {
    const made = boxOf(seed)
    distinct.add(JSON.stringify([made.now, made.beatMinutes, made.box]))
    try {
      property(made)
    } catch (error) {
      throw new Error(`seed ${String(seed)}: ${(error as Error).message}`, { cause: error })
    }
  }
  return distinct.size
}

describe('the default of notification.tiered is today rules, box by box', () => {
  it('strong: what it reminds of the pending strong is what planStrong forms', () => {
    const distinct = forBoxes(({ box, now, beatMinutes }) => {
      const pending = box.filter(entry => entry.level === 'strong' && remindable(entry))
      const plan = planStrong(now, facts('strong'), pending)
      const formed = plan.kind === 'form' ? ids(plan.members) : new Set<string>()
      expect(answered(pending, now, beatMinutes)).toEqual(formed)
    })
    process.stdout.write(`strong: ${String(distinct)} distinct boxes\n`)
    expect(distinct).toBeGreaterThan(2000)
  })
})

describe('validating the params of notification.tiered', () => {
  it('takes the defaults, refuses another shape, and refuses a beat shorter than the window', () => {
    expect(tieredKind.validate(tieredDefaults(10), null)).toEqual({ kind: 'usable' })
    expect(tieredKind.validate(tieredDefaults(null), { windowMs: 60_000, max: 1 })).toEqual({
      kind: 'usable',
    })
    expect(tieredKind.validate({ strong: 'later', beat: null }, null)).toEqual({
      kind: 'refused',
      reason: 'strong: Invalid input: expected "now"',
    })
    const ceiling = { windowMs: 20 * 60_000, max: 1 }
    expect(tieredKind.validate(tieredDefaults(10), ceiling)).toEqual({
      kind: 'refused',
      reason: 'the beat is shorter than the window of the wake ceiling',
    })
    for (const minutes of [null, 5, 19, 20, 21, 60])
      for (const windowMinutes of [1, 20, 2000])
        expect(
          boundsHold(tieredKind.batches(tieredDefaults(minutes))!, {
            windowMs: windowMinutes * 60_000,
            max: 1,
          }),
        ).toBe(
          tieredKind.validate(tieredDefaults(minutes), {
            windowMs: windowMinutes * 60_000,
            max: 1,
          }).kind === 'usable',
        )
  })
})
