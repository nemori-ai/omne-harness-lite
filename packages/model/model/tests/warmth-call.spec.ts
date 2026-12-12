import { describe, expect, it } from 'vitest'
import type { DispatchRecord } from '@omne-harness/model-contract'
import type { KeepAlivePolicy } from '../src/cache/keep-alive.ts'
import { warmthOf } from '../src/cache/warmth-call.ts'

const MINUTE = 60_000
const POLICY: KeepAlivePolicy = { marginMs: 2 * MINUTE, spareMs: 15_000, most: 3 }
const SENT = '2026-10-19T00:00:00.000Z'
const at = (ms: number): string => new Date(Date.parse(SENT) + ms).toISOString()

/** A dispatch that went out at an instant and left an entry of this lifetime, in seconds. */
const went = (
  sent: string | null,
  lifetime: string | null,
  over: Partial<DispatchRecord> = {},
): DispatchRecord =>
  ({
    send: 'started',
    instants: { sent },
    materialization: {
      receipt: {
        wire: {
          prefix: {
            blocks: 4,
            whole: 'b'.repeat(64),
            tools: { blocks: 2, digest: 'a'.repeat(64) },
            system: { blocks: 2, digest: 'a'.repeat(64) },
            marks: lifetime === null ? [] : [{ at: 4, digest: 'b'.repeat(64), lifetime }],
            bytes: '4000',
          },
          relation: { kind: 'extends' },
        },
      },
    },
    ...over,
  }) as unknown as DispatchRecord

describe('what the warmth of a call stands at', () => {
  it('is nothing to do where the caller wants nothing', () => {
    expect(
      warmthOf({ dispatches: [went(SENT, '3600')], wish: undefined, policy: POLICY, now: SENT }),
    ).toEqual({
      kind: 'idle',
    })
  })

  it('is due a margin before the entry the last dispatch left would die, counted from when it was sent', () => {
    const wish = { until: at(10 * 3600_000) }
    expect(warmthOf({ dispatches: [went(SENT, '3600')], wish, policy: POLICY, now: SENT })).toEqual(
      {
        kind: 'due',
        at: at(58 * MINUTE),
      },
    )
  })

  it('counts from the last dispatch of the chain, keep-alive or not, and takes its lifetime', () => {
    const wish = { until: at(10 * 3600_000) }
    const dispatches = [
      went(SENT, '3600'),
      went(at(30 * MINUTE), '3600', { keepAlive: true } as never),
    ]
    expect(warmthOf({ dispatches, wish, policy: POLICY, now: SENT })).toEqual({
      kind: 'due',
      at: at(88 * MINUTE),
    })
  })

  it('is to send once the moment has come, and says which dispatch it carries again', () => {
    const wish = { until: at(10 * 3600_000) }
    const dispatches = [went(SENT, '3600')]
    expect(warmthOf({ dispatches, wish, policy: POLICY, now: at(58 * MINUTE) })).toEqual({
      kind: 'send',
      carries: dispatches[0],
    })
  })

  it('stops once the caller wants no more, the entry outlives the wish, the count is spent, or it came late', () => {
    const dispatches = [went(SENT, '3600')]
    const of = (wish: { until: string } | undefined, now: string, over: DispatchRecord[] = []) =>
      warmthOf({ dispatches: [...dispatches, ...over], wish, policy: POLICY, now })
    // The entry lives to the hour by itself: a wish no longer than that needs no keep-alive.
    expect(of({ until: at(3600_000) }, at(58 * MINUTE))).toEqual({ kind: 'stop', why: 'over' })
    const wish = { until: at(10 * 3600_000) }
    const spent = [1, 2, 3].map(n => went(at(n * MINUTE), '3600', { keepAlive: true } as never))
    expect(of(wish, at(61 * MINUTE), spent)).toEqual({ kind: 'stop', why: 'spent' })
    expect(of(wish, at(3600_000 - 15_000))).toEqual({ kind: 'stop', why: 'late' })
  })

  it('stops after a keep-alive that went out and reported nothing: it is not sent a second time', () => {
    const wish = { until: at(10 * 3600_000) }
    const unproven = went(at(58 * MINUTE), '3600', { keepAlive: true, account: null } as never)
    const now = at(59 * MINUTE)
    expect(
      warmthOf({ dispatches: [went(SENT, '3600'), unproven], wish, policy: POLICY, now }),
    ).toEqual({ kind: 'stop', why: 'failed' })
    // One that reported is a touch like any other: the next is due a lifetime less the margin after it.
    const proven = went(at(58 * MINUTE), '3600', { keepAlive: true, account: {} } as never)
    expect(
      warmthOf({ dispatches: [went(SENT, '3600'), proven], wish, policy: POLICY, now }),
    ).toEqual({ kind: 'due', at: at(116 * MINUTE) })
  })

  it('stops where the entry lives no longer than the margin: nothing could go out in time', () => {
    const wish = { until: at(10 * 3600_000) }
    // Two minutes is the margin itself; one minute is under it.
    for (const lifetime of ['120', '60'])
      expect(
        warmthOf({ dispatches: [went(SENT, lifetime)], wish, policy: POLICY, now: SENT }),
      ).toEqual({
        kind: 'stop',
        why: 'late',
      })
  })

  it('has nothing to go on where the last dispatch never went out, told no moment, or left no lifetime', () => {
    const wish = { until: at(10 * 3600_000) }
    for (const dispatch of [
      went(null, '3600'),
      went(SENT, null),
      went(SENT, '3600', { send: 'not-sent' }),
    ])
      expect(warmthOf({ dispatches: [dispatch], wish, policy: POLICY, now: SENT })).toEqual({
        kind: 'unknown',
      })
    expect(warmthOf({ dispatches: [], wish, policy: POLICY, now: SENT })).toEqual({
      kind: 'unknown',
    })
  })
})
