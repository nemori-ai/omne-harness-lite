import { describe, expect, it } from 'vitest'
import {
  DECLARED_CHANGES,
  OWN_CHANGES,
  WIRE_LAYERS,
  type CacheAccount,
  type ContinuedCall,
  type ModelCallId,
  type WireRecord,
  type WireRelation,
} from '@omne-harness/model-contract'
import { judgeCache } from '@omne-harness/model/commands'

type Input = Parameters<typeof judgeCache>[0]

const SENT = '2026-12-07T10:00:00.000Z'
const MINUTE_LATER = '2026-12-07T10:01:00.000Z'
const SEVEN_MINUTES_LATER = '2026-12-07T10:07:00.000Z'

function wire(
  relation: WireRelation,
  own: WireRecord['own'] = undefined,
  effort: WireRecord['effort'] = undefined,
): WireRecord {
  const mark = { blocks: 2, digest: 'a'.repeat(64) }
  return {
    prefix: {
      blocks: 9,
      whole: 'b'.repeat(64),
      tools: mark,
      system: mark,
      marks: [],
      bytes: '9000',
    },
    relation,
    ...(own === undefined ? {} : { own }),
    ...(effort === undefined ? {} : { effort }),
  }
}

// The continued request held 1000 input tokens in 10000 bytes and left all of them in the cache.
function continued(over: Partial<ContinuedCall> = {}): ContinuedCall {
  return {
    call: 'mcall_previous' as ModelCallId,
    cached: '1000',
    total: '1000',
    bytes: '10000',
    lifetime: '300',
    at: SENT,
    ...over,
  }
}

function judged(over: Partial<Input>): CacheAccount {
  return judgeCache({
    wire: wire({ kind: 'extends' }),
    continued: continued(),
    declared: 'none',
    usage: { input: '5', read: '1000', written: '195' },
    sentAt: MINUTE_LATER,
    ...over,
  })
}

const measured = (parts: Partial<Extract<CacheAccount, { kind: 'measured' }>>): CacheAccount => ({
  kind: 'measured',
  read: '0',
  fresh: '0',
  first: '0',
  lost: [],
  ...parts,
})

