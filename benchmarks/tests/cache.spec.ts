import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import { everyPage, usagePageOf, type UsageRecord } from '../src/driver/client.ts'
import {
  CACHE,
  measuredOf,
  PLACE_LENGTH,
  placeIn,
  type CacheRun,
  type Request,
} from '../src/suites/cache.ts'

const NO_LOSS = { declared: 0, expired: 0, upstream: 0, unexplained: 0 }

// A request of `tokens` on the wire whose tools and system are 200 of them, with the account the product gave.
function request(
  tokens: number,
  read: number,
  over: Partial<UsageRecord> & { lost?: Partial<typeof NO_LOSS>; marked?: number } = {},
): Request {
  const { lost, marked, ...account } = over
  const written = (marked ?? tokens) - read
  return {
    sent: { tokens, fixed: 200, marked: marked ?? tokens },
    account: {
      at: '',
      purpose: 'main',
      input: tokens - read - written,
      read,
      written,
      cache: { read, lost: { ...NO_LOSS, ...lost } },
      ...account,
    },
  }
}

const EXTENSION = [request(1000, 0), request(1300, 1000), request(1500, 1300)]
const COMPACTION = [
  request(1000, 0),
  request(5000, 1000),
  // The summary reads all the request before it left and marks no end of its own.
  request(5200, 5000, { purpose: 'summary', marked: 5000 }),
  request(900, 200, { lost: { declared: 700 } }),
  request(1100, 900),
]
const EXPIRY = [
  request(1000, 0),
  request(1200, 0, { lost: { expired: 1000 } }),
  request(1400, 1200),
]

const run = (over: Partial<Record<string, readonly Request[]>> = {}): CacheRun => ({
  scenarios: [
    { name: 'extension', requests: over['extension'] ?? EXTENSION, waitedBefore: null },
    { name: 'compaction', requests: over['compaction'] ?? COMPACTION, waitedBefore: null },
    { name: 'expiry', requests: over['expiry'] ?? EXPIRY, waitedBefore: 1 },
  ],
  digests: ['a', 'b'],
  kinds: { 'message.user': 3 },
  entryKinds: [],
  wallMs: 1000,
})

const gatesOf = (given: CacheRun) =>
  judged(measuredOf(given)).filter(item => !item.gate.name.startsWith('every entry kind'))
const failing = (given: CacheRun): string[] =>
  gatesOf(given)
    .filter(item => item.outcome !== 'pass')
    .map(item => `${item.gate.name}: ${item.outcome}`)

