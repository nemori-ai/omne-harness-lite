import { describe, expect, it } from 'vitest'
import {
  beatSlot,
  boundsHold,
  planBeat,
  planStrong,
  remindable,
  tieredDefaults,
  tieredKind,
  type BoxEntry,
  type DestinationFacts,
  type HostedStrategyKind,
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
  /** Today's pending strong: unresolved, not superseded, not yet in a strong unit. */
  const pendingStrong = new Set<string>()
  /** When each was last in a unit, as the kind is told: never for a pending strong one, else before the slot or never. */
  const remindedAt = new Map<string, Instant | null>()
  const slotStart = beatSlot(now, beatMinutes).start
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
        snoozedUntil: null,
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
    const entry = box.at(-1)!
    const open = entry.marks.resolved === null && entry.marks.supersededBy === null
    if (entry.level === 'strong' && open && random.chance(0.5)) pendingStrong.add(id)
    const before = Math.floor((Date.parse(slotStart) - BASE) / 60_000)
    // A strong one that is not pending was in a strong unit already; a weak one may never have been in a unit.
    const never = pendingStrong.has(id) || (entry.level === 'weak' && random.chance(0.5))
    remindedAt.set(id, never ? null : minute(random.int(before - 60, before - 1)))
  }
  return { box, now, beatMinutes, recipient, pendingStrong, remindedAt }
}

const pendingOf = (entry: BoxEntry, remindedAt: Instant | null = null): PendingNotification => ({
  id: entry.identity.eventId,
  level: entry.level,
  source: entry.source,
  type: entry.type,
  attributes: {},
  acceptedAt: entry.acceptedAt,
  batch: 'beat',
  replaceKey: entry.replaceKey,
  named: false,
  subscribed: null,
  remindedAt,
})

const facts = (minLevel: 'weak' | 'strong'): DestinationFacts => ({
  enabled: true,
  minLevel,
  lastStrongAt: null,
  channelPresent: true,
  minIntervalMs: 0,
})

const answered = (
  entries: readonly BoxEntry[],
  now: Instant,
  beatMinutes: number,
  reminded: ReadonlyMap<string, Instant | null> = new Map(),
) =>
  new Set(
    tieredKind.plan({
      now,
      pending: entries.map(entry => pendingOf(entry, reminded.get(entry.identity.eventId) ?? null)),
      situation: { kind: 'person', focus: false },
      lastUnitAt: null,
      zone: 'UTC',
      recentUnits: [],
      params: tieredDefaults(beatMinutes),
    }).remind,
  )
const ids = (entries: readonly BoxEntry[]) => new Set(entries.map(entry => entry.identity.eventId))

const RUNS = 3000

function forBoxes(property: (made: ReturnType<typeof boxOf>) => void): number {
  const distinct = new Set<string>()
  for (let seed = 1; seed <= RUNS; seed += 1) {
    const made = boxOf(seed)
    distinct.add(
      JSON.stringify([
        made.now,
        made.beatMinutes,
        made.box,
        [...made.pendingStrong],
        [...made.remindedAt],
      ]),
    )
    try {
      property(made)
    } catch (error) {
      throw new Error(`seed ${String(seed)}: ${(error as Error).message}`, { cause: error })
    }
  }
  return distinct.size
}

describe('the default of notification.tiered is today rules, box by box', () => {
  // What the host hands the kind: today's candidates of both rules, the pending strong (seen or not) and the remindable.
  it('what it reminds of the pending is what planStrong forms of the pending strong and planBeat of the box', () => {
    const distinct = forBoxes(({ box, now, beatMinutes, pendingStrong, remindedAt }) => {
      const strong = box.filter(entry => pendingStrong.has(entry.identity.eventId))
      const formedStrong = planStrong(now, facts('strong'), strong)
      const formedBeat = planBeat(beatSlot(now, beatMinutes), facts('weak'), box, null)
      const formed = new Set([
        ...(formedStrong.kind === 'form' ? ids(formedStrong.members) : []),
        ...(formedBeat.kind === 'form' ? ids(formedBeat.members) : []),
      ])
      const pending = box.filter(
        entry => pendingStrong.has(entry.identity.eventId) || remindable(entry),
      )
      expect(answered(pending, now, beatMinutes, remindedAt)).toEqual(formed)
    })
    process.stdout.write(`union: ${String(distinct)} distinct boxes\n`)
    expect(distinct).toBeGreaterThan(2000)
  })

  it('what was taken in this slot is not reminded again in the same slot', () => {
    const distinct = forBoxes(({ box, now, beatMinutes, pendingStrong }) => {
      const { start } = beatSlot(now, beatMinutes)
      const taken = new Map<string, Instant | null>(
        box
          .filter(entry => !pendingStrong.has(entry.identity.eventId))
          .map(entry => [entry.identity.eventId, start]),
      )
      const again = answered(
        box.filter(entry => remindable(entry)),
        now,
        beatMinutes,
        taken,
      )
      expect([...again].filter(id => taken.has(id))).toEqual([])
    })
    process.stdout.write(`taken: ${String(distinct)} distinct boxes\n`)
    expect(distinct).toBeGreaterThan(2000)
  })
})

describe('validating the params of notification.tiered', () => {
  it('takes the defaults, refuses another shape, and refuses a beat shorter than the window', () => {
    expect(tieredKind.validate(tieredDefaults(10), null)).toEqual({ kind: 'usable' })
    expect(tieredKind.validate(tieredDefaults(null), { windowMs: 60_000, max: 1 })).toEqual({
      kind: 'usable',
    })
    expect(tieredKind.validate({ ...tieredDefaults(10), strong: { kind: 'later' } }, null)).toEqual(
      {
        kind: 'refused',
        reason: "strong.kind: Invalid discriminator value. Expected 'now' | 'batch'",
      },
    )
    const ceiling = { windowMs: 20 * 60_000, max: 1 }
    expect(tieredKind.validate(tieredDefaults(10), ceiling)).toEqual({
      kind: 'refused',
      reason: 'a batch has a reminder bound shorter than the window of the wake ceiling',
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

describe('a kind as the host holds it', () => {
  it('takes the synchronous official kind as it is', async () => {
    const hosted: HostedStrategyKind = tieredKind
    expect(await hosted.batches(tieredDefaults(null))).toEqual(
      tieredKind.batches(tieredDefaults(null)),
    )
  })
})