describe('the cache account of one dispatch', () => {
  it('counts the first request of a chain as first, and what it read as read', () => {
    const first = { wire: wire({ kind: 'first', why: 'declared' }), continued: null }
    expect(judged({ ...first, usage: { input: '100', read: '0', written: '900' } })).toEqual(
      measured({ first: '1000' }),
    )
    expect(judged({ ...first, usage: { input: '100', read: '200', written: '700' } })).toEqual(
      measured({ read: '200', first: '800' }),
    )
  })

  it('counts a continuation that read all the continued request left as read and fresh', () => {
    expect(judged({})).toEqual(measured({ read: '1000', fresh: '200' }))
  })

  it('charges a short read within the lifetime to the upstream', () => {
    expect(judged({ usage: { input: '5', read: '300', written: '895' } })).toEqual(
      measured({
        read: '300',
        fresh: '200',
        lost: [{ cause: 'upstream', tokens: '700', change: null }],
      }),
    )
  })

  it('charges a short read after the lifetime to expiry', () => {
    expect(
      judged({ usage: { input: '5', read: '300', written: '895' }, sentAt: SEVEN_MINUTES_LATER }),
    ).toEqual(
      measured({
        read: '300',
        fresh: '200',
        lost: [{ cause: 'expired', tokens: '700', change: null }],
      }),
    )
  })

  it('counts no loss when the upstream kept the entry past its lifetime', () => {
    expect(judged({ sentAt: SEVEN_MINUTES_LATER })).toEqual(
      measured({ read: '1000', fresh: '200' }),
    )
  })

  it('charges a short read to the upstream when the record states no lifetime', () => {
    expect(
      judged({
        continued: continued({ lifetime: null }),
        usage: { input: '5', read: '300', written: '895' },
        sentAt: SEVEN_MINUTES_LATER,
      }),
    ).toEqual(
      measured({
        read: '300',
        fresh: '200',
        lost: [{ cause: 'upstream', tokens: '700', change: null }],
      }),
    )
  })

  it('charges what lies after a declared change to that change', () => {
    const diverges = wire({ kind: 'diverges', layer: 'history', kept: 4, keptBytes: '4000' })
    expect(
      judged({
        wire: diverges,
        declared: 'compaction',
        usage: { input: '5', read: '400', written: '795' },
      }),
    ).toEqual(
      measured({
        read: '400',
        fresh: '200',
        lost: [{ cause: 'declared', tokens: '600', change: 'compaction' }],
      }),
    )
    // Before the change it is still a continuation: a short read there has its own cause.
    expect(
      judged({
        wire: diverges,
        declared: 'compaction',
        usage: { input: '5', read: '100', written: '1095' },
      }),
    ).toEqual(
      measured({
        read: '100',
        fresh: '200',
        lost: [
          { cause: 'declared', tokens: '600', change: 'compaction' },
          { cause: 'upstream', tokens: '300', change: null },
        ],
      }),
    )
  })

  it('charges a change Model made itself to that change', () => {
    expect(
      judged({
        wire: wire({ kind: 'diverges', layer: 'history', kept: 4, keptBytes: '4000' }, [
          'media-omitted',
        ]),
        usage: { input: '5', read: '400', written: '795' },
      }),
    ).toEqual(
      measured({
        read: '400',
        fresh: '200',
        lost: [{ cause: 'declared', tokens: '600', change: 'media-omitted' }],
      }),
    )
  })

  it('charges what a request carries again after the one it continues dropped it to that drop', () => {
    expect(
      judged({
        wire: wire({ kind: 'diverges', layer: 'history', kept: 4, keptBytes: '4000' }),
        continued: continued({ own: ['replay-dropped'] }),
        usage: { input: '5', read: '800', written: '395' },
      }),
    ).toEqual(
      measured({
        read: '800',
        fresh: '200',
        lost: [{ cause: 'declared', tokens: '200', change: 'replay-dropped' }],
      }),
    )
  })

  it('charges a change nobody declared, or one earlier than its reason allows, to no reason', () => {
    const usage = { input: '5', read: '400', written: '795' }
    expect(
      judged({
        wire: wire({ kind: 'diverges', layer: 'history', kept: 4, keptBytes: '4000' }),
        usage,
      }),
    ).toEqual(
      measured({
        read: '400',
        fresh: '200',
        lost: [{ cause: 'unexplained', tokens: '600', change: null }],
      }),
    )
    expect(
      judged({
        wire: wire({ kind: 'diverges', layer: 'tools', kept: 0, keptBytes: '0' }),
        declared: 'system-prompt',
        usage: { input: '5', read: '0', written: '1195' },
      }),
    ).toEqual(
      measured({
        fresh: '200',
        lost: [{ cause: 'unexplained', tokens: '1000', change: 'system-prompt' }],
      }),
    )
  })

  it('answers unmeasured when the upstream reported no cache usage, never zero', () => {
    expect(judged({ usage: null })).toEqual({ kind: 'unmeasured', why: 'usage-absent' })
  })

  it('treats a continued call whose fingerprint could not be read as the first of a chain', () => {
    expect(
      judged({
        wire: wire({ kind: 'first', why: 'unreadable' }),
        continued: null,
        usage: { input: '5', read: '300', written: '895' },
      }),
    ).toEqual(measured({ read: '300', first: '900' }))
    expect(judged({ wire: null })).toEqual({ kind: 'unmeasured', why: 'no-fingerprint' })
  })

  it('has nothing to compare with when the continued request reported no usage', () => {
    expect(
      judged({
        continued: continued({ cached: null, total: null }),
        usage: { input: '5', read: '300', written: '895' },
      }),
    ).toEqual(measured({ read: '300', first: '900' }))
    const short = { input: '5', read: '300', written: '895' }
    for (const missing of [{ cached: null }, { total: null }, { bytes: '0' }])
      expect(judged({ continued: continued(missing), usage: short })).toEqual(
        measured({ read: '300', first: '900' }),
      )
  })

  it('has nothing to compare with when the record of the dispatch keeps no continued call', () => {
    expect(judged({ continued: null, usage: { input: '5', read: '300', written: '895' } })).toEqual(
      measured({ read: '300', first: '900' }),
    )
  })

  it('does not compare a request its fingerprint calls the first of a chain, whatever it was told', () => {
    expect(
      judged({
        wire: wire({ kind: 'first', why: 'unreadable' }),
        usage: { input: '5', read: '300', written: '895' },
      }),
    ).toEqual(measured({ read: '300', first: '900' }))
  })

  it('charges a short read to expiry only once the lifetime has passed', () => {
    const short = { input: '5', read: '300', written: '895' }
    const causeAt = (sentAt: string | null, at: string | null = SENT) => {
      const account = judged({ continued: continued({ at }), usage: short, sentAt })
      return account.kind === 'measured' ? account.lost.map(part => part.cause) : null
    }
    expect(causeAt('2026-12-07T10:05:00.000Z')).toEqual(['upstream'])
    expect(causeAt('2026-12-07T10:05:00.001Z')).toEqual(['expired'])
    expect(causeAt(null)).toEqual(['upstream'])
    expect(causeAt(SEVEN_MINUTES_LATER, null)).toEqual(['upstream'])
  })

  it('charges no change when the request read all the continued one left, wherever it leaves it', () => {
    expect(
      judged({
        wire: wire({ kind: 'diverges', layer: 'history', kept: 4, keptBytes: '4000' }),
        usage: { input: '5', read: '1000', written: '195' },
      }),
    ).toEqual(measured({ read: '1000', fresh: '200' }))
  })

  it('allows each declared reason exactly the layers it may change', () => {
    const layers = ['tools', 'system', 'history'] as const
    const expected: Readonly<Record<string, readonly string[]>> = {
      none: [],
      'tool-set': ['tools', 'system', 'history'],
      'system-prompt': ['system', 'history'],
      compaction: ['history'],
      extension: ['history'],
      withdrawn: ['history'],
      'media-heard': ['history'],
    }
    for (const declared of DECLARED_CHANGES) {
      const allowed = layers.filter(layer => {
        const account = judged({
          wire: wire({ kind: 'diverges', layer, kept: 0, keptBytes: '0' }),
          declared,
          usage: { input: '5', read: '0', written: '1195' },
        })
        if (account.kind !== 'measured') throw new Error('measured')
        return account.lost.some(part => part.cause === 'declared')
      })
      expect(allowed, declared).toEqual(expected[declared])
    }
  })

  it('takes a change Model made itself for the reason of a change in the history only', () => {
    const own = ['media-omitted'] as const
    const usage = { input: '5', read: '0', written: '1195' }
    expect(
      judged({
        wire: wire({ kind: 'diverges', layer: 'system', kept: 2, keptBytes: '0' }, own),
        usage,
      }),
    ).toMatchObject({ lost: [{ cause: 'unexplained', tokens: '1000', change: null }] })
  })
})

