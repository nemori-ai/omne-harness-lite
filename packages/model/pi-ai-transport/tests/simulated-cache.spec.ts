import { describe, expect, it } from 'vitest'
import { createUpstreamCache, type SimulatedMark } from '../src/simulated.ts'
import type { WireBlocks } from '../src/wire-prefix.ts'

// A request of `count` blocks whose block at each position is named by `text`: two requests share a prefix
// as far as their names agree. Every block is ten bytes.
function wireOf(
  count: number,
  text: (at: number) => string = at => `b${String(at)}`,
  system = 0,
): WireBlocks {
  const digests = ['start']
  for (let at = 1; at <= count; at += 1) digests.push(`${digests[at - 1] ?? ''}/${text(at)}`)
  return {
    summary: {
      blocks: count,
      whole: digests[count] ?? 'start',
      tools: { blocks: 0, digest: 'start' },
      system: { blocks: system, digest: digests[system] ?? 'start' },
      marks: [],
      bytes: String(count * 10),
    },
    opening: { blocks: 0, digest: 'start' },
    digestAt: at => digests[at] ?? null,
    bytesAt: at => (digests[at] === undefined ? null : String(at * 10)),
  }
}

const FIVE_MINUTES = 300
const HOUR = 3600
const mark = (at: number, lifetime = FIVE_MINUTES): SimulatedMark => ({ at, lifetime })
const SECOND = 1000