describe('the gates of the cache suite', () => {
  it('are four for every request of every scenario, and pass when each account is what the cost model expects', () => {
    const gates = gatesOf(run())
    const requests = EXTENSION.length + COMPACTION.length + EXPIRY.length
    expect(gates.filter(item => item.gate.name.startsWith('cache '))).toHaveLength(4 * requests)
    expect(failing(run())).toEqual([])
    expect(gates.map(item => item.gate.name)).toContain(
      'cache read, compaction, request 4 (the first after a compaction)',
    )
  })

  it('say which column of the cost model each expectation comes from', () => {
    const read = gatesOf(run()).find(
      item => item.gate.name === 'cache read, extension, request 2 (extends)',
    )
    expect(read?.gate.from).toBe(
      'the cost model of the cache: a request that begins with the one it continues reads all that one left, P',
    )
    expect(read?.gate.detail).toBe('measured 1000, expected 1000')
  })

  it('fail the request that lost input for no reason given, and only its gate of that loss', () => {
    const broken = [
      EXTENSION[0]!,
      request(1300, 200, { lost: { unexplained: 800 } }),
      EXTENSION[2]!,
    ]
    expect(failing(run({ extension: broken }))).toEqual([
      'cache read, extension, request 2 (extends): fail',
      'cache lost for no reason given, extension, request 2 (extends): fail',
    ])
  })

  it('fail a request that read less than the one before left, though the product called it the upstream', () => {
    const short = [EXTENSION[0]!, request(1300, 600, { lost: { upstream: 400 } }), EXTENSION[2]!]
    expect(failing(run({ extension: short }))).toEqual([
      'cache read, extension, request 2 (extends): fail',
    ])
  })

  it('fail the request after the wait when what it lost is not all the request before left', () => {
    const early = [EXPIRY[0]!, request(1200, 1000), EXPIRY[2]!]
    expect(failing(run({ expiry: early }))).toEqual([
      'cache read, expiry, request 2 (past the lifetime): fail',
      'cache lost as expired, expiry, request 2 (past the lifetime): fail',
    ])
  })

  it('are blocked for a scenario whose accounts are not those of the requests the gateway saw', () => {
    const fewer = {
      ...run(),
      scenarios: [{ ...run().scenarios[0]!, mismatch: '3 requests, 2 accounts' }],
    }
    expect(failing(fewer)).toEqual([
      'the accounts of extension are those of the requests the gateway saw: blocked',
    ])
    const unmeasured = [
      EXTENSION[0]!,
      { ...EXTENSION[1]!, account: { ...EXTENSION[1]!.account, cache: null } },
    ]
    expect(failing(run({ extension: unmeasured }))).toEqual([
      'the accounts of extension are those of the requests the gateway saw: blocked',
    ])
    const off = [
      EXTENSION[0]!,
      { ...EXTENSION[1]!, sent: { tokens: 1301, fixed: 200, marked: 1301 } },
    ]
    expect(failing(run({ extension: off }))[0]).toBe(
      'the accounts of extension are those of the requests the gateway saw: blocked',
    )
  })

  it('are blocked when the compaction scenario reached no compaction', () => {
    expect(failing(run({ compaction: EXTENSION }))).toEqual([
      'the scenario compaction reached a compaction: blocked',
    ])
  })

  it('carry a sample that must pass and one that must fail for every gate of a count', () => {
    const measured = measuredOf(run())
    const counted = measured.gates.filter(gate => gate.name.startsWith('cache '))
    for (const gate of counted)
      expect(
        measured.controls.filter(control => control.gate === gate.name).map(each => each.state),
      ).toEqual(['pass', 'fail'])
    expect(measured.controls.every(control => control.state === control.expected)).toBe(true)
  })
})

describe('the readings of the cache suite', () => {
  it('are the account of every request as counts, and the cost and the hit efficiency of each scenario', () => {
    const { readings } = measuredOf(run())
    const named = (name: string) => readings.find(reading => reading.name === name)
    expect(named('cache read, compaction, request 4')).toEqual({
      name: 'cache read, compaction, request 4',
      kind: 'count',
      unit: 'tokens',
      value: 200,
    })
    expect(named('cache lost for a reason given, compaction, request 4')?.value).toBe(700)
    expect(named('cache written, extension, request 1')?.value).toBe(1000)
    // Read 2300 of what could be read, 2300: nothing was lost in the extension.
    expect(named('hit efficiency, extension')).toMatchObject({ kind: 'ratio', value: 1 })
    expect(named('hit efficiency, expiry')?.value).toBeCloseTo(1200 / 2200, 9)
    // Written for an hour at 2, read at 0.1: 1000·2 + (1000·0.1 + 300·2) + (1300·0.1 + 200·2).
    expect(named('relative cost in input tokens, extension')?.value).toBeCloseTo(3230, 6)
  })
})

describe('the cache suite', () => {
  it('names a Messages model in its assembly and turns the cache simulation on', () => {
    const plan = CACHE.plan('short')
    expect(plan.assembly).toMatchObject({
      model: 'anthropic/claude-haiku-5.5 through the scripted gateway, its prefix cache simulated',
      compactionTrigger: '20',
    })
    expect(plan.workload).toMatchObject({ suite: 'cache', tier: 'short' })
    expect(CACHE.limits.join(' ')).toContain('the price list of Anthropic')
    expect(outcomeOf({ gates: measuredOf(run()).gates.slice(0, -1), controls: [] })).toBe('pass')
  })
})