describe('a request that continues one of another reasoning effort', () => {
  const EXTENDS = { kind: 'extends' } as const
  const short = { input: '5', read: '200', written: '995' }
  const lostOf = (
    now: string | null | undefined,
    before: string | null | undefined,
    sentAt = MINUTE_LATER,
  ) => {
    const account = judged({
      wire: wire(EXTENDS, undefined, now),
      continued: continued(before === undefined ? {} : { effort: before }),
      usage: short,
      sentAt,
    })
    return account.kind === 'measured' ? account.lost : null
  }

  it('lost what it did not read to the change of effort, not to the upstream', () => {
    const lost = [{ cause: 'declared', tokens: '800', change: 'effort-changed' }]
    expect(lostOf('low', 'high')).toEqual(lost)
    expect(lostOf('low', null)).toEqual(lost)
    expect(lostOf(null, 'low')).toEqual(lost)
  })

  it('lost it to the upstream where the effort is the same, or was not told of one of the two', () => {
    const lost = [{ cause: 'upstream', tokens: '800', change: null }]
    expect(lostOf('low', 'low')).toEqual(lost)
    expect(lostOf(null, null)).toEqual(lost)
    expect(lostOf(undefined, 'low')).toEqual(lost)
    expect(lostOf('low', undefined)).toEqual(lost)
  })

  it('lost it to the lifetime where that ran out', () => {
    expect(lostOf('low', 'high', SEVEN_MINUTES_LATER)).toEqual([
      { cause: 'expired', tokens: '800', change: null },
    ])
  })

  it('lost what lies after a change of the content to that change, and the rest to the effort', () => {
    const relation = { kind: 'diverges', layer: 'history', kept: 4, keptBytes: '6000' } as const
    expect(
      judged({
        wire: wire(relation, undefined, 'low'),
        continued: continued({ effort: 'high' }),
        declared: 'compaction',
        usage: short,
      }),
    ).toMatchObject({
      lost: [
        { cause: 'declared', tokens: '400', change: 'compaction' },
        { cause: 'declared', tokens: '400', change: 'effort-changed' },
      ],
    })
  })
})

