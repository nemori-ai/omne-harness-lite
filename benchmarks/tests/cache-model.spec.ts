import { describe, expect, it } from 'vitest'
import {
  expectedOf,
  relativeCost,
  PRICES,
  STANDINGS,
  type Event,
  type Sent,
} from '../src/suites/cache-model.ts'

// A request whose tools are 120 tokens and whose tools and system are 200, marked at its end.
const sent = (tokens: number, marked = tokens, best = 0): Sent => ({
  tokens,
  tools: 120,
  fixed: 200,
  marked,
  best,
})

describe('what the cost model expects of the cache account of one request', () => {
  it('is nothing read and nothing lost for the first request of a chain on a cold upstream', () => {
    expect(expectedOf({ event: 'first', sent: sent(1000), continued: null })).toMatchObject({
      read: 0,
      declared: 0,
      expired: 0,
      unexplained: 0,
    })
  })

  it('is the tools and the system read, and nothing lost, for a first request whose beginning another chain wrote', () => {
    expect(expectedOf({ event: 'warm', sent: sent(1000), continued: null })).toMatchObject({
      read: 200,
      declared: 0,
      expired: 0,
      unexplained: 0,
    })
    expect(() => expectedOf({ event: 'warm', sent: sent(1000), continued: sent(900) })).toThrow(
      'a first request continues none',
    )
  })

  it('is all the continued request left, and nothing lost, for a request that begins with it', () => {
    const expected = expectedOf({ event: 'extends', sent: sent(1400), continued: sent(1000) })
    expect(expected).toMatchObject({ read: 1000, declared: 0, expired: 0, unexplained: 0 })
    // What the continued request left is what its last mark covers, not all of it.
    expect(
      expectedOf({ event: 'extends', sent: sent(1400), continued: sent(1000, 900) }).read,
    ).toBe(900)
  })

  it('is the tools and the system read, and the rest of what could be read lost for the reason given, after a rewrite of the history', () => {
    const shorter = expectedOf({ event: 'rewritten', sent: sent(600), continued: sent(1000) })
    expect(shorter).toMatchObject({ read: 200, declared: 400, expired: 0, unexplained: 0 })
    // No more can be lost than the continued request left.
    const longer = expectedOf({ event: 'rewritten', sent: sent(1400), continued: sent(1000) })
    expect(longer).toMatchObject({ read: 200, declared: 800, expired: 0, unexplained: 0 })
  })

  it('is nothing read, and all that could have been read lost as expired, once the entries ran out', () => {
    const expected = expectedOf({ event: 'expired', sent: sent(1400), continued: sent(1000) })
    expect(expected).toMatchObject({ read: 0, declared: 0, expired: 1000, unexplained: 0 })
    expect(expectedOf({ event: 'expired', sent: sent(700), continued: sent(1000) }).expired).toBe(
      700,
    )
  })

  it('is nothing read, and all that could have been read lost for the reason given, once the tools changed', () => {
    const expected = expectedOf({ event: 'tools-changed', sent: sent(1400), continued: sent(1000) })
    expect(expected).toMatchObject({ read: 0, declared: 1000, expired: 0, unexplained: 0 })
    expect(
      expectedOf({ event: 'tools-changed', sent: sent(700), continued: sent(1000) }).declared,
    ).toBe(700)
  })

  it('is the tools read, and the rest of what could be read lost for the reason given, once the system prompt changed', () => {
    const expected = expectedOf({
      event: 'system-changed',
      sent: sent(1400),
      continued: sent(1000),
    })
    expect(expected).toMatchObject({ read: 120, declared: 880, expired: 0, unexplained: 0 })
  })

  it('is the tools and the system read, and the rest of what could be read lost for the reason given, once the effort changed', () => {
    const expected = expectedOf({
      event: 'effort-changed',
      sent: sent(1400),
      continued: sent(1000),
    })
    expect(expected).toMatchObject({ read: 200, declared: 800, expired: 0, unexplained: 0 })
  })

  it('is the longest live entry the request still began with, and the rest lost for the reason given, once the history was rewritten midway', () => {
    const spliced = sent(1400, 1400, 640)
    const expected = expectedOf({ event: 'spliced', sent: spliced, continued: sent(1000) })
    expect(expected).toMatchObject({ read: 640, declared: 360, expired: 0, unexplained: 0 })
    // A rewrite that left the whole of the continued request in place loses nothing.
    expect(
      expectedOf({ event: 'spliced', sent: sent(1400, 1400, 1000), continued: sent(1000) }),
    ).toMatchObject({ read: 1000, declared: 0 })
  })

  // Past the lifetime nothing is read. What the request still began with is a continuation and is lost as expired;
  // what differs from there on is lost for the reason given (the cache accounting of packages/model/docs/specs/cache.md).
  it('past the lifetime reads nothing, and divides what could have been read at the place the request first differs', () => {
    const continued = sent(1000)
    const of = (event: Event) => {
      const { read, declared, expired, unexplained } = expectedOf({
        event,
        sent: sent(1400),
        continued,
      })
      return { read, declared, expired, unexplained }
    }
    expect(of('expired+system-changed')).toEqual({
      read: 0,
      declared: 880,
      expired: 120,
      unexplained: 0,
    })
    expect(of('expired+rewritten')).toEqual({
      read: 0,
      declared: 800,
      expired: 200,
      unexplained: 0,
    })
    expect(of('expired+tools-changed')).toEqual({
      read: 0,
      declared: 1000,
      expired: 0,
      unexplained: 0,
    })
    // A request shorter than what the continued one left can lose no more than itself.
    const short = expectedOf({ event: 'expired+rewritten', sent: sent(150), continued })
    expect([short.read, short.declared, short.expired]).toEqual([0, 0, 150])
  })

  it('holds every event as one cell of two things that vary apart: where the request first differs, and whether the entry ran out', () => {
    expect(STANDINGS).toEqual({
      extends: { differs: 'nowhere', expired: false },
      expired: { differs: 'nowhere', expired: true },
      'tools-changed': { differs: 'tools', expired: false },
      'expired+tools-changed': { differs: 'tools', expired: true },
      'system-changed': { differs: 'system', expired: false },
      'expired+system-changed': { differs: 'system', expired: true },
      'effort-changed': { differs: 'effort', expired: false },
      rewritten: { differs: 'history', expired: false },
      'expired+rewritten': { differs: 'history', expired: true },
      spliced: { differs: 'midway', expired: false },
    })
    // Whatever the cell, what is read and what is lost never pass what could have been read.
    for (const event of Object.keys(STANDINGS) as Exclude<Event, 'first' | 'warm'>[])
      for (const tokens of [150, 700, 1400]) {
        const { read, declared, expired } = expectedOf({
          event,
          sent: sent(tokens, tokens, 100),
          continued: sent(1000),
        })
        expect([event, tokens, read >= 0, declared >= 0, expired >= 0]).toEqual([
          event,
          tokens,
          true,
          true,
          true,
        ])
        if (STANDINGS[event].expired) expect(read).toBe(0)
      }
  })

  it('says where each expectation comes from', () => {
    expect(expectedOf({ event: 'first', sent: sent(1000), continued: null }).from).toBe(
      'the cost model of the cache: the first request of a chain reads a cold upstream',
    )
    for (const event of [
      'extends',
      'rewritten',
      'expired',
      'tools-changed',
      'system-changed',
      'spliced',
      'expired+rewritten',
      'expired+tools-changed',
      'expired+system-changed',
    ] as const)
      expect(expectedOf({ event, sent: sent(1400), continued: sent(1000) }).from).toMatch(
        /^the cost model of the cache: /u,
      )
  })

  it('refuses a request that continues one when it is given none, and the reverse', () => {
    expect(() => expectedOf({ event: 'extends', sent: sent(1400), continued: null })).toThrow(
      'a request that extends continues one',
    )
    expect(() => expectedOf({ event: 'first', sent: sent(1400), continued: sent(1000) })).toThrow(
      'a first request continues none',
    )
  })
})

describe('the relative cost of a request', () => {
  it('prices what was read, what was written for an hour and what was neither, in input tokens', () => {
    expect(PRICES).toMatchObject({ read: 0.1, written: 2, uncached: 1 })
    expect(relativeCost({ input: 10, read: 1000, written: 100 })).toBeCloseTo(10 + 100 + 200, 9)
  })
})