describe('the usage records the command line prints', () => {
  const entry = (at: string, purpose: string, cache: unknown) => ({
    at,
    subject: { kind: 'model_call' },
    consumer: { purpose },
    usage: [
      { name: 'input', state: 'known', lexeme: '4' },
      { name: 'cache-read', state: 'known', lexeme: '900' },
      { name: 'cache-write', state: 'unknown', lexeme: '' },
    ],
    cache,
  })
  const measured = {
    kind: 'measured',
    read: '900',
    lost: { declared: '1', expired: '2', upstream: '3', unexplained: '4' },
  }

  const record = (at: string): UsageRecord => ({
    at,
    purpose: 'main',
    input: 4,
    read: 900,
    written: 0,
    cache: { read: 900, lost: { declared: 1, expired: 2, upstream: 3, unexplained: 4 } },
  })

  it('are read as numbers, the model calls only, with the cursor of the page after', () => {
    const printed = JSON.stringify({
      body: {
        entries: [
          entry('2026-12-09T02:00:00.000Z', 'summary', { kind: 'unmeasured' }),
          {
            ...entry('2026-12-09T01:30:00.000Z', 'main', measured),
            subject: { kind: 'tool_call' },
          },
          entry('2026-12-09T01:00:00.000Z', 'main', measured),
        ],
        next: 'cursor-2',
      },
    })
    expect(usagePageOf(printed)).toEqual({
      records: [
        { ...record('2026-12-09T02:00:00.000Z'), purpose: 'summary', cache: null },
        record('2026-12-09T01:00:00.000Z'),
      ],
      next: 'cursor-2',
    })
    expect(usagePageOf('{"body":{"entries":[],"next":null}}')).toEqual({ records: [], next: null })
    expect(() => usagePageOf('{"body":{}}')).toThrow('no usage records were read')
  })

  it('are read page after page until a page names no next, an empty page in between included, and put in the order they were sent', async () => {
    const pages: Readonly<Record<string, { records: UsageRecord[]; next: string | null }>> = {
      start: { records: [record('2026-12-09T03:00:00.000Z')], next: 'b' },
      b: { records: [], next: 'c' },
      c: { records: [record('2026-12-09T01:00:00.000Z')], next: null },
    }
    const asked: (string | null)[] = []
    const read = await everyPage(async after => {
      asked.push(after)
      return pages[after ?? 'start']!
    })
    expect(asked).toEqual([null, 'b', 'c'])
    expect(read.map(each => each.at)).toEqual([
      '2026-12-09T01:00:00.000Z',
      '2026-12-09T03:00:00.000Z',
    ])
  })

  it('give up on a listing that never ends', async () => {
    await expect(everyPage(async () => ({ records: [], next: 'again' }))).rejects.toThrow(
      'the usage records did not end within 50 pages',
    )
  })
})

describe('the place the lab of the cache suite runs in', () => {
  it('is a directory under the one it is given, its path of one length wherever that one lies', () => {
    const short = placeIn('/tmp/perf-a1b2c3')
    const long = placeIn('/home/someone/work/checkouts/omne-harness-lite/tmp/perf/data/perf-a1b2c3')
    expect([short.length, long.length]).toEqual([PLACE_LENGTH, PLACE_LENGTH])
    expect(short.startsWith('/tmp/perf-a1b2c3/l')).toBe(true)
    expect(long.slice(0, long.lastIndexOf('/'))).toBe(
      '/home/someone/work/checkouts/omne-harness-lite/tmp/perf/data/perf-a1b2c3',
    )
    // One more byte of the directory is one less of the name under it.
    expect(placeIn(`/${'d'.repeat(PLACE_LENGTH - 3)}`)).toBe(`/${'d'.repeat(PLACE_LENGTH - 3)}/l`)
  })

  it('is refused under a directory too deep to leave room for a name', () => {
    expect(() => placeIn(`/${'d'.repeat(PLACE_LENGTH - 2)}`)).toThrow(
      'is too long for a lab directory of 160 bytes',
    )
  })
})