describe('the parts of a cache account', () => {
  it('sum to the input, and name no reason only for an undeclared or misplaced change', () => {
    let seed = 2096
    const next = (below: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed % below
    }
    const seen = new Set<string>()
    for (let round = 0; round < 4000; round += 1) {
      const layer = WIRE_LAYERS[next(3)] ?? 'history'
      const bytes = 1 + next(5000)
      const relations: readonly WireRelation[] = [
        { kind: 'first', why: 'declared' },
        { kind: 'extends' },
        { kind: 'diverges', layer, kept: next(9), keptBytes: String(next(bytes + 1)) },
      ]
      const relation = relations[next(3)] ?? { kind: 'extends' }
      const own = next(3) === 0 ? [OWN_CHANGES[next(2)] ?? 'media-omitted'] : []
      const total = next(3000)
      const declared = DECLARED_CHANGES[next(DECLARED_CHANGES.length)] ?? 'none'
      const usage = {
        input: String(next(500)),
        read: String(next(3000)),
        written: String(next(500)),
      }
      const efforts = [undefined, null, 'low', 'high'] as const
      const before = efforts[next(4)]
      const input: Input = {
        wire: wire(relation, own, efforts[next(4)]),
        continued:
          relation.kind === 'first'
            ? null
            : continued({
                cached: String(next(total + 1)),
                total: String(total),
                bytes: String(bytes),
                lifetime: next(2) === 0 ? null : '300',
                ...(before === undefined ? {} : { effort: before }),
              }),
        declared,
        usage,
        sentAt: next(2) === 0 ? MINUTE_LATER : SEVEN_MINUTES_LATER,
      }
      seen.add(JSON.stringify(input))
      const account = judgeCache(input)
      if (account.kind !== 'measured') throw new Error('a reported usage is measured')
      const parts = [account.read, account.fresh, account.first, ...account.lost.map(l => l.tokens)]
      const sum = parts.reduce((all, part) => all + BigInt(part), 0n)
      expect(sum).toBe(BigInt(usage.input) + BigInt(usage.read) + BigInt(usage.written))
      expect(parts.every(part => BigInt(part) >= 0n)).toBe(true)
      const allowed =
        declared === 'tool-set' ||
        (declared === 'system-prompt' && layer !== 'tools') ||
        (layer === 'history' && (declared !== 'none' || own.length > 0))
      const unexplained = account.lost.some(part => part.cause === 'unexplained')
      if (unexplained) expect(relation.kind === 'diverges' && !allowed).toBe(true)
      const moved = account.lost.some(part => part.change === 'effort-changed')
      const [now, then] = [input.wire?.effort, input.continued?.effort]
      if (moved) expect(now !== undefined && then !== undefined && now !== then).toBe(true)
    }
    console.log(`cache account property: ${String(seen.size)} distinct inputs`)
    expect(seen.size).toBeGreaterThan(3000)
  })
})