describe('an upstream that caches by explicit marks, as measured on 2026-12-07', () => {
  it('reads nothing where no entry lives, and writes up to its last mark', () => {
    const upstream = createUpstreamCache()
    const first = upstream.send({ wire: wireOf(8), marks: [mark(8), mark(2)], now: 0 })
    expect(first).toEqual({ read: 0, written: [mark(2), mark(8)], best: 0 })
  })

  it('reads the longest live entry within twenty positions of a mark, and writes what lies beyond it', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 0 })
    const next = upstream.send({ wire: wireOf(27), marks: [mark(27)], now: 10 * SECOND })
    expect(next).toEqual({ read: 8, written: [mark(27)], best: 8 })
    // A mark sees its own position and the nineteen before it: from 28 that ends at 9, one past the entry at 8.
    const far = createUpstreamCache()
    far.send({ wire: wireOf(8), marks: [mark(8)], now: 0 })
    expect(far.send({ wire: wireOf(28), marks: [mark(28)], now: 10 * SECOND })).toEqual({
      read: 0,
      written: [mark(28)],
      best: 8,
    })
  })

  it('does not renew an entry its marks did not reach', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 0 })
    upstream.send({ wire: wireOf(28), marks: [mark(28)], now: 200 * SECOND })
    expect(upstream.send({ wire: wireOf(9), marks: [mark(9)], now: 400 * SECOND }).read).toBe(0)
  })

  it('refuses a mark past the end of the request', () => {
    const upstream = createUpstreamCache()
    expect(() => upstream.send({ wire: wireOf(8), marks: [mark(9)], now: 0 })).toThrow(
      'the request has no block 9',
    )
  })

  it('makes an entry at a mark inside the part read, and counts no write for it', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 0 })
    const inside = upstream.send({ wire: wireOf(8), marks: [mark(8), mark(5)], now: SECOND })
    expect(inside).toEqual({ read: 8, written: [], best: 8 })
    // The entry at 5 is there now: a request that shares only five blocks reads them.
    const forked = wireOf(9, at => (at <= 5 ? `b${String(at)}` : `c${String(at)}`))
    expect(upstream.send({ wire: forked, marks: [mark(9)], now: 2 * SECOND }).read).toBe(5)
  })

  it('takes an entry whose lifetime ended at or before the start of the request as absent', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 0 })
    const still = upstream.send({ wire: wireOf(8), marks: [], now: (FIVE_MINUTES - 1) * SECOND })
    expect(still.best).toBe(8)
    const gone = createUpstreamCache()
    gone.send({ wire: wireOf(8), marks: [mark(8)], now: 0 })
    expect(gone.send({ wire: wireOf(9), marks: [mark(9)], now: FIVE_MINUTES * SECOND })).toEqual({
      read: 0,
      written: [mark(9)],
      best: 0,
    })
  })

  it('renews every live entry a read passes, each by its own lifetime from the start of the request', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(4), marks: [mark(4)], now: 0 })
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 200 * SECOND })
    // The entry at 4 was passed at 200 s: it lives until 500 s, not 300 s.
    const forked = wireOf(6, at => (at <= 4 ? `b${String(at)}` : `c${String(at)}`))
    expect(upstream.send({ wire: forked, marks: [mark(6)], now: 400 * SECOND }).read).toBe(4)
  })

  it('lets an entry a read passed end on time once it is told that a read renews nothing', () => {
    const upstream = createUpstreamCache({ renewOnRead: false })
    upstream.send({ wire: wireOf(4), marks: [mark(4)], now: 0 })
    expect(upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 200 * SECOND }).read).toBe(4)
    const forked = wireOf(6, at => (at <= 4 ? `b${String(at)}` : `c${String(at)}`))
    expect(upstream.send({ wire: forked, marks: [mark(6)], now: 400 * SECOND }).read).toBe(0)
  })

  it('leaves an entry no read passed to end on time', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(4), marks: [mark(4)], now: 0 })
    // This request shares two blocks only: it does not pass the entry at 4.
    const other = wireOf(6, at => (at <= 2 ? `b${String(at)}` : `c${String(at)}`))
    upstream.send({ wire: other, marks: [mark(6)], now: 200 * SECOND })
    expect(upstream.send({ wire: wireOf(5), marks: [mark(5)], now: 400 * SECOND }).read).toBe(0)
  })

  it('does not let a mark of a longer lifetime read an entry of a shorter one', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8, FIVE_MINUTES)], now: 0 })
    const hour = upstream.send({ wire: wireOf(9), marks: [mark(9, HOUR)], now: SECOND })
    expect(hour).toEqual({ read: 0, written: [mark(9, HOUR)], best: 8 })
    const short = createUpstreamCache()
    short.send({ wire: wireOf(8), marks: [mark(8, HOUR)], now: 0 })
    expect(short.send({ wire: wireOf(9), marks: [mark(9, FIVE_MINUTES)], now: SECOND }).read).toBe(
      8,
    )
  })

  it('reads the tools and the system alone of what a request of another effort wrote, and all of what one of its own did', () => {
    const upstream = createUpstreamCache()
    const send = (count: number, now: number, effort?: string | null) =>
      upstream.send({
        wire: wireOf(count, undefined, 3),
        marks: [mark(3), mark(count)],
        now: now * SECOND,
        ...(effort === undefined ? {} : { effort }),
      })
    send(8, 0)
    expect(send(9, 1, 'low')).toEqual({ read: 3, written: [mark(9)], best: 3 })
    expect(send(10, 2, 'low')).toEqual({ read: 9, written: [mark(10)], best: 9 })
    expect(send(10, 3, 'high').read).toBe(3)
    // A request that names none is of the effort of the first, which named none either.
    expect(send(9, 4, null).read).toBe(8)
  })

  it('keeps an entry of an hour for an hour', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8, HOUR)], now: 0 })
    expect(
      upstream.send({ wire: wireOf(9), marks: [mark(9, HOUR)], now: (HOUR - 1) * SECOND }).read,
    ).toBe(8)
  })

  it('caches no prefix shorter than the least it is told to cache, and one of exactly that length', () => {
    const upstream = createUpstreamCache({ minimumBytes: 50 })
    expect(
      upstream.send({ wire: wireOf(8), marks: [mark(8), mark(5), mark(4)], now: 0 }).written,
    ).toEqual([mark(5), mark(8)])
    const forked = wireOf(6, at => (at <= 4 ? `b${String(at)}` : `c${String(at)}`))
    expect(upstream.send({ wire: forked, marks: [mark(6)], now: SECOND }).read).toBe(0)
  })

  it('reads the marks the request itself carries when none are named', () => {
    const upstream = createUpstreamCache()
    const marked: WireBlocks = {
      ...wireOf(8),
      summary: {
        ...wireOf(8).summary,
        marks: [
          { at: 8, digest: 'x', lifetime: '3600' },
          { at: 3, digest: 'y', lifetime: null },
        ],
      },
    }
    // A mark whose lifetime could not be read makes no entry.
    expect(upstream.send({ wire: marked, now: 0 }).written).toEqual([mark(8, HOUR)])
  })
})

describe('requests in flight together, as measured on 2026-12-09', () => {
  it('lets no request read an entry before the request that wrote it is answered: each of them writes it', () => {
    const upstream = createUpstreamCache()
    const cold = (now: number) =>
      upstream.send({ wire: wireOf(8), marks: [mark(8)], now, answeredAt: 2 * SECOND })
    expect(cold(0)).toEqual({ read: 0, written: [mark(8)], best: 0 })
    // Begun 150 ms into the flight of the first, and at the last moment before its answer.
    expect(cold(150)).toEqual({ read: 0, written: [mark(8)], best: 0 })
    expect(cold(2 * SECOND - 1)).toEqual({ read: 0, written: [mark(8)], best: 0 })
    const after = upstream.send({ wire: wireOf(9), marks: [mark(9)], now: 2 * SECOND })
    expect(after).toEqual({ read: 8, written: [mark(9)], best: 8 })
  })

  it('makes an entry readable from the earliest answer of the requests that wrote it, and counts its lifetime from the start of the latest', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 0, answeredAt: 5 * SECOND })
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: SECOND, answeredAt: 3 * SECOND })
    const read = (now: number) => upstream.send({ wire: wireOf(8), marks: [], now }).best
    expect([read(3 * SECOND - 1), read(3 * SECOND)]).toEqual([0, 8])
    expect([read(301 * SECOND - 1), read(301 * SECOND)]).toEqual([8, 0])
  })

  it('leaves an entry that was readable so, whenever a later request that writes it again is answered', () => {
    const upstream = createUpstreamCache()
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 0 })
    upstream.send({ wire: wireOf(8), marks: [mark(8)], now: SECOND, answeredAt: 9 * SECOND })
    expect(upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 2 * SECOND }).read).toBe(8)
  })

  it('holds for an upstream that caches by itself as well', () => {
    const upstream = createUpstreamCache()
    const sent = (now: number, answeredAt?: number) =>
      upstream.send({
        wire: wireOf(8),
        now,
        automatic: FIVE_MINUTES,
        ...(answeredAt === undefined ? {} : { answeredAt }),
      }).read
    expect([sent(0, 2 * SECOND), sent(SECOND, 3 * SECOND), sent(2 * SECOND)]).toEqual([0, 0, 8])
  })

  it('lets a request read what one still in flight writes once it is told that an entry is readable at once', () => {
    const upstream = createUpstreamCache({ readableAtOnce: true })
    const cold = (now: number) =>
      upstream.send({ wire: wireOf(8), marks: [mark(8)], now, answeredAt: now + 2 * SECOND })
    expect([cold(0).read, cold(150).read]).toEqual([0, 8])
  })

  it('refuses an answer before the start of its request', () => {
    const upstream = createUpstreamCache()
    expect(() =>
      upstream.send({ wire: wireOf(8), marks: [mark(8)], now: 10, answeredAt: 9 }),
    ).toThrow('a request is not answered before it starts')
  })
})

describe('an upstream that caches every prefix by itself', () => {
  it('reads the longest prefix a live request of the same cache began with, and reports no write', () => {
    const upstream = createUpstreamCache()
    expect(upstream.send({ wire: wireOf(8), automatic: FIVE_MINUTES, now: 0 })).toEqual({
      read: 0,
      written: [],
      best: 0,
    })
    const forked = wireOf(40, at => (at <= 6 ? `b${String(at)}` : `c${String(at)}`))
    expect(upstream.send({ wire: forked, automatic: FIVE_MINUTES, now: SECOND })).toEqual({
      read: 6,
      written: [],
      best: 6,
    })
    expect(
      upstream.send({ wire: wireOf(9), automatic: FIVE_MINUTES, now: FIVE_MINUTES * SECOND }).read,
    ).toBe(6)
    expect(
      upstream.send({ wire: wireOf(9), automatic: FIVE_MINUTES, now: 2 * HOUR * SECOND }).read,
    ).toBe(0)
  })

  it('caches no prefix shorter than the least it is told to cache', () => {
    const upstream = createUpstreamCache({ minimumBytes: 50 })
    upstream.send({ wire: wireOf(8), automatic: FIVE_MINUTES, now: 0 })
    const short = wireOf(6, at => (at <= 4 ? `b${String(at)}` : `c${String(at)}`))
    expect(upstream.send({ wire: short, automatic: FIVE_MINUTES, now: SECOND }).read).toBe(0)
    const longer = wireOf(7, at => (at <= 5 ? `b${String(at)}` : `c${String(at)}`))
    expect(upstream.send({ wire: longer, automatic: FIVE_MINUTES, now: SECOND }).read).toBe(5)
  })
})
