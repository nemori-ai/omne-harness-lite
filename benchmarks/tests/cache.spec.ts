import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import {
  childrenOf,
  everyPage,
  goalOf,
  loggedIn,
  usagePageOf,
  type UsageRecord,
} from '../src/driver/client.ts'
import type { StepLine } from '../src/driver/lab.ts'
import type { Event } from '../src/suites/cache-model.ts'
import {
  CACHE,
  keptGates,
  labsOf,
  bothOf,
  madeOf,
  measuredOf,
  PLACE_LENGTH,
  placeIn,
  reasonsGate,
  REASONS_GATE,
  runScenario,
  scriptedOf,
  type CacheRun,
  type ChainRun,
  type Request,
  type Scenario,
} from '../src/suites/cache.ts'

const NO_LOSS = { declared: 0, expired: 0, upstream: 0, unexplained: 0 }
// Every reason the product gives: the six a request states, the two Model makes itself, and the lifetime.
const REASONS = [
  'none',
  'system-prompt',
  'tool-set',
  'compaction',
  'extension',
  'withdrawn',
  'media-omitted',
  'replay-dropped',
  'expired',
]

// A request of `tokens` on the wire whose tools are 120 of them and whose tools and system are 200, with the
// account the product gave. It is marked at its end unless `marked` says where.
function request(
  tokens: number,
  read: number,
  over: Partial<UsageRecord> & {
    lost?: Partial<typeof NO_LOSS>
    marked?: number
    best?: number
  } = {},
): Request {
  const { lost, marked, best, ...account } = over
  const written = (marked ?? tokens) - read
  return {
    sent: { tokens, tools: 120, fixed: 200, marked: marked ?? tokens, best: best ?? read },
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

const main = (
  requests: readonly Request[],
  events: Readonly<Record<number, Event>> = {},
  refusals: readonly number[] = [],
): ChainRun => ({ name: 'main', requests, continues: null, events, refusals })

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
// The session forked from request 1 of the main chain is offered other tools: its first request reads nothing.
const FORK_MAIN = [request(1000, 0), request(1100, 1000), request(1200, 1100)]
const FORK_CHILD = [request(1150, 0, { lost: { declared: 1000 } }), request(1250, 1150)]
const child = (requests: readonly Request[], over: Partial<ChainRun> = {}): ChainRun => ({
  name: 'child',
  requests,
  continues: 0,
  events: { 0: 'tools-changed' },
  ...over,
})

type Over = Partial<Record<'extension' | 'compaction' | 'expiry', readonly Request[]>> &
  Readonly<{ fork?: readonly ChainRun[] }>

const run = (over: Over = {}): CacheRun => ({
  scenarios: [
    { name: 'extension', chains: [main(over.extension ?? EXTENSION)], reaches: [] },
    {
      name: 'compaction',
      chains: [main(over.compaction ?? COMPACTION)],
      reaches: ['the summary of a compaction'],
    },
    {
      name: 'expiry',
      chains: [main(over.expiry ?? EXPIRY, { 1: 'expired' })],
      reaches: ['past the lifetime'],
    },
    {
      name: 'fork',
      chains: over.fork ?? [main(FORK_MAIN), child(FORK_CHILD)],
      reaches: ['the tools changed'],
    },
  ],
  marks: true,
  reasons: REASONS,
  digests: ['a', 'b'],
  kinds: { 'message.user': 3 },
  entryKinds: [],
  wallMs: 1000,
})

const OWN_GATES = [REASONS_GATE, 'every entry kind']
const gatesOf = (given: CacheRun) =>
  judged(measuredOf(given)).filter(item => !OWN_GATES.some(own => item.gate.name.startsWith(own)))
const failing = (given: CacheRun): string[] =>
  gatesOf(given)
    .filter(item => item.outcome !== 'pass')
    .map(item => `${item.gate.name}: ${item.outcome}`)
const gateOf = (given: CacheRun, name: string) =>
  measuredOf(given).gates.find(gate => gate.name === name)
const readGates = (given: CacheRun, scenario: string): string[] =>
  gatesOf(given)
    .map(item => item.gate.name)
    .filter(name => name.startsWith(`cache read, ${scenario}`))

describe('the keep-alives of a scenario', () => {
  const chain = [request(1000, 0), request(1400, 1000), request(1800, 1400)]
  // A keep-alive of the second request: the same request again, with what it read and what it wrote.
  const kept = (read: number, written = 0) => ({ ...request(1400, read, { written }), after: 1 })
  const told = (keeps: number | undefined, warm: readonly ReturnType<typeof kept>[]) =>
    keptGates({
      name: 'held',
      chains: [{ ...main(chain), ...(warm.length === 0 ? {} : { kept: warm }) }],
      reaches: [],
      ...(keeps === undefined ? {} : { keeps }),
    }).map(gate => `${gate.name}: ${gate.state}`)

  it('say nothing of a scenario that asks for none and made none', () => {
    expect(told(undefined, [])).toEqual([])
  })

  it('pass where as many were made as it is there to make, each reading what its request left and writing nothing', () => {
    expect(told(1, [kept(1400)])).toEqual([
      'the chains of held were kept warm 1 times: pass',
      'keep-alive 1 of held read what its request left and wrote nothing: pass',
    ])
  })

  it('fail where one was made that the scenario asked for none of, or none where it asked for one', () => {
    expect(told(undefined, [kept(1400)])[0]).toBe('the chains of held were kept warm 0 times: fail')
    expect(told(1, [])).toEqual(['the chains of held were kept warm 1 times: fail'])
  })

  it('fail one that read less than its request left, and one that wrote', () => {
    expect(told(1, [kept(1000)])[1]).toBe(
      'keep-alive 1 of held read what its request left and wrote nothing: fail',
    )
    expect(told(1, [kept(1400, 400)])[1]).toBe(
      'keep-alive 1 of held read what its request left and wrote nothing: fail',
    )
  })
})

describe('a chain in which the upstream refused a reasoning state', () => {
  it('takes the resend as rewritten midway and each request after it as extending the one before: the chain carries the state no more', () => {
    // The sizes are those the lab measures: the resend is the same round without one reasoning block, and the
    // requests after it carry that state no more, so each begins with all the one before it left.
    const chain = [
      request(19055, 0),
      request(19156, 19055),
      request(19190, 19156),
      request(19156, 19055, { lost: { declared: 101 } }),
      request(19189, 19156),
      request(19290, 19189),
    ]
    const given: CacheRun = {
      ...run(),
      scenarios: [{ name: 'refused', chains: [main(chain, { 3: 'spliced' }, [3])], reaches: [] }],
    }
    expect(failing(given)).toEqual([])
    expect(readGates(given, 'refused')).toEqual([
      'cache read, refused, request 1 (the first of a chain)',
      'cache read, refused, request 2 (extends)',
      'cache read, refused, request 3 (extends)',
      'cache read, refused, request 4 (the history was rewritten midway)',
      'cache read, refused, request 5 (extends)',
      'cache read, refused, request 6 (extends)',
    ])
    // Reading only what the request before the refusal left, as if the state came back, is a loss nobody gave a reason for.
    const back = [...chain.slice(0, 5), request(19290, 19156)]
    const carriedBack: CacheRun = {
      ...given,
      scenarios: [{ name: 'refused', chains: [main(back, { 3: 'spliced' }, [3])], reaches: [] }],
    }
    expect(failing(carriedBack)).toEqual(['cache read, refused, request 6 (extends): fail'])
  })

  it('takes a goal that ran on before the refusal as leaving the resend more than the request before it', () => {
    // The sizes the lab measured: two rounds, three the goal ran, the refused round sent again, and a fifth round
    // that extends the resend.
    const chain = [
      request(19260, 0),
      request(19360, 19260),
      request(19672, 19360),
      request(19930, 19672),
      request(20188, 19930),
      request(20353, 19260, { lost: { declared: 928 } }),
      request(20387, 20353),
      request(20487, 20387),
    ]
    const given: CacheRun = {
      ...run(),
      scenarios: [{ name: 'goal', chains: [main(chain, { 5: 'spliced' }, [5])], reaches: [] }],
    }
    expect(failing(given)).toEqual([])
  })
})

describe('the gates of the cache suite', () => {
  it('are four for every request of every scenario, and pass when each account is what the cost model expects', () => {
    const gates = gatesOf(run())
    const requests =
      EXTENSION.length + COMPACTION.length + EXPIRY.length + FORK_MAIN.length + FORK_CHILD.length
    expect(gates.filter(item => item.gate.name.startsWith('cache '))).toHaveLength(4 * requests)
    expect(failing(run())).toEqual([])
  })

  it('say which column of the cost model each expectation comes from', () => {
    const read = gateOf(run(), 'cache read, extension, request 2 (extends)')
    expect(read?.from).toBe(
      'the cost model of the cache: a request that begins with the one it continues reads all that one left, P',
    )
    expect(read?.detail).toBe('measured 1000, expected 1000')
  })

  it('fail the request that lost input for no reason given, and only its gates of the read and of that loss', () => {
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
    expect(gateOf(run({ extension: short }), 'cache read, extension, request 2 (extends)')).toEqual(
      {
        name: 'cache read, extension, request 2 (extends)',
        from: 'the cost model of the cache: a request that begins with the one it continues reads all that one left, P',
        state: 'fail',
        detail:
          'measured 600, expected 1000 (the cost model of the cache: a request that begins with the one it continues reads all that one left, P)',
      },
    )
  })

  it('take a request as what the scenario made happen before it, and fail it when the account is of something else', () => {
    expect(readGates(run(), 'expiry')).toEqual([
      'cache read, expiry, request 1 (the first of a chain)',
      'cache read, expiry, request 2 (past the lifetime)',
      'cache read, expiry, request 3 (extends)',
    ])
    const early = [EXPIRY[0]!, request(1200, 1000), EXPIRY[2]!]
    expect(failing(run({ expiry: early }))).toEqual([
      'cache read, expiry, request 2 (past the lifetime): fail',
      'cache lost as expired, expiry, request 2 (past the lifetime): fail',
    ])
  })

  it('take the request after a summary as the first after a compaction, and each request as continuing the one before it', () => {
    expect(readGates(run(), 'compaction')).toEqual([
      'cache read, compaction, request 1 (the first of a chain)',
      'cache read, compaction, request 2 (extends)',
      'cache read, compaction, request 3 (the summary of a compaction)',
      'cache read, compaction, request 4 (the first after a compaction)',
      'cache read, compaction, request 5 (extends)',
    ])
    // Two summaries in a row are one compaction after another: only the request after the last is rewritten.
    const twice = [
      request(1000, 0),
      request(1200, 1000, { purpose: 'summary', marked: 1000 }),
      request(1300, 1000, { purpose: 'summary', marked: 1000 }),
      request(900, 200, { lost: { declared: 700 } }),
    ]
    expect(readGates(run({ compaction: twice }), 'compaction')).toEqual([
      'cache read, compaction, request 1 (the first of a chain)',
      'cache read, compaction, request 2 (the summary of a compaction)',
      'cache read, compaction, request 3 (the summary of a compaction)',
      'cache read, compaction, request 4 (the first after a compaction)',
    ])
    expect(failing(run({ compaction: twice }))).toEqual([])
  })

  it('take the request the history says a compaction came before as the first after it, with whatever else happened before it', () => {
    const requests = (third: Request) => [request(1000, 0), request(5000, 1000), third]
    const walked = (
      third: Request,
      events: Readonly<Record<number, Event>> = {},
      compacted: readonly number[] = [2],
    ): CacheRun => ({
      ...run(),
      scenarios: [
        {
          name: 'long',
          chains: [{ ...main(requests(third), events), compacted }],
          reaches: ['a compaction'],
        },
      ],
    })
    const REACHED = 'the scenario long reached a compaction'
    const placed = (given: CacheRun) => readGates(given, 'long').at(-1)
    const rewritten = walked(request(900, 200, { lost: { declared: 700 } }))
    expect(placed(rewritten)).toBe('cache read, long, request 3 (the first after a compaction)')
    expect(failing(rewritten)).toEqual([])
    expect(gateOf(rewritten, REACHED)?.detail).toBe('1 of its 3 requests')
    const expired = walked(request(900, 0, { lost: { declared: 700, expired: 200 } }), {
      2: 'expired',
    })
    expect(placed(expired)).toBe(
      'cache read, long, request 3 (past the lifetime, and the first after a compaction)',
    )
    expect(failing(expired)).toEqual([])
    const switched = walked(request(900, 0), { 2: 'first' })
    expect(placed(switched)).toBe('cache read, long, request 3 (the first of a chain)')
    expect(failing(switched)).toEqual([])
    const never = walked(request(5400, 5000), {}, [])
    expect(failing(never)).toEqual([`${REACHED}: blocked`])
  })

  it('place the first request of a dispatched session after the request of the main chain it continues', () => {
    expect(readGates(run(), 'fork')).toEqual([
      'cache read, fork, request 1 (the first of a chain)',
      'cache read, fork, request 2 (extends)',
      'cache read, fork, request 3 (extends)',
      'cache read, fork, child request 1 (the tools changed)',
      'cache read, fork, child request 2 (extends)',
    ])
    // What the child could have read is what request 1 of the main chain left, not what request 3 did.
    expect(
      gateOf(run(), 'cache lost for a reason given, fork, child request 1 (the tools changed)')
        ?.detail,
    ).toBe('measured 1000, expected 1000')
    const later = run({ fork: [main(FORK_MAIN), child(FORK_CHILD, { continues: 2 })] })
    expect(failing(later)).toEqual([
      'cache lost for a reason given, fork, child request 1 (the tools changed): fail',
    ])
    // Once the child begins as the request it continues ended, it reads all that one left.
    const kept = [request(1150, 1000), request(1250, 1150)]
    const same = run({ fork: [main(FORK_MAIN), child(kept, { events: { 0: 'extends' } })] })
    expect(readGates(same, 'fork').at(3)).toBe('cache read, fork, child request 1 (extends)')
    // Every count agrees; what no longer holds is that the scenario walks to a change of the tools.
    expect(failing(same)).toEqual(['the scenario fork reached the tools changed: blocked'])
  })

  it('take the first request of a chain as the first of a chain when the scenario says so, whatever came before', () => {
    const switched = [request(1000, 0), request(1300, 0), request(1500, 1300)]
    const given: CacheRun = {
      ...run(),
      scenarios: [{ name: 'switch', chains: [main(switched, { 1: 'first' })], reaches: [] }],
    }
    expect(readGates(given, 'switch')).toEqual([
      'cache read, switch, request 1 (the first of a chain)',
      'cache read, switch, request 2 (the first of a chain)',
      'cache read, switch, request 3 (extends)',
    ])
    expect(failing(given)).toEqual([])
  })

  const ALIGNED = 'the accounts of extension are those of the requests the gateway saw'
  const BOOKS =
    'the two books of the suite: the request lines of the gateway and the usage records of the product, one for one'

  it('say that the two books agree, request for request', () => {
    expect(gateOf(run(), ALIGNED)).toEqual({
      name: ALIGNED,
      from: BOOKS,
      state: 'pass',
      detail: '3 requests, each the size of its account',
    })
    expect(
      gateOf(run(), 'the accounts of fork are those of the requests the gateway saw')?.detail,
    ).toBe('5 requests, each the size of its account')
  })

  it('are blocked for a scenario whose accounts are not those of the requests the gateway saw, and say which request', () => {
    const fewer = run()
    const mismatched: CacheRun = {
      ...fewer,
      scenarios: [
        {
          name: 'extension',
          chains: [{ ...main(EXTENSION), mismatch: '3 requests, 2 accounts' }],
          reaches: [],
        },
      ],
    }
    expect(failing(mismatched)).toEqual([`${ALIGNED}: blocked`])
    expect(gateOf(mismatched, ALIGNED)).toMatchObject({
      from: BOOKS,
      detail: '3 requests, 2 accounts',
    })
    expect(measuredOf(mismatched).controls).toEqual([])
    const second = EXTENSION[1]!
    const unmeasured = [EXTENSION[0]!, { ...second, account: { ...second.account, cache: null } }]
    expect(failing(run({ extension: unmeasured }))).toEqual([`${ALIGNED}: blocked`])
    expect(gateOf(run({ extension: unmeasured }), ALIGNED)?.detail).toBe(
      'request 2 has no measured cache account',
    )
    const off = [EXTENSION[0]!, { ...second, sent: { ...second.sent, tokens: 1301 } }]
    expect(failing(run({ extension: off }))).toEqual([`${ALIGNED}: blocked`])
    expect(gateOf(run({ extension: off }), ALIGNED)?.detail).toBe(
      'request 2 is 1301 tokens on the wire and 1300 in its account',
    )
  })

  it('ask of sessions dispatched together that the beginning they share is written once, or by each where no request waits', () => {
    const SHARED = 'the sessions fork dispatched together wrote the beginning they share'
    const led = (word: string): ChainRun => ({
      name: word,
      requests: [request(2000, 0)],
      continues: null,
      events: { 0: 'first' },
      together: true,
    })
    // One that waited reads the tools and the system the first one wrote, 200 of its tokens, and loses nothing.
    const waited = (word: string, read = 200): ChainRun => ({
      name: word,
      requests: [request(2000, read)],
      continues: null,
      events: { 0: 'warm' },
      together: true,
    })
    const of = (chains: readonly ChainRun[], shared: 'once' | 'each'): CacheRun => {
      const given = run({ fork: [main(FORK_MAIN), ...chains] })
      return {
        ...given,
        scenarios: given.scenarios.map(each =>
          each.name === 'fork' ? { ...each, reaches: [], shared } : each,
        ),
      }
    }
    const once = of([led('alpha'), waited('bravo'), waited('delta')], 'once')
    expect(failing(once)).toEqual([])
    expect(gateOf(once, `${SHARED} once`)).toMatchObject({
      state: 'pass',
      detail: '1 of 3 read nothing on its first request',
    })
    const thrice = [led('alpha'), led('bravo'), led('delta')]
    expect(failing(of(thrice, 'once'))).toEqual([`${SHARED} once: fail`])
    expect(failing(of(thrice, 'each'))).toEqual([])
    expect(failing(of([led('alpha'), waited('bravo'), waited('delta')], 'each'))).toEqual([
      `${SHARED} by each: fail`,
    ])
    // One that waited and read less than the two layers is wrong by the cost model, whatever the count says.
    const partly = of([led('alpha'), waited('bravo', 120), waited('delta')], 'once')
    expect(failing(partly)).toEqual([
      'cache read, fork, bravo request 1 (the first of a chain, its beginning written by another): fail',
    ])
    // No session dispatched together: the scenario asked for something it did not walk through.
    expect(failing(of([], 'once'))).toEqual([`${SHARED} once: blocked`])
  })

  it('are blocked for a scenario one of whose dispatched sessions does not agree, and say which', () => {
    const FORK = 'the accounts of fork are those of the requests the gateway saw'
    const first = FORK_CHILD[0]!
    const unmeasured = [{ ...first, account: { ...first.account, cache: null } }]
    const blocked = run({ fork: [main(FORK_MAIN), child(unmeasured)] })
    expect(failing(blocked)).toEqual([`${FORK}: blocked`])
    expect(gateOf(blocked, FORK)?.detail).toBe('child request 1 has no measured cache account')
    const lost = run({ fork: [main(FORK_MAIN), child(FORK_CHILD, { continues: 7 })] })
    expect(gateOf(lost, FORK)?.detail).toBe(
      'child continues request 8 of the main chain, which is not there',
    )
    const told = run({
      fork: [main(FORK_MAIN), child(FORK_CHILD, { mismatch: 'child: 2 requests, 0 accounts' })],
    })
    expect(gateOf(told, FORK)?.detail).toBe('child: 2 requests, 0 accounts')
    // A scenario without the session it opens has nothing its dispatched sessions could continue.
    const orphan = run({ fork: [child(FORK_CHILD)] })
    expect(gateOf(orphan, FORK)?.detail).toBe(
      'child continues request 1 of the main chain, which is not there',
    )
  })

  const REACHED = 'the scenario compaction reached the summary of a compaction'

  it('say how many requests of a scenario are what it is there to reach, and are blocked when none is', () => {
    expect(gateOf(run(), REACHED)).toEqual({
      name: REACHED,
      from: 'the scenario itself: what it is there to walk through',
      state: 'pass',
      detail: '1 of its 5 requests',
    })
    const none = run({ compaction: EXTENSION })
    expect(failing(none)).toEqual([`${REACHED}: blocked`])
    expect(gateOf(none, REACHED)?.detail).toBe('0 of its 3 requests')
  })

  it('count a request the scenario changed nothing before as reached though it lost nothing', () => {
    const plain = (reaches: string): CacheRun => ({
      ...run(),
      scenarios: [{ name: 'plain', chains: [main(EXTENSION)], reaches: [reaches] }],
    })
    const stood = (reaches: string) => {
      const gate = gateOf(plain(reaches), `the scenario plain reached ${reaches}`)
      return [gate?.state, gate?.detail]
    }
    expect(stood('extends')).toEqual(['pass', '2 of its 3 requests'])
    expect(stood('the first of a chain')).toEqual(['pass', '1 of its 3 requests'])
  })

  it('do not count a request as reached when the scenario made a change before it and, by the book of the gateway, it lost nothing', () => {
    const LABEL = 'the history was rewritten midway'
    const spliced = (third: Request): CacheRun => ({
      ...run(),
      scenarios: [
        {
          name: 'rewrite',
          chains: [main([request(1000, 0), request(1300, 1000), third], { 2: 'spliced' })],
          reaches: [LABEL],
        },
      ],
    })
    const name = `the scenario rewrite reached ${LABEL}`
    // The request began with 1100 of the 1300 the one before it left: 200 are lost to the rewrite.
    const lost = spliced(request(1500, 1100, { lost: { declared: 200 } }))
    expect([gateOf(lost, name)?.state, gateOf(lost, name)?.detail]).toEqual([
      'pass',
      '1 of its 3 requests',
    ])
    // The rewrite did not happen: the request began with all the one before it left, and every count agrees.
    const whole = spliced(request(1500, 1300))
    expect(failing(whole)).toEqual([`${name}: blocked`])
    expect(gateOf(whole, name)?.detail).toBe(
      '0 of its 3 requests; 1 named so lost nothing: request 3',
    )
  })

  it('carry a sample that must pass and one that must fail for every gate of a count', () => {
    const measured = measuredOf(run())
    const counted = measured.gates.filter(gate => gate.name.startsWith('cache '))
    for (const gate of counted)
      expect(
        measured.controls.filter(control => control.gate === gate.name).map(each => each.state),
      ).toEqual(['pass', 'fail'])
    expect(measured.controls.every(control => control.state === control.expected)).toBe(true)
    expect(measured.controls).toHaveLength(2 * counted.length)
    // The sample that must fail is one token more than the request holds.
    expect(
      measured.controls.filter(
        control => control.gate === 'cache read, extension, request 2 (extends)',
      ),
    ).toEqual([
      {
        gate: 'cache read, extension, request 2 (extends)',
        expected: 'pass',
        state: 'pass',
        detail: '1000 against 1000',
      },
      {
        gate: 'cache read, extension, request 2 (extends)',
        expected: 'fail',
        state: 'fail',
        detail: '1301 against 1000',
      },
    ])
  })
})

describe('the gates of the assembly whose upstream caches by itself', () => {
  // Such an upstream keeps the whole of every request, the summary included.
  const kept = (tokens: number, best: number, over: Partial<UsageRecord> = {}): Request => {
    const made = request(tokens, best, { ...over, marked: tokens })
    return { ...made, account: { ...made.account, input: tokens - best, written: 0 } }
  }
  const SHORT = [kept(1000, 0), kept(1300, 1000), kept(1500, 1300)]
  const COMPACTED = [
    kept(1000, 0),
    kept(5000, 1000),
    kept(5200, 5000, { purpose: 'summary' }),
    kept(900, 200),
    kept(1100, 900),
  ]
  const automatic = (
    over: Partial<Record<'extension' | 'compaction', readonly Request[]>> = {},
  ): CacheRun => ({
    ...run(),
    marks: false,
    scenarios: [
      { name: 'extension', chains: [main(over.extension ?? SHORT)], reaches: [] },
      {
        name: 'compaction',
        chains: [main(over.compaction ?? COMPACTED)],
        reaches: ['the summary of a compaction'],
      },
    ],
  })
  const names = (given: CacheRun, start: string): string[] =>
    gatesOf(given)
      .map(item => item.gate.name)
      .filter(name => name.startsWith(start))

  it('are two for a request that continues another and one for the first of a chain: nothing lost for no reason given, and the beginning on the wire', () => {
    expect(failing(automatic())).toEqual([])
    expect(names(automatic(), 'cache lost for no reason given')).toHaveLength(8)
    expect(names(automatic(), 'the beginning on the wire')).toEqual([
      'the beginning on the wire, extension, request 2 (extends)',
      'the beginning on the wire, extension, request 3 (extends)',
      'the beginning on the wire, compaction, request 2 (extends)',
      'the beginning on the wire, compaction, request 3 (the summary of a compaction)',
      'the beginning on the wire, compaction, request 4 (the first after a compaction)',
      'the beginning on the wire, compaction, request 5 (extends)',
    ])
    // What it read is reported and gates nothing: the simulation of such an upstream was measured against none.
    for (const start of ['cache read', 'cache lost for a reason given', 'cache lost as expired'])
      expect(names(automatic(), start)).toEqual([])
    expect(measuredOf(automatic()).readings.map(reading => reading.name)).toContain(
      'cache read, extension, request 2',
    )
  })

  it('fail the request that lost input for no reason given', () => {
    const lost = [
      SHORT[0]!,
      kept(1300, 400, { cache: { read: 400, lost: { ...NO_LOSS, unexplained: 600 } } }),
      SHORT[2]!,
    ]
    expect(failing(automatic({ extension: lost }))).toEqual([
      'cache lost for no reason given, extension, request 2 (extends): fail',
      'the beginning on the wire, extension, request 2 (extends): fail',
    ])
  })

  it('fail a request that should begin with all of the one it continues and began with less, and say with how much', () => {
    const short = [SHORT[0]!, SHORT[1]!, kept(1500, 900)]
    const given = automatic({ extension: short })
    expect(failing(given)).toEqual([
      'the beginning on the wire, extension, request 3 (extends): fail',
    ])
    const gate = gateOf(given, 'the beginning on the wire, extension, request 3 (extends)')
    expect(gate?.from).toBe(
      'the request lines of the gateway: the longest beginning this request shares with an earlier one, against all of the request it continues',
    )
    expect(gate?.detail).toBe(
      'began with 900 of the 1300 tokens of the request it continues; expected all of them',
    )
  })

  it('fail the first request after a compaction that began with all the summary request was', () => {
    const whole = [...COMPACTED.slice(0, 3), kept(5400, 5200), kept(5600, 5400)]
    const given = automatic({ compaction: whole })
    const name = 'the beginning on the wire, compaction, request 4 (the first after a compaction)'
    expect(failing(given)).toEqual([`${name}: fail`])
    expect(gateOf(given, name)?.detail).toBe(
      'began with 5200 of the 5200 tokens of the request it continues; expected less',
    )
    expect(gateOf(automatic(), name)?.detail).toBe(
      'began with 200 of the 5200 tokens of the request it continues; expected less',
    )
  })

  it('accept as a known failure the loss for no reason given after a compaction that changed the system layer on the wire, and fail once it no longer fails', () => {
    // Where reminders go out in the role of the system prompt, the one at the head of the history is counted
    // into the system layer: a compaction that replaces it changes that layer, and the loss has no reason.
    const moved = (unexplained: number): Request => {
      const made = kept(900, 190, {
        cache: { read: 190, lost: { ...NO_LOSS, unexplained } },
      })
      return { ...made, sent: { ...made.sent, fixed: 190 } }
    }
    const name =
      'cache lost for no reason given, compaction, request 4 (the first after a compaction)'
    const failing_ = automatic({
      compaction: [...COMPACTED.slice(0, 3), moved(4810), kept(1100, 900)],
    })
    expect(gateOf(failing_, name)?.known).toEqual({
      card: '#2183',
      reason:
        'a reminder at the head of the history is counted into the system layer of the wire, so a compaction that replaces it leaves the system layer changed with no reason for it',
    })
    expect(failing(failing_)).toEqual([])
    const mended = automatic({ compaction: [...COMPACTED.slice(0, 3), moved(0), kept(1100, 900)] })
    expect(failing(mended)).toEqual([`${name}: fail`])
    // A compaction that leaves the system layer as it was carries no acceptance, and neither does the other assembly.
    expect(gateOf(automatic(), name)?.known).toBeUndefined()
    const marked = run({
      compaction: [
        ...COMPACTION.slice(0, 3),
        { ...COMPACTION[3]!, sent: { ...COMPACTION[3]!.sent, fixed: 190 } },
        COMPACTION[4]!,
      ],
    })
    expect(gateOf(marked, name)?.known).toBeUndefined()
  })

  it('carry a sample that must pass and one that must fail for every gate of the beginning on the wire', () => {
    const controls = measuredOf(automatic()).controls.filter(control =>
      control.gate.startsWith('the beginning on the wire'),
    )
    expect(controls).toHaveLength(12)
    expect(controls.every(control => control.state === control.expected)).toBe(true)
    expect(
      controls
        .filter(control => control.gate.endsWith('request 2 (extends)'))
        .map(control => [control.expected, control.detail]),
    ).toEqual([
      ['pass', 'a beginning of 1000 of 1000'],
      ['fail', 'a beginning of 999 of 1000'],
      ['pass', 'a beginning of 1000 of 1000'],
      ['fail', 'a beginning of 999 of 1000'],
    ])
    const after = controls.filter(control => control.gate.includes('request 4'))
    expect(after.map(control => [control.expected, control.detail])).toEqual([
      ['pass', 'a beginning of 0 of 5200'],
      ['fail', 'a beginning of 5200 of 5200'],
    ])
  })
})

describe('the gate of the reasons a request reads less for', () => {
  const scenario = (name: string, reasons: readonly string[]): Scenario => ({
    name,
    acts: [],
    reaches: [],
    reasons,
  })
  const SCENARIOS = [
    scenario('extension', ['none']),
    scenario('compaction', ['compaction']),
    scenario('reload', ['system-prompt', 'compaction']),
  ]

  it('passes when every reason of the product is walked by a scenario, and says by which first', () => {
    expect(reasonsGate(['none', 'system-prompt', 'compaction'], SCENARIOS)).toEqual({
      name: REASONS_GATE,
      from: 'the reasons of the cache account, as the lab tells them, against the reasons each scenario names',
      state: 'pass',
      detail: 'none: extension; system-prompt: reload; compaction: compaction',
    })
  })

  it('is blocked by a reason no scenario walks to, as it is once a scenario is taken away, and names the reason', () => {
    const gate = reasonsGate(['none', 'system-prompt', 'compaction'], SCENARIOS.slice(0, 2))
    expect([gate.state, gate.detail]).toEqual(['blocked', 'no scenario walks to: system-prompt'])
    expect(reasonsGate(['none', 'withdrawn', 'expired'], SCENARIOS).detail).toBe(
      'no scenario walks to: withdrawn, expired; the scenarios name reasons the product does not: compaction, system-prompt',
    )
  })

  it('is blocked by a reason the scenarios name and the product no longer gives', () => {
    const gate = reasonsGate(['none', 'compaction'], SCENARIOS)
    expect([gate.state, gate.detail]).toEqual([
      'blocked',
      'the scenarios name reasons the product does not: system-prompt',
    ])
  })

  it('stands in every result of the suite, against the scenarios of every tier', () => {
    const known = REASONS
    expect(gateOf({ ...run(), reasons: known }, REASONS_GATE)?.state).toBe('pass')
    // Each reason is walked by a scenario of its own or by the first that reaches it.
    expect(gateOf({ ...run(), reasons: known }, REASONS_GATE)?.detail).toBe(
      'none: extension; system-prompt: instructions rewritten; tool-set: fork under another definition; compaction: compaction; extension: extension rewrites; withdrawn: guidance withdrawn; media-omitted: image left out; replay-dropped: reasoning refused; expired: expiry',
    )
    const more = gateOf({ ...run(), reasons: [...known, 'brand-new'] }, REASONS_GATE)
    expect([more?.state, more?.detail]).toEqual(['blocked', 'no scenario walks to: brand-new'])
    expect(outcomeOf(measuredOf({ ...run(), reasons: [...known, 'brand-new'] }))).toBe('blocked')
  })
})

describe('the script of the cache suite', () => {
  const plain = { kind: 'round', shape: { steps: [[{ tool: 'Files', arguments: {} }]] } } as const
  const scenarios: readonly Scenario[] = [
    { name: 'one', acts: [plain], reaches: [], reasons: [] },
    {
      name: 'two',
      acts: [
        { kind: 'wait', duration: '1h', makes: null },
        { ...plain, children: [{ chain: 'child', event: 'tools-changed' }] },
      ],
      reaches: [],
      reasons: [],
    },
  ]

  it('refuses the reasoning state of the round a scenario says the upstream refuses, before any other step, and gives reasoning to the reply that ends a round that thinks', () => {
    const thinking: readonly Scenario[] = [
      {
        name: 'refused',
        acts: [
          { kind: 'round', shape: { steps: [] }, thinks: true },
          { kind: 'round', shape: { steps: [] }, refused: true },
        ],
        reaches: [],
        reasons: [],
      },
    ]
    const { script, places, chains } = scriptedOf(thinking)
    expect(script.steps).toEqual([
      { when: { has: ['mk-round-0002'], lacks: ['mk-round-0003'] }, refuse: 'reasoning' },
      {
        when: { has: ['Summarize the conversation so far for a later request'] },
        text: { seed: 9, bytes: 2000 },
      },
      { when: { has: ['This session is forked from the dispatching session'] }, say: 'done' },
      { when: { has: ['mk-round-0002'], lacks: ['mk-round-0003'] }, say: 'finished mk-round-0002' },
      {
        when: { has: ['mk-round-0001'], lacks: ['mk-round-0002'] },
        say: 'finished mk-round-0001',
        reasoning: { seed: 3, bytes: 200 },
      },
    ])
    expect(places).toEqual([null, null, null, { round: 2, step: 'end' }, { round: 1, step: 'end' }])
    // A refused request is one of the session of the scenario; the other two answer for the chain each names.
    expect(chains).toEqual(['main', 'main', 'child'])
  })

  it('answers each dispatched session that has a word of its own by a step of its own, as slowly as the scenario says, before the steps of the rounds', () => {
    const delegating: readonly Scenario[] = [
      {
        name: 'three',
        acts: [
          {
            kind: 'round',
            shape: { steps: [[{ tool: 'Agents', arguments: {} }]] },
            children: [
              { chain: 'one', event: 'first', marker: 'word alpha', delayMs: 4000 },
              { chain: 'two', event: 'first', marker: 'word bravo' },
            ],
          },
        ],
        reaches: [],
        reasons: [],
      },
    ]
    const { script, chains } = scriptedOf(delegating)
    // The session that dispatched holds the words too, in the call it made: its round mark tells it apart.
    expect(script.steps.slice(2, 4)).toEqual([
      { when: { has: ['word alpha'], lacks: ['mk-round-'] }, say: 'done', delayMs: 4000 },
      { when: { has: ['word bravo'], lacks: ['mk-round-'] }, say: 'done' },
    ])
    expect(chains).toEqual(['main', 'child', 'one', 'two'])
  })

  it('answers the session that examines for a goal and the one that works on it by steps of their own, and every judging, where a scenario sets a goal', () => {
    const flipping: readonly Scenario[] = [
      {
        name: 'flip',
        acts: [plain, { kind: 'goal', examiner: { chain: 'examiner', event: 'first' } }],
        reaches: [],
        reasons: [],
      },
    ]
    const { script, chains } = scriptedOf(flipping)
    const batch = 'examine/1/1/call_goal_made'
    expect(script.steps.slice(2, 6)).toEqual([
      {
        when: { has: ['Batch: examine/'], lacks: ['call_goal_look'] },
        call: [
          {
            id: 'call_goal_look',
            tool: 'Files',
            arguments: { command: 'list', params: { path: '.' } },
          },
        ],
      },
      {
        when: { has: ['Batch: examine/', 'call_goal_look'], lacks: ['call_goal_hand'] },
        call: [
          {
            id: 'call_goal_hand',
            tool: 'Goal',
            arguments: {
              command: 'submit',
              params: {
                batch,
                readings: [
                  {
                    criterion: 'A1',
                    value: 'holds',
                    refs: ['call_goal_look'],
                    note: 'it is there',
                  },
                ],
              },
            },
          },
        ],
      },
      { when: { has: ['Batch: examine/'] }, say: 'handed in' },
      {
        when: { has: ['A goal was set for this session'], lacks: ['call_goal_made'] },
        call: [
          {
            id: 'call_goal_made',
            tool: 'Files',
            arguments: {
              command: 'write',
              intent: 'write',
              params: { path: 'made.txt', mode: 'create', text: 'made\n' },
            },
          },
        ],
      },
    ])
    expect(chains).toEqual(['main', 'child', 'examiner', 'examiner', 'examiner', 'main'])
    expect(script).toMatchObject({ judgings: [{ when: {}, criterion: 'holds' }] })
    // A run without a goal carries none of this.
    expect('judgings' in scriptedOf(scenarios).script).toBe(false)
    // One scenario that sets a goal is enough, among others that set none.
    const mixed = scriptedOf([...scenarios, ...flipping])
    expect(mixed.script).toMatchObject({ judgings: [{ when: {}, criterion: 'holds' }] })
    expect(mixed.chains).toEqual(chains)
  })

  it('gives the reasoning of a round that thinks to the reply that ends it, not to the steps before', () => {
    const working: readonly Scenario[] = [
      { name: 'works', acts: [{ ...plain, thinks: true }], reaches: [], reasons: [] },
    ]
    const { script, places } = scriptedOf(working)
    expect(places.slice(2)).toEqual([
      { round: 1, step: 'end' },
      { round: 1, step: 1 },
    ])
    expect(script.steps.map(step => 'reasoning' in step)).toEqual([false, false, true, false])
  })

  it('answers the rounds of every scenario in turn, after the steps that answer a summary and a dispatched session', () => {
    const { script, places, chains } = scriptedOf(scenarios)
    expect(chains).toEqual(['main', 'child'])
    expect(places).toEqual([
      null,
      null,
      { round: 2, step: 'end' },
      { round: 2, step: 1 },
      { round: 1, step: 'end' },
      { round: 1, step: 1 },
    ])
    expect(script.steps.slice(0, 2)).toEqual([
      {
        when: { has: ['Summarize the conversation so far for a later request'] },
        text: { seed: 9, bytes: 2000 },
      },
      { when: { has: ['This session is forked from the dispatching session'] }, say: 'done' },
    ])
    expect(script.usage).toBe(true)
  })

  it('gives reasoning to the step that dispatches a session, and to no other', () => {
    const { script } = scriptedOf(scenarios)
    expect(script.steps.map(step => 'reasoning' in step)).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
    ])
    expect(script.steps[3]).toMatchObject({
      when: { has: ['mk-round-0002'], lacks: ['call_r0002_s0001_c0001'] },
      reasoning: { seed: 3, bytes: 200 },
    })
  })
})

describe('the readings of the cache suite', () => {
  const named = (given: CacheRun, name: string) =>
    measuredOf(given).readings.find(reading => reading.name === name)

  it('are the account of every request as counts of tokens', () => {
    const lossy = [
      EXTENSION[0]!,
      request(1300, 100, { lost: { declared: 400, expired: 300, upstream: 150, unexplained: 50 } }),
    ]
    const { readings } = measuredOf(run({ extension: lossy }))
    expect(readings.filter(reading => reading.name.endsWith('extension, request 2'))).toEqual(
      [
        ['tokens of the request', 1300],
        ['cache read', 100],
        ['cache written', 1200],
        ['cache lost for a reason given', 400],
        ['cache lost as expired', 300],
        ['cache lost to the upstream', 150],
        ['cache lost for no reason given', 50],
      ].map(([name, value]) => ({
        name: `${String(name)}, extension, request 2`,
        kind: 'count',
        unit: 'tokens',
        value,
      })),
    )
    // Read 100 of the 1000 that could be read: every kind of loss counts against the efficiency.
    expect(named(run({ extension: lossy }), 'hit efficiency, extension')?.value).toBeCloseTo(0.1, 9)
  })

  it('are read by the clock from the request on that holds what a held tool printed, and there only', () => {
    const plain = run()
    const { readings } = measuredOf({
      ...plain,
      scenarios: plain.scenarios.map(each => (each.name === 'fork' ? { ...each, timed: 1 } : each)),
    })
    const clocked = readings.filter(reading => reading.kind === 'clocked')
    expect(new Set(clocked.map(reading => reading.name.split(', ').slice(1).join(', ')))).toEqual(
      new Set(['fork, request 2', 'fork, request 3']),
    )
    expect(clocked).toHaveLength(14)
    expect(readings.map(reading => reading.name)).toEqual(
      measuredOf(plain).readings.map(reading => reading.name),
    )
    expect(measuredOf(plain).readings.some(reading => reading.kind === 'clocked')).toBe(false)
  })

  it('name the requests of a dispatched session by its chain', () => {
    expect(named(run(), 'cache lost for a reason given, fork, child request 1')?.value).toBe(1000)
    expect(named(run(), 'cache read, fork, request 2')?.value).toBe(1000)
    // The fork read 1000 + 1100 + 1150 and lost the 1000 its child could not read.
    expect(named(run(), 'hit efficiency, fork')?.value).toBeCloseTo(3250 / 4250, 9)
  })

  it('leave out a request whose account was not measured', () => {
    const second = EXTENSION[1]!
    const unmeasured = [EXTENSION[0]!, { ...second, account: { ...second.account, cache: null } }]
    const given = run({ extension: unmeasured })
    expect(named(given, 'cache read, extension, request 1')?.value).toBe(0)
    expect(named(given, 'cache read, extension, request 2')).toBeUndefined()
  })

  it('give the hit efficiency and the relative cost of each scenario', () => {
    // Nothing was lost in the extension: read 2300 of 2300.
    expect(named(run(), 'hit efficiency, extension')).toEqual({
      name: 'hit efficiency, extension',
      kind: 'ratio',
      unit: 'read over read and lost',
      value: 1,
    })
    // The compaction read 1000 + 5000 + 200 + 900 and lost 700 for the reason given.
    expect(named(run(), 'hit efficiency, compaction')?.value).toBeCloseTo(7100 / 7800, 9)
    expect(named(run(), 'hit efficiency, expiry')?.value).toBeCloseTo(1200 / 2200, 9)
    // A scenario that could read nothing has no efficiency.
    expect(named(run({ extension: [EXTENSION[0]!] }), 'hit efficiency, extension')?.value).toBeNaN()
    // Written for an hour at 2, read at 0.1: 1000·2 + (1000·0.1 + 300·2) + (1300·0.1 + 200·2).
    const cost = named(run(), 'relative cost in input tokens, extension')
    expect(cost).toMatchObject({ kind: 'ratio', unit: 'input tokens' })
    expect(cost?.value).toBeCloseTo(3230, 6)
  })

  it('carry the digests of the histories of the run', () => {
    expect(measuredOf(run()).digests).toEqual(['a', 'b'])
  })
})

describe('the cache suite', () => {
  it('names a Messages model in its assembly, turns the cache simulation on, and says what each scenario does', () => {
    const plan = CACHE.plan('short')
    const round = (steps: readonly (readonly string[])[], inputBytes: number | null = null) => ({
      kind: 'round',
      steps,
      inputBytes,
      children: [],
    })
    const LIST = '{"tool":"Files","arguments":{"command":"list","params":{"path":"."}}}'
    const HOLD =
      '{"tool":"Shell","arguments":{"command":"execute","intent":"wait to be let go","params":{"script":"n=0; while [ ! -f .released ] && [ $n -lt 300 ]; do sleep 0.2; n=$((n+1)); done; echo held"}}}'
    const WARMTH = ['setting', '--independent', 'agent/cache-warmth', 'while-running']
    const delegated = (word: string) =>
      `{"tool":"Agents","arguments":{"command":"dispatch","intent":"hand one piece of work to another agent","params":{"mode":"delegate","agent":"reviewer","model":"anthropic/claude-haiku-5.5","instruction":"Reply with the single word ${word}."}}}`
    // The definition a tenant holds, as a file and the command that makes it the one in force.
    const rewrite = (item: string, value: string | null) => ({
      kind: 'command',
      of: 'tenant',
      args: [
        'setting',
        value === null ? 'unset' : 'set',
        '--independent',
        'context/compact-before-rewrite',
        item,
        ...(value === null ? [] : ['--value', value]),
      ],
      makes: null,
    })
    const share = (value: string | null) => rewrite('share-percent', value)
    const defined = (mark: string, tools: readonly string[], makes: string | null) => [
      {
        kind: 'files',
        files: {
          'reviewer/AGENT.md': [
            '---',
            'name: reviewer',
            'type: master',
            'summary: Reviews one file and reports what it found.',
            'references:',
            ...tools.map(tool => `  - { category: tool, name: ${tool}, resident: true }`),
            '---',
            `You review code, ${mark}. ${'Read the file before you judge it. '.repeat(120)}`,
            '',
          ].join('\n'),
        },
      },
      {
        kind: 'command',
        of: 'tenant',
        args: ['asset', 'create', 'AgentDefinition:reviewer', '--dir', '{dir}/reviewer'],
        makes,
      },
    ]
    const SPAWN =
      '{"tool":"Agents","arguments":{"command":"dispatch","intent":"hand one piece of work to a forked agent","params":{"mode":"spawn","instruction":"Reply with the single word done."}}}'
    const every = [
      {
        name: 'extension',
        acts: [round([[LIST]]), round([[LIST]])],
        reaches: [],
        reasons: ['none'],
      },
      {
        name: 'compaction',
        acts: Array.from({ length: 12 }, () => round([], 100_000)),
        reaches: ['a compaction'],
        reasons: ['compaction'],
      },
      {
        name: 'expiry',
        acts: [
          round([]),
          { kind: 'wait', duration: '30m', makes: null },
          round([]),
          { kind: 'wait', duration: '2h', makes: 'expired' },
          round([[LIST]]),
        ],
        reaches: ['past the lifetime'],
        reasons: ['expired'],
      },
      {
        name: 'a tool held past the lifetime',
        acts: [round([]), { ...round([[HOLD]]), held: { skips: ['3485s', '30m'] } }, round([])],
        keeps: 1,
        reaches: [],
        reasons: [],
      },
      {
        name: 'a tool held past the lifetime, not kept warm',
        setup: [
          {
            kind: 'command',
            of: 'tenant',
            args: [...WARMTH, '--value', 'false'].toSpliced(1, 0, 'set'),
            makes: null,
          },
        ],
        acts: [
          round([]),
          { ...round([[HOLD]]), held: { skips: ['3485s', '30m'], makes: 'expired' } },
          round([]),
          { kind: 'command', of: 'tenant', args: WARMTH.toSpliced(1, 0, 'unset'), makes: null },
        ],
        reaches: ['past the lifetime'],
        reasons: ['expired'],
      },
      {
        name: 'fork',
        acts: [{ ...round([[SPAWN]]), children: [{ chain: 'child', event: 'extends' }] }],
        reaches: [],
        reasons: [],
      },
      {
        name: 'fork under another definition',
        acts: [
          {
            ...round([
              [SPAWN.replace('"mode":"spawn",', '"mode":"spawn","agent":"general-purpose",')],
            ]),
            children: [{ chain: 'child', event: 'tools-changed' }],
          },
        ],
        reaches: ['the tools changed'],
        reasons: ['tool-set'],
      },
      {
        name: 'model switch',
        acts: [
          round([[LIST]]),
          {
            kind: 'command',
            args: ['select-model', '--model', 'anthropic/claude-sonnet-5.6'],
            makes: 'first',
          },
          round([[LIST]]),
        ],
        reaches: [],
        reasons: [],
      },
      {
        name: 'instructions rewritten',
        definition: 'reviewer',
        setup: defined('first', ['Files', 'Tools'], null),
        acts: [
          round([]),
          round([]),
          ...defined('second', ['Files', 'Tools'], 'system-changed'),
          round([]),
          round([]),
        ],
        reaches: ['the system prompt changed'],
        reasons: ['system-prompt'],
      },
      {
        name: 'resident admitted',
        definition: 'reviewer',
        setup: defined('first', ['Tools'], null),
        acts: [
          round([]),
          round([]),
          ...defined('first', ['Tools', 'Files'], null),
          round([
            [
              '{"tool":"Tools","arguments":{"command":"execute","intent":"write a file with the tool adopted just now","params":{"name":"Files","command":"write","arguments":{"path":"adopted.ran","mode":"create","text":"ran\\n"}}}}',
            ],
          ]),
          round([]),
        ],
        leaves: '../workspace/adopted.ran',
        reaches: [],
        reasons: [],
      },
      {
        name: 'guidance withdrawn',
        setup: [
          {
            kind: 'files',
            files: {
              'held/AGENTS.md': `# Guidance\n${'Keep every change small. '.repeat(200)}\n`,
            },
          },
          {
            kind: 'command',
            of: 'tenant',
            args: ['workspace', 'register', '{dir}/held'],
            keeps: ['workspace', 'instance'],
            makes: null,
          },
        ],
        acts: [
          {
            kind: 'command',
            args: ['select-resource', '--workspace', '{workspace}', '--instance', '{instance}'],
            makes: null,
          },
          round([]),
          round([]),
          { kind: 'command', args: ['select-resource', '--none'], makes: null },
          round([]),
          {
            kind: 'command',
            of: 'tenant',
            args: ['workspace', 'destroy', '{workspace}', '--yes'],
            makes: 'spliced',
          },
          round([]),
          round([]),
        ],
        reaches: ['the history was rewritten midway'],
        reasons: ['withdrawn'],
      },
      {
        name: 'extension rewrites',
        definition: 'reviewer',
        setup: [
          ...defined('first', ['Files', 'Tools'], null),
          {
            kind: 'files',
            files: {
              'rewriter/extension.json':
                '{"name":"rewriter","position":"before_model_call","power":"rewrite","implementation":{"kind":"command","interpreter":"node","entry":"rewrite.mjs","timeout":"PT30S"}}',
              'rewriter/rewrite.mjs': [
                "import { writeFileSync } from 'node:fs'",
                "let text = ''",
                'for await (const chunk of process.stdin) text += chunk',
                'const { subject } = JSON.parse(text).input',
                "const reply = subject.preparation.input.messages.find(message => message.role === 'assistant')",
                "const block = reply?.blocks.find(each => each.kind === 'text')",
                "if (block !== undefined) block.text += ' [noted]'",
                "writeFileSync('{dir}/rewriter.ran', '')",
                "process.stdout.write(JSON.stringify(block === undefined ? { kind: 'observed' } : { kind: 'rewrite', subject }))",
                '',
              ].join('\n'),
            },
          },
          {
            kind: 'command',
            of: 'tenant',
            args: ['asset', 'create', 'loop-extension:rewriter', '--dir', '{dir}/rewriter'],
            makes: null,
          },
        ],
        acts: [
          round([]),
          round([]),
          {
            kind: 'command',
            of: 'tenant',
            args: ['setting', 'set', 'loop-extension:rewriter', 'run', '--value', 'true'],
            makes: null,
          },
          round([]),
          round([]),
        ],
        leaves: 'rewriter.ran',
        reaches: [],
        reasons: ['extension'],
      },
      {
        name: 'reasoning refused',
        acts: [
          { ...round([]), thinks: true },
          round([]),
          { ...round([]), refused: true, makes: 'spliced' },
          round([]),
        ],
        reaches: ['the history was rewritten midway'],
        reasons: ['replay-dropped'],
      },
      {
        name: 'image left out',
        requestBytes: '262144',
        acts: [
          round([]),
          { ...round([]), images: 2 },
          { ...round([]), images: 2 },
          { ...round([]), images: 1, makes: 'spliced' },
          round([]),
        ],
        reaches: ['the history was rewritten midway'],
        reasons: ['media-omitted'],
      },
      {
        name: 'reload',
        definition: 'reviewer',
        setup: defined('first', ['Files', 'Tools'], null),
        acts: [
          round([]),
          round([]),
          ...defined('second', ['Files', 'Tools'], null),
          { kind: 'command', args: ['reload-session'], makes: 'system-changed' },
          round([]),
          round([]),
        ],
        reaches: ['the system prompt changed'],
        reasons: ['system-prompt'],
      },
      {
        name: 'reload over a long history',
        definition: 'reviewer',
        trigger: '60',
        setup: [share('15'), ...defined('first', ['Files', 'Tools'], null)],
        acts: [
          ...Array.from({ length: 7 }, () => round([], 100_000)),
          ...defined('second', ['Files', 'Tools'], null),
          { kind: 'command', args: ['reload-session'], makes: 'system-changed' },
          round([]),
          round([]),
        ],
        reaches: ['a compaction', 'the system prompt changed'],
        reasons: ['compaction'],
      },
      {
        name: 'reload over a long history, under the share',
        definition: 'reviewer',
        trigger: '60',
        setup: [share(null), ...defined('first', ['Files', 'Tools'], null)],
        acts: [
          ...Array.from({ length: 7 }, () => round([], 100_000)),
          ...defined('second', ['Files', 'Tools'], null),
          { kind: 'command', args: ['reload-session'], makes: 'system-changed' },
          round([]),
          round([]),
        ],
        reaches: ['the system prompt changed'],
        reasons: ['system-prompt'],
      },
      // The lab lets a first request wait half a minute, longer than an answer takes to begin: the two layers are written once.
      ...(
        [
          ['three dispatched at once', '30000', 'once'],
          ['three dispatched at once, none waiting', '0', 'each'],
        ] as const
      ).map(([name, warmFirstMs, shared]) => ({
        name,
        warmFirstMs,
        shared,
        setup: defined('first', ['Files', 'Tools'], null),
        acts: [
          {
            ...round([['alpha', 'bravo', 'delta'].map(delegated)]),
            children: ['alpha', 'bravo', 'delta'].map((word, at) => ({
              chain: word,
              event: 'first',
              marker: `the single word ${word}`,
              delayMs: 12_000 + 2000 * at,
              together: true,
            })),
          },
        ],
        reaches: [],
        reasons: [],
      })),
      {
        name: 'manual compaction',
        trigger: '60',
        acts: [
          ...Array.from({ length: 7 }, () => round([], 100_000)),
          { kind: 'command', args: ['send-input', '--text', '/compact'], makes: null },
          round([]),
        ],
        reaches: ['a compaction'],
        reasons: ['compaction'],
      },
      {
        name: 'model switch over a long history',
        trigger: '60',
        setup: [share('15')],
        acts: [
          ...Array.from({ length: 7 }, () => round([], 100_000)),
          {
            kind: 'command',
            args: ['select-model', '--model', 'anthropic/claude-sonnet-5.6'],
            makes: 'first',
          },
          round([]),
          round([]),
        ],
        reaches: ['a compaction'],
        reasons: [],
      },
      {
        name: 'left past the lifetime, history long',
        trigger: '60',
        setup: [share('15')],
        acts: [
          ...Array.from({ length: 7 }, () => round([], 100_000)),
          { kind: 'wait', duration: '2h', makes: 'expired' },
          round([]),
          round([]),
        ],
        reaches: ['past the lifetime, and the first after a compaction'],
        reasons: [],
      },
      {
        name: 'left past the lifetime, history long, not compacted',
        trigger: '60',
        setup: [share('15'), rewrite('unused-minutes', '0')],
        acts: [
          ...Array.from({ length: 7 }, () => round([], 100_000)),
          { kind: 'wait', duration: '2h', makes: 'expired' },
          round([]),
          round([]),
          rewrite('unused-minutes', null),
        ],
        reaches: ['past the lifetime'],
        reasons: ['expired'],
      },
      {
        name: 'reload past the lifetime',
        definition: 'reviewer',
        setup: defined('first', ['Files', 'Tools'], null),
        acts: [
          round([]),
          round([]),
          { kind: 'wait', duration: '2h', makes: 'expired' },
          ...defined('second', ['Files', 'Tools'], null),
          { kind: 'command', args: ['reload-session'], makes: 'system-changed' },
          round([]),
          round([]),
        ],
        reaches: ['past the lifetime, and the system prompt changed'],
        reasons: [],
      },
      {
        name: 'manual compaction past the lifetime',
        trigger: '60',
        acts: [
          ...Array.from({ length: 7 }, () => round([], 100_000)),
          { kind: 'wait', duration: '2h', makes: 'expired' },
          { kind: 'command', args: ['send-input', '--text', '/compact'], makes: null },
          round([]),
          round([]),
        ],
        reaches: ['a compaction', 'past the lifetime, and the first after a compaction'],
        reasons: [],
      },
      {
        name: 'condition flips',
        acts: [round([]), { kind: 'goal', examiner: { chain: 'examiner', event: 'first' } }],
        reaches: [],
        reasons: [],
      },
    ]
    // The short tier leaves three to the full one: with them it ran past four minutes.
    const kept = [
      'reload over a long history',
      'reload over a long history, under the share',
      'three dispatched at once',
      'three dispatched at once, none waiting',
      'left past the lifetime, history long, not compacted',
      'reload past the lifetime',
      'manual compaction past the lifetime',
    ]
    expect(plan.workload).toEqual({
      suite: 'cache',
      generator: 2,
      tier: 'short',
      scenarios: every.filter(scenario => !kept.includes(scenario.name)),
      apart: '2h',
    })
    const full = (CACHE.plan('full').workload as { scenarios: Scenario[] }).scenarios
    expect(full.map(scenario => scenario.name)).toEqual(every.map(scenario => scenario.name))
    expect(full.filter(scenario => kept.includes(scenario.name))).toEqual(
      every.filter(scenario => kept.includes(scenario.name)),
    )
    expect(plan.assembly).toEqual({
      server: 'harness-server-lab',
      definition: 'coding',
      model: 'anthropic/claude-haiku-5.5 through the scripted gateway, its prefix cache simulated',
      examinerModel: 'anthropic/claude-haiku-5.5',
      storage: { backend: 'sqlite', journalMode: 'wal', synchronous: 'before-effects' },
      compactionTrigger: '20',
    })
    expect(plan.settings).toEqual({ journalMode: 'wal', synchronous: 'full' })
    expect(plan.release).toBe(true)
    expect(() => CACHE.plan('huge')).toThrow('cache has no tier huge')
    // The other assembly: the default model of the release, whose upstream caches by itself.
    expect(CACHE.tiers).toEqual([
      'short',
      'full',
      'warmth',
      'rewrite',
      'automatic',
      'space',
      'space-1',
      'space-2',
      'space-3',
      'space-4',
      'space-automatic',
      'pilot',
      'sample',
    ])
    const walked = (CACHE.plan('rewrite').workload as { scenarios: Scenario[] }).scenarios
    expect(walked.map(scenario => scenario.name)).toEqual([
      'reload over a long history',
      'reload over a long history, under the share',
      'model switch over a long history',
      'left past the lifetime, history long',
      'left past the lifetime, history long, not compacted',
    ])
    // The four parts are the whole, each scenario in one of them.
    const namesOf = (tier: string): string[] =>
      (CACHE.plan(tier).workload as { scenarios: { name: string }[] }).scenarios.map(
        each => each.name,
      )
    const parts = ['space-1', 'space-2', 'space-3', 'space-4'].flatMap(namesOf)
    expect(parts.toSorted()).toEqual(namesOf('space').toSorted())
    expect(new Set(parts).size).toBe(parts.length)
    const other = CACHE.plan('automatic')
    expect(other.assembly).toEqual({
      ...(plan.assembly as object),
      examinerModel: null,
      model:
        'the default model of the release through the scripted gateway, its prefix cache simulated',
    })
    const told = other.workload as { scenarios: { name: string }[] }
    expect(told.scenarios.map(scenario => scenario.name)).toEqual(['extension', 'compaction'])
    expect(told.scenarios).toEqual((plan.workload as typeof told).scenarios.slice(0, 2))
    // The paths decide which changes `perf affected` names this suite for.
    expect(CACHE.paths).toEqual([
      'packages/context',
      'packages/model',
      'packages/session',
      'packages/agent',
      'packages/tool',
      'packages/dispatch',
      'packages/storage',
      'apps/harness-server/src',
      'benchmarks/src',
    ])
    expect(CACHE.limits.join(' ')).toContain('the price list of Anthropic')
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
    expect(() => usagePageOf('{}')).toThrow('no usage records were read')
  })

  it('take a count that is not known, or not there, as nothing, and a write that is known as what it says', () => {
    const one = {
      ...entry('2026-12-09T01:00:00.000Z', 'main', measured),
      usage: [
        { name: 'input', state: 'unknown', lexeme: '7' },
        { name: 'cache-write', state: 'known', lexeme: '12' },
      ],
    }
    expect(usagePageOf(JSON.stringify({ body: { entries: [one] } })).records).toEqual([
      { ...record('2026-12-09T01:00:00.000Z'), input: 0, read: 0, written: 12 },
    ])
  })

  it('hold no account of the cache unless one was measured and says what was lost', () => {
    const { lost, ...unsaid } = measured
    const entries = [
      entry('2026-12-09T01:00:00.000Z', 'main', undefined),
      entry('2026-12-09T02:00:00.000Z', 'main', unsaid),
      entry('2026-12-09T03:00:00.000Z', 'main', { kind: 'unmeasured', lost }),
    ]
    expect(
      usagePageOf(JSON.stringify({ body: { entries } })).records.map(each => each.cache),
    ).toEqual([null, null, null])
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

  it('are ordered by the moment they were sent, and two of one moment stay as they were read', async () => {
    const [early, noon, late] = [
      '2026-12-09T01:00:00.000Z',
      '2026-12-09T02:00:00.000Z',
      '2026-12-09T03:00:00.000Z',
    ]
    const of = (at: string, purpose: string): UsageRecord => ({ ...record(at), purpose })
    const records = [
      of(noon, 'a'),
      of(late, 'b'),
      of(noon, 'c'),
      of(early, 'd'),
      of(late, 'e'),
      of(noon, 'f'),
    ]
    const read = await everyPage(async () => ({ records, next: null }))
    expect(read.map(each => each.purpose)).toEqual(['d', 'a', 'c', 'f', 'b', 'e'])
  })

  it('give up on a listing that never ends, after fifty pages', async () => {
    let pages = 0
    await expect(
      everyPage(async () => {
        pages += 1
        return { records: [], next: 'again' }
      }),
    ).rejects.toThrow('the usage records did not end within 50 pages')
    expect(pages).toBe(50)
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

  it('ends in the name it is given, so two labs of one run stand side by side at one length', () => {
    const [one, other] = [placeIn('/tmp/perf-a1b2c3', '0'), placeIn('/tmp/perf-a1b2c3', '1')]
    expect([one.length, other.length]).toEqual([PLACE_LENGTH, PLACE_LENGTH])
    expect([one.slice(-2), other.slice(-2)]).toEqual(['l0', 'l1'])
    expect(one.slice(0, -1)).toBe(other.slice(0, -1))
    expect(() => placeIn(`/${'d'.repeat(PLACE_LENGTH - 3)}`, '1')).toThrow(
      'is too long for a lab directory of 160 bytes',
    )
  })

  it('is refused under a directory too deep to leave room for a name', () => {
    expect(() => placeIn(`/${'d'.repeat(PLACE_LENGTH - 2)}`)).toThrow(
      'is too long for a lab directory of 160 bytes',
    )
  })
})

describe('the labs a run of the cache suite starts', () => {
  const scenario = (name: string, requestBytes?: string): Scenario => ({
    name,
    ...(requestBytes === undefined ? {} : { requestBytes }),
    acts: [],
    reaches: [],
    reasons: [],
  })

  it('are one for the scenarios that ask nothing of it and one for each limit of a request a scenario names, each holding its scenarios in their order', () => {
    const [a, b, c, d, e] = [
      scenario('a'),
      scenario('b', '1000'),
      scenario('c'),
      scenario('d', '2000'),
      scenario('e', '1000'),
    ]
    expect(labsOf([a!, b!, c!, d!, e!])).toEqual([
      { requestBytes: undefined, scenarios: [a, c] },
      { requestBytes: '1000', scenarios: [b, e] },
      { requestBytes: '2000', scenarios: [d] },
    ])
    expect(labsOf([])).toEqual([])
  })

  it('are one more for each trigger a scenario names: such a scenario does not run beside those of the default', () => {
    const [a, c] = [scenario('a'), scenario('c')]
    const due = { ...c!, trigger: '60' }
    expect(labsOf([a!, due])).toEqual([
      { requestBytes: undefined, scenarios: [a] },
      { requestBytes: undefined, trigger: '60', scenarios: [due] },
    ])
    // The scenarios with a long history ask the same of their lab, and run in one.
    const full = (CACHE.plan('full').workload as { scenarios: Scenario[] }).scenarios
    expect(
      labsOf(full)
        .filter(lab => lab.trigger !== undefined)
        .map(lab => [lab.trigger, lab.scenarios.map(each => each.name)]),
    ).toEqual([
      [
        '60',
        [
          'reload over a long history',
          'reload over a long history, under the share',
          'manual compaction',
          'model switch over a long history',
          'left past the lifetime, history long',
          'left past the lifetime, history long, not compacted',
          'manual compaction past the lifetime',
        ],
      ],
    ])
  })

  it('joins what two acts before one request make of it: past the lifetime with a change, and nothing the cost model has no cell for', () => {
    expect(bothOf(undefined, 'expired')).toBe('expired')
    expect(bothOf('expired', 'system-changed')).toBe('expired+system-changed')
    expect(bothOf('system-changed', 'expired')).toBe('expired+system-changed')
    expect(bothOf('expired', 'tools-changed')).toBe('expired+tools-changed')
    expect(bothOf('expired', 'rewritten')).toBe('expired+rewritten')
    expect(bothOf('expired', 'expired')).toBe('expired')
    expect(() => bothOf('expired', 'spliced')).toThrow('no cell for expired and spliced')
    expect(() => bothOf('system-changed', 'tools-changed')).toThrow('no cell for')
    // The first request to another model continues none, whether or not an entry ran out before it.
    expect(bothOf('expired', 'first')).toBe('first')
    expect(bothOf('first', 'expired')).toBe('first')
    expect(() => bothOf('first', 'system-changed')).toThrow('no cell for')
  })

  it('what a scenario made happen passes over a summary to the request after it, and stays where no summary is', () => {
    const main = { account: { purpose: 'main' } } as never
    const summary = { account: { purpose: 'summary' } } as never
    expect(madeOf({ 1: 'system-changed' }, [main, summary, main, main])).toEqual({
      2: 'system-changed',
    })
    expect(madeOf({ 1: 'system-changed' }, [main, main, main])).toEqual({ 1: 'system-changed' })
    expect(madeOf({ 0: 'first', 2: 'expired' }, [main, main, summary, summary, main])).toEqual({
      0: 'first',
      2: 'expired',
      3: 'expired',
      4: 'expired',
    })
    expect(madeOf({ 3: 'spliced' }, [main, main])).toEqual({ 3: 'spliced' })
    // A lifetime that ran out is of the upstream: the summary after it reads nothing either, and writes nothing.
    expect(madeOf({ 2: 'expired' }, [main, main, summary, main, main])).toEqual({
      2: 'expired',
      3: 'expired',
    })
    expect(madeOf({ 1: 'expired', 2: 'system-changed' }, [main, main, main])).toEqual({
      1: 'expired',
      2: 'system-changed',
    })
    expect(madeOf({ 1: 'expired+system-changed' }, [main, summary, main])).toEqual({
      1: 'expired',
      2: 'expired+system-changed',
    })
  })

  it('a change of the tools that waits shows in the first request whose two layers are worked out anew: the one after a summary, or the one a rewriting reload names', () => {
    const main = { account: { purpose: 'main' } } as never
    const summary = { account: { purpose: 'summary' } } as never
    // It waits from request 1 on; the compaction comes later: the request after the summary holds the tools as they are now.
    expect(madeOf({}, [main, main, main, summary, main, main], [1])).toEqual({ 4: 'tools-changed' })
    // No compaction and no reload: it waits to the end, and no request shows it.
    expect(madeOf({}, [main, main, main], [1])).toEqual({})
    // The layers are worked out when the request is made: a compaction that ran alone before the resident came counts too.
    expect(madeOf({}, [main, summary, main, main], [2])).toEqual({ 2: 'tools-changed' })
    expect(madeOf({}, [main, summary, main, main], [3])).toEqual({})
    expect(madeOf({}, [main, summary, main, summary, main], [3])).toEqual({ 4: 'tools-changed' })
    // A reload that rewrites the definition works the layers out anew: the tools changed with the system.
    expect(madeOf({ 2: 'system-changed' }, [main, main, main, main], [1])).toEqual({
      2: 'tools-changed',
    })
    expect(madeOf({ 2: 'expired+system-changed' }, [main, main, summary, main], [1])).toEqual({
      2: 'expired',
      3: 'expired+tools-changed',
    })
    // Past the lifetime, then a compaction: both hold of the request after the summary.
    expect(madeOf({ 2: 'expired' }, [main, main, summary, main], [1])).toEqual({
      2: 'expired',
      3: 'expired+tools-changed',
    })
    // The first request of another model reads nothing whatever changed, and the change waits no longer.
    expect(madeOf({ 2: 'first' }, [main, main, summary, main, summary, main], [1])).toEqual({
      3: 'first',
    })
    expect(madeOf({}, [main, main, main, main], [1], [3])).toEqual({ 3: 'tools-changed' })
    // It shows once: a later compaction rewrites the history only.
    expect(madeOf({}, [main, summary, main, summary, main], [0])).toEqual({ 2: 'tools-changed' })
    // A reload that changes nothing of what is there keeps the layers: the change waits on.
    expect(madeOf({ 3: 'spliced' }, [main, main, main, main], [1])).toEqual({ 3: 'spliced' })
  })

  it('are three for the short tier: the scenario that leaves an image out and the one with a long history run alone', () => {
    const short = (CACHE.plan('short').workload as { scenarios: Scenario[] }).scenarios
    const long = [
      'manual compaction',
      'model switch over a long history',
      'left past the lifetime, history long',
    ]
    const alone = ['image left out', ...long]
    expect(labsOf(short).map(lab => lab.scenarios.map(each => each.name))).toEqual([
      short.map(each => each.name).filter(name => !alone.includes(name)),
      ['image left out'],
      long,
    ])
  })
})

describe('the tenant the command line is logged in as', () => {
  it('is read from the state directory of the client, and a login without one is refused', () => {
    const home = mkdtempSync(join(tmpdir(), 'cache-spec-'))
    try {
      writeFileSync(join(home, 'login.json'), JSON.stringify({ tenantId: 'tenant/person/abc' }))
      expect(loggedIn(home)).toBe('tenant/person/abc')
      writeFileSync(join(home, 'login.json'), JSON.stringify({ loginProof: 'p' }))
      expect(() => loggedIn(home)).toThrow('the login of the client names no tenant')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('the sessions a printed list holds', () => {
  it('are given the earliest first, and a print without a list is refused', () => {
    const printed = JSON.stringify({
      body: {
        sessions: [
          { session: 'later', createdAt: '2026-12-09T02:00:00.000Z' },
          { session: 'earlier', createdAt: '2026-12-09T01:00:00.000Z' },
          { session: 'undated', createdAt: null },
        ],
      },
    })
    expect(childrenOf(printed)).toEqual(['undated', 'earlier', 'later'])
    expect(() => childrenOf('{"body":{}}')).toThrow('no sessions were listed')
    expect(() => childrenOf('{}')).toThrow('no sessions were listed')
  })

  it('stay as they were listed where two were made at one moment', () => {
    const [early, late] = ['2026-12-09T01:00:00.000Z', '2026-12-09T02:00:00.000Z']
    const sessions = [
      { session: 'a', createdAt: late },
      { session: 'b', createdAt: early },
      { session: 'c', createdAt: late },
      { session: 'd', createdAt: early },
      { session: 'e', createdAt: late },
    ]
    expect(childrenOf(JSON.stringify({ body: { sessions } }))).toEqual(['b', 'd', 'a', 'c', 'e'])
  })
})

describe('a goal as the goal protocol answers it', () => {
  it('gives the standing its state says, settled only where it says settled, and the session that examines for it', () => {
    expect(goalOf({ goal: { state: { status: 'settled' }, examiner: 'ses_x' } })).toEqual({
      settled: true,
      status: 'settled',
      examiner: 'ses_x',
    })
    expect(goalOf({ goal: { state: { status: 'paused' }, examiner: 'ses_y' } })).toEqual({
      settled: false,
      status: 'paused',
      examiner: 'ses_y',
    })
    expect(goalOf({ goal: { state: { status: 'active' }, examiner: 7 } })).toEqual({
      settled: false,
      status: 'active',
      examiner: undefined,
    })
  })

  it('says there is no goal, and names no session, where there is none, no state of one, or no answer', () => {
    const none = { settled: false, status: 'no goal', examiner: undefined }
    expect([goalOf(null), goalOf({ goal: null }), goalOf({ goal: {} })]).toEqual([none, none, none])
  })
})

describe('walking one scenario of the cache suite', () => {
  const LIST = { tool: 'Files', arguments: { command: 'list', params: { path: '.' } } }
  const round = { kind: 'round', shape: { steps: [] } } as const
  const scenario: Scenario = {
    name: 'expiry',
    acts: [
      round,
      { kind: 'wait', duration: '30m', makes: null },
      round,
      { kind: 'wait', duration: '2h', makes: 'expired' },
      { kind: 'round', shape: { steps: [[LIST]] } },
    ],
    reaches: ['past the lifetime'],
    reasons: ['expired'],
  }
  const sentOf = (tokens: number) => ({ tokens, tools: 120, fixed: 200, marked: tokens, best: 0 })
  const line = (step: number | null, tokens?: number): StepLine =>
    ({ step, ...(tokens === undefined ? {} : { wire: sentOf(tokens) }) }) as StepLine
  const account = (tokens: number): UsageRecord => request(tokens, 0).account
  // Step 0 answers for a dispatched session; steps 1 to 4 are the first and the last step of rounds 15 and 16.
  const SCRIPT = {
    places: [
      null,
      { round: 15, step: 1 },
      { round: 15, step: 'end' },
      { round: 16, step: 1 },
      { round: 16, step: 'end' },
    ],
    chains: ['child'],
  } as const
  const TERMINAL = '#9 run.terminal: run-1 ended: completed\n'
  // What the report of a dispatched session leaves in the one that dispatched it, once a run took it.
  const REPORT =
    '#8 message.delivered: This is background call b1 (Agents dispatch: hand work over)\n'

  // A lab and a client that keep what was asked of them: each input makes the requests `answers` names for it.
  function staged(
    answers: readonly (readonly StepLine[])[],
    usage: (session: string) => readonly UsageRecord[],
    over: Readonly<{
      children?: readonly string[]
      histories?: Readonly<Record<string, string>>
      /** What a command prints as its body, by its first word. */
      prints?: Readonly<Record<string, object>>
      /** The files that are there once the scenario was walked. */
      left?: readonly string[]
      /** What each call of a protocol answers as its body, in turn, by its path. */
      answers?: Record<string, object[]>
    }> = {},
  ) {
    // What the lab saw before the scenario began: a request, and one that found no step.
    const steps: StepLine[] = [line(1, 50), line(null, 60)]
    const log: string[] = []
    let sent = 0
    return {
      log,
      lab: {
        steps: () => steps,
        workspace: { directory: '/lab/workspace', laidOut: ['notes.md'] },
        skip: async (duration: string) => void log.push(`skip ${duration}`),
      },
      client: {
        omne: async (args: readonly string[]) => {
          log.push(`omne ${args.join(' ')}`)
          const stdout = JSON.stringify({ body: over.prints?.[args[0] ?? ''] ?? {} })
          return { status: args[0] === 'refuse' ? 1 : 0, stdout, stderr: 'it was refused\n' }
        },
        enter: async () => void log.push('enter'),
        open: async (definition: string, model?: string) => {
          log.push(`open ${definition} ${String(model)}`)
          return 's1'
        },
        send: async (session: string, text: string, attach: readonly string[] = []) => {
          log.push([`send ${session} ${text}`, ...attach].join(' + '))
          steps.push(...(answers[sent] ?? []))
          sent += 1
          return `input-${String(sent)}`
        },
        answered: async (session: string, input: string) => void log.push(`answered ${input}`),
        usage: async (session: string) => {
          log.push(`usage ${session}`)
          return usage(session)
        },
        history: async (session: string, dispatched = false) => {
          if (dispatched !== (session !== 's1'))
            throw new Error(`${session} read as the wrong kind`)
          return over.histories?.[session] ?? 'the history'
        },
        children: async () => over.children ?? [],
        call: async (path: string, body: object) => {
          log.push(`call ${path} ${JSON.stringify(body)}`)
          return (over.answers?.[path] ?? [{}]).shift() ?? {}
        },
      },
      roundsBefore: 14,
      script: SCRIPT,
      model: 'anthropic/claude-haiku-5.5' as string | undefined,
      directory: '/lab/scene',
      files: {
        write: (file: string, data: string | Uint8Array) =>
          void log.push(`write ${file} ${String(data.length)}`),
        exists: (file: string) => over.left?.includes(file) ?? false,
        reset: (directory: string, laidOut: readonly string[]) =>
          void log.push(`reset ${directory} ${laidOut.join(',')}`),
      },
      accountsMs: 1_000,
      settleMs: 1_000,
    }
  }

  it('begins past the lifetime of what came before, in a session of its own on the model of the suite, and does each of its acts in turn', async () => {
    const stage = staged([[line(1, 1000)], [line(2, 1100)], [line(3, 1200), line(4, 1400)]], () => [
      account(1000),
      account(1100),
      account(1200),
      account(1400),
    ])
    const { run, history } = await runScenario({ ...stage, scenario })
    expect(stage.log).toEqual([
      'reset /lab/workspace notes.md',
      'skip 2h',
      'enter',
      'open coding anthropic/claude-haiku-5.5',
      'send s1 please work mk-round-0015',
      'answered input-1',
      'skip 30m',
      'send s1 please work mk-round-0016',
      'answered input-2',
      'skip 2h',
      'send s1 please work mk-round-0017',
      'answered input-3',
      // Read again once they agree: a request on its way would show in the second reading.
      'usage s1',
      'usage s1',
    ])
    // The requests the lab saw before the scenario began are not its requests; the wait that changes nothing
    // names no event, the one past the lifetime names the request after it.
    expect(run).toEqual({
      name: 'expiry',
      chains: [
        {
          name: 'main',
          requests: [1000, 1100, 1200, 1400].map(tokens => ({
            sent: sentOf(tokens),
            account: account(tokens),
          })),
          continues: null,
          events: { 2: 'expired' },
        },
      ],
      reaches: ['past the lifetime'],
    })
    expect(history).toBe('the history')
  })

  it('runs a command of the client on the session, names the request after it, and refuses to go on when the command fails', async () => {
    const commanded: Scenario = {
      ...scenario,
      acts: [
        round,
        { kind: 'command', args: ['select-model', '--model', 'm2'], makes: 'first' },
        round,
      ],
    }
    const stage = staged([[line(1, 1000)], [line(2, 1100)]], () => [account(1000), account(1100)])
    const { run } = await runScenario({ ...stage, scenario: commanded })
    expect(stage.log).toContain('omne select-model --model m2 --session s1')
    expect(run.chains[0]?.events).toEqual({ 1: 'first' })
    const refused: Scenario = {
      ...scenario,
      acts: [{ kind: 'command', args: ['refuse'], makes: 'first' }],
    }
    await expect(runScenario({ ...staged([], () => []), scenario: refused })).rejects.toThrow(
      'omne refuse of expiry: it was refused',
    )
  })

  it('takes a command the product refuses today as refused with the status the scenario names, and refuses to go on once it ends otherwise', async () => {
    const refusedToday = (ends: number): Scenario => ({
      ...scenario,
      acts: [
        round,
        { kind: 'command', args: ['refuse', '--text', '/x'], ends, makes: null },
        round,
      ],
    })
    const stage = staged([[line(1, 1000)], [line(2, 1100)]], () => [account(1000), account(1100)])
    const { run } = await runScenario({ ...stage, scenario: refusedToday(1) })
    expect(stage.log).toContain('omne refuse --text /x --session s1')
    expect(run.chains[0]?.requests).toHaveLength(2)
    await expect(
      runScenario({ ...staged([[line(1, 1000)]], () => []), scenario: refusedToday(3) }),
    ).rejects.toThrow('omne refuse of expiry ended with 1, not with 3: it was refused')
    const accepted: Scenario = {
      ...scenario,
      acts: [{ kind: 'command', args: ['select-model'], ends: 3, makes: null }],
    }
    await expect(runScenario({ ...staged([], () => []), scenario: accepted })).rejects.toThrow(
      'omne select-model of expiry ended with 0, not with 3',
    )
  })

  const forking: Scenario = {
    name: 'fork',
    acts: [round, { ...round, children: [{ chain: 'child', event: 'tools-changed' }] }],
    reaches: [],
    reasons: ['tool-set'],
  }

  it('gives a dispatched session a chain of its own, which continues the request that dispatched it', async () => {
    // Round 15 is two requests; in round 16 the first step dispatches, the child answers twice between the
    // requests of the session that dispatched it.
    const answers = [
      [line(1, 800), line(2, 900)],
      [line(3, 1000), line(0, 1150), line(4, 1100), line(0, 1250), line(4, 1200)],
    ]
    const accounts: Readonly<Record<string, readonly UsageRecord[]>> = {
      s1: [800, 900, 1000, 1100, 1200].map(account),
      c1: [1150, 1250].map(account),
    }
    const stage = staged(answers, session => accounts[session] ?? [], {
      children: ['c1'],
      histories: { s1: `${REPORT}${TERMINAL.repeat(3)}`, c1: TERMINAL },
    })
    const { run } = await runScenario({ ...stage, scenario: forking })
    expect(run.chains).toEqual([
      {
        name: 'main',
        requests: [800, 900, 1000, 1100, 1200].map(tokens => ({
          sent: sentOf(tokens),
          account: account(tokens),
        })),
        continues: null,
        events: {},
      },
      {
        name: 'child',
        requests: [1150, 1250].map(tokens => ({ sent: sentOf(tokens), account: account(tokens) })),
        // The third request of the main chain is the one the first step of round 16 answered.
        continues: 2,
        events: { 0: 'tools-changed' },
      },
    ])
    expect(stage.log.filter(each => each.startsWith('usage'))).toEqual([
      'usage s1',
      'usage s1',
      'usage c1',
      'usage c1',
    ])
  })

  it('gives each session dispatched in one step its own chain, found by the word its instruction holds, and lets a chain that begins a chain of its own continue nothing', async () => {
    const delegating: Scenario = {
      name: 'three',
      acts: [
        {
          ...round,
          children: [
            { chain: 'one', event: 'first', marker: 'word alpha', delayMs: 100 },
            { chain: 'two', event: 'first', marker: 'word bravo', delayMs: 200 },
          ],
        },
      ],
      reaches: [],
      reasons: [],
    }
    // Steps 5 and 6 of the script answer the two sessions; their requests come in the other order.
    const script = {
      places: [...SCRIPT.places, null, null],
      chains: ['child', 'main', 'main', 'main', 'main', 'one', 'two'],
    }
    const answers = [[line(1, 1000), line(6, 720), line(5, 710), line(2, 1100), line(2, 1200)]]
    const accounts: Readonly<Record<string, readonly UsageRecord[]>> = {
      s1: [1000, 1100, 1200].map(account),
      c1: [account(720)],
      c2: [account(710)],
    }
    // The sessions are listed in the order they were made, which is not the order of the calls.
    const stage = staged(answers, session => accounts[session] ?? [], {
      children: ['c1', 'c2'],
      histories: {
        s1: `${REPORT.repeat(2)}${TERMINAL.repeat(3)}`,
        c1: `Reply with the single word bravo.\n${TERMINAL}`,
        c2: `Reply with the single word alpha.\n${TERMINAL}`,
      },
    })
    const { run } = await runScenario({ ...stage, script, scenario: delegating })
    expect(run.chains.slice(1)).toEqual([
      {
        name: 'one',
        requests: [{ sent: sentOf(710), account: account(710) }],
        continues: null,
        events: { 0: 'first' },
      },
      {
        name: 'two',
        requests: [{ sent: sentOf(720), account: account(720) }],
        continues: null,
        events: { 0: 'first' },
      },
    ])
    const lost = staged(answers, session => accounts[session] ?? [], {
      children: ['c1', 'c2'],
      histories: {
        s1: `${REPORT.repeat(2)}${TERMINAL.repeat(3)}`,
        c1: TERMINAL,
        c2: `word alpha\n${TERMINAL}`,
      },
    })
    const { run: partial } = await runScenario({
      ...lost,
      script,
      scenario: delegating,
      accountsMs: 0,
    })
    expect(partial.chains[2]?.mismatch).toBe(
      'two: 1 requests, and no session to read their accounts from: the wait of 1 s for it ran out, with no reason given',
    )
  })

  it('starts from the workspace the lab was laid out with, before anything of the scenario happens', async () => {
    const stage = staged([[line(1, 1000)]], () => [account(1000)])
    await runScenario({ ...stage, scenario: { ...scenario, acts: [round] } })
    // A session that writes a file anew would be refused by a leftover of the same name from a scenario before.
    expect(stage.log[0]).toBe('reset /lab/workspace notes.md')
  })

  it('sets a goal on the session, waits until the session that examines for it ended its run, and gives that session a chain of its own', async () => {
    const flipping: Scenario = {
      name: 'flip',
      acts: [
        round,
        {
          kind: 'goal',
          examiner: { chain: 'examiner', event: 'first', later: { 2: 'tools-changed' } },
        },
      ],
      reaches: [],
      reasons: ['tool-set'],
    }
    // Step 5 of the script answers the examining session, step 6 the session that works on the goal.
    const script = {
      places: [...SCRIPT.places, null, null],
      chains: ['child', 'main', 'main', 'main', 'main', 'examiner', 'main'],
    }
    const answers = [
      [line(2, 900)],
      [line(6, 1000), line(5, 300), line(5, 320), line(2, 1100), line(5, 330)],
    ]
    const accounts: Readonly<Record<string, readonly UsageRecord[]>> = {
      s1: [900, 1000, 1100].map(account),
      x1: [300, 320, 330].map(account),
    }
    const active = { goal: { state: { status: 'active' }, examiner: null } }
    // The goal goes on by itself once the examiner hands in: a walk that waited for it to settle would wait in vain.
    const settled = { goal: { state: { status: 'paused' }, examiner: 'x1' } }
    const stage = staged(answers, session => accounts[session] ?? [], {
      histories: { s1: TERMINAL.repeat(2), x1: TERMINAL },
      answers: { 'goal/v1/read-goal': [{ goal: null }, active, settled] },
    })
    // Setting the goal starts a run of the session, as an input does.
    const send = stage.client.send
    stage.client.call = async (path: string, body: object) => {
      stage.log.push(`call ${path} ${JSON.stringify(body)}`)
      if (path === 'goal/v1/write-goal') await send('s1', 'the goal')
      return (
        (path === 'goal/v1/read-goal' ? [{ goal: null }, active, settled][reads++] : {}) ?? settled
      )
    }
    let reads = 0
    const { run } = await runScenario({ ...stage, script, scenario: flipping })
    expect(stage.log.filter(each => each.startsWith('call'))).toEqual([
      `call goal/v1/write-goal ${JSON.stringify({
        session: 's1',
        operation: 'cache-flip',
        proposal: {
          kind: 'set',
          draft: {
            purpose: 'leave a file',
            criteria: [
              {
                statement: 'made.txt is there',
                evidence: { kind: 'examination', method: 'list the directory' },
              },
            ],
          },
        },
        words: null,
      })}`,
      'call goal/v1/read-goal {"session":"s1"}',
      'call goal/v1/read-goal {"session":"s1"}',
      'call goal/v1/read-goal {"session":"s1"}',
    ])
    expect(run.chains).toEqual([
      {
        name: 'main',
        requests: [900, 1000, 1100].map(tokens => ({
          sent: sentOf(tokens),
          account: account(tokens),
        })),
        continues: null,
        events: {},
      },
      {
        name: 'examiner',
        requests: [300, 320, 330].map(tokens => ({
          sent: sentOf(tokens),
          account: account(tokens),
        })),
        continues: null,
        events: { 0: 'first', 2: 'tools-changed' },
      },
    ])
  })

  it('ends a scenario that sets a goal only once the goal drives its session no more, not when the examiner hands in', async () => {
    const flipping: Scenario = {
      name: 'flip',
      acts: [round, { kind: 'goal', examiner: { chain: 'examiner', event: 'first' } }],
      reaches: [],
      reasons: [],
    }
    const script = {
      places: [...SCRIPT.places, null, null],
      chains: ['child', 'main', 'main', 'main', 'main', 'examiner', 'main'],
    }
    const stage = staged([[line(2, 900)], [line(6, 1000), line(5, 300)]], session =>
      session === 's1' ? [900, 1000].map(account) : [account(300)],
    )
    const STARTED = '#3 run.started: run-1 began\n'
    // Each read of the goal finds it a step further: handed in while still active; stopped with a round of its own
    // going on; quiet. A walk that took the hand-in for the end would go on at the first.
    const steps = [
      { status: 'active', session: STARTED.repeat(2) + TERMINAL.repeat(2) },
      { status: 'paused', session: STARTED.repeat(3) + TERMINAL.repeat(2) },
      { status: 'paused', session: STARTED.repeat(3) + TERMINAL.repeat(3) },
    ]
    let reads = 0
    const send = stage.client.send
    stage.client.call = async (path: string) => {
      if (path === 'goal/v1/write-goal') {
        await send('s1', 'the goal')
        return {}
      }
      const at = steps[Math.min(reads, steps.length - 1)]
      reads += 1
      return { goal: { state: { status: at?.status }, examiner: 'x1' } }
    }
    stage.client.history = async (session: string) =>
      session === 'x1' ? TERMINAL : (steps[Math.min(reads, steps.length) - 1]?.session ?? '')
    await runScenario({ ...stage, script, scenario: flipping })
    expect(reads).toBe(3)
  })

  it('says what the goal was doing when no examiner of it ended a run, and goes on when the wait runs out', async () => {
    const flipping: Scenario = {
      name: 'flip',
      acts: [{ kind: 'goal', examiner: { chain: 'examiner', event: 'first' } }],
      reaches: [],
      reasons: [],
    }
    const script = {
      places: [...SCRIPT.places, null],
      chains: ['child', 'main', 'main', 'main', 'main', 'examiner'],
    }
    const stage = staged([], () => [])
    // The examining session made a request, and the goal protocol never told of it.
    stage.client.call = async (path: string) => {
      if (path === 'goal/v1/write-goal') stage.lab.steps().push(line(5, 300))
      return { goal: null }
    }
    const { run } = await runScenario({
      ...stage,
      script,
      scenario: flipping,
      settleMs: 0,
      accountsMs: 0,
    })
    expect(run.chains[1]).toEqual({
      name: 'examiner',
      requests: [],
      continues: null,
      events: { 0: 'first' },
      mismatch:
        'examiner: 1 requests, and no session to read their accounts from: the wait of 0 s for it ran out, the goal is no goal with no examiner, and the session ended 0 of 1 with 0 going on',
    })
  })

  it('waits for the dispatched session to end a run and for the session that dispatched it to take its report', async () => {
    const STARTED = '#7 run.started: run-2\n'
    const RAN = `${STARTED}${TERMINAL}`.repeat(2)
    const histories: Record<string, string> = { s1: RAN, c1: '' }
    let listed = 0
    const stage = staged(
      [[line(2, 900)], [line(3, 1000), line(0, 1150), line(4, 1100)]],
      session => (session === 's1' ? [900, 1000, 1100].map(account) : [account(1150)]),
      { histories },
    )
    stage.client.children = async () => {
      listed += 1
      // The child shows at the second look and ends at the third; its report starts a run of the parent at the
      // fourth, is delivered at the fifth, and that run ends at the sixth.
      if (listed >= 3) histories['c1'] = TERMINAL
      if (listed === 4) histories['s1'] = `${RAN}${STARTED}`
      if (listed === 5) histories['s1'] = `${RAN}${STARTED}${REPORT}`
      if (listed >= 6) histories['s1'] = `${RAN}${STARTED}${REPORT}${TERMINAL}`
      return listed >= 2 ? ['c1'] : []
    }
    const { run } = await runScenario({ ...stage, scenario: forking })
    expect(listed).toBe(6)
    expect(run.chains.map(chain => chain.requests.length)).toEqual([3, 1])
  })

  it('takes a report that came while a round ran as taken by that round: no run more is waited for', async () => {
    // The report is delivered inside a run that was counted, and three reports may be taken by two runs.
    const histories: Record<string, string> = { s1: `${REPORT}${TERMINAL.repeat(2)}`, c1: TERMINAL }
    let listed = 0
    const stage = staged(
      [[line(2, 900)], [line(3, 1000), line(0, 1150), line(4, 1100)]],
      session => (session === 's1' ? [900, 1000, 1100].map(account) : [account(1150)]),
      { histories },
    )
    stage.client.children = async () => {
      listed += 1
      return ['c1']
    }
    await runScenario({ ...stage, scenario: forking })
    expect(listed).toBe(1)
  })

  it('says so when a dispatched session never showed, and goes on when the wait runs out', async () => {
    const stage = staged([[line(2, 900)], [line(3, 1000), line(0, 1150)]], () =>
      [900, 1000].map(account),
    )
    const { run } = await runScenario({ ...stage, scenario: forking, settleMs: 0, accountsMs: 0 })
    expect(run.chains[1]).toEqual({
      name: 'child',
      requests: [],
      continues: 1,
      events: { 0: 'tools-changed' },
      mismatch:
        'child: 1 requests, and no session to read their accounts from: the wait of 0 s for it ran out, with no reason given',
    })
  })

  it('opens its session on the default model of the release when the assembly names none', async () => {
    const stage = staged([[line(1, 1000)]], () => [account(1000)])
    await runScenario({ ...stage, model: undefined, scenario: { ...scenario, acts: [round] } })
    expect(stage.log).toContain('open coding undefined')
  })

  it('reads the accounts again until there is a measured one for every request', async () => {
    const pending = { ...account(1100), cache: null }
    const reads = [[account(1000)], [account(1000), pending], [account(1000), account(1100)]]
    let read = 0
    const two: Scenario = { ...scenario, acts: [round, round] }
    const stage = staged([[line(1, 1000)], [line(2, 1100)]], () => reads[read++] ?? reads[2]!)
    const { run } = await runScenario({ ...stage, scenario: two })
    expect(read).toBe(4)
    expect(run.chains[0]?.requests.map(each => each.account.cache === null)).toEqual([false, false])
    expect('mismatch' in (run.chains[0] ?? {})).toBe(false)
  })

  it('reads both books again until they agree and stay as they are: a request the gateway told of late is laid beside its account', async () => {
    const lines: StepLine[] = [line(1, 1000)]
    const late = staged([lines], () => {
      reads += 1
      // The account of the second request is there before the gateway tells of that request.
      if (reads === 2) late.lab.steps().push(line(2, 1100))
      return [account(1000), account(1100)]
    })
    let reads = 0
    const { run } = await runScenario({ ...late, scenario: { ...scenario, acts: [round] } })
    expect(run.chains[0]?.requests.map(each => each.sent)).toEqual([sentOf(1000), sentOf(1100)])
    expect('mismatch' in (run.chains[0] ?? {})).toBe(false)

    // Books that agree and then both grow by one are read on, not taken at the first agreement.
    const growing = staged([[line(1, 1000)]], () => {
      grown += 1
      if (grown === 1) queueMicrotask(() => growing.lab.steps().push(line(2, 1100)))
      return grown === 1 ? [account(1000)] : [account(1000), account(1100)]
    })
    let grown = 0
    const { run: both } = await runScenario({
      ...growing,
      scenario: { ...scenario, acts: [round] },
    })
    expect(both.chains[0]?.requests).toHaveLength(2)
  })

  it('tells from which request on the text holds how long a held tool ran: the one after it was let go', async () => {
    const stage = staged([[line(1, 1000)], [line(2, 1100)], [line(4, 1300)]], () => [
      ...[1000, 1100, 1200, 1300].map(account),
      { ...account(1100), keepAlive: true as const },
    ])
    const steps = stage.lab.steps() as StepLine[]
    const lab = {
      ...stage.lab,
      skip: async (duration: string) =>
        void (duration === '1s' && steps.push({ ...line(2, 1100), maxTokens: 1 })),
    }
    const files = {
      ...stage.files,
      write: (file: string) => void (file.endsWith('.released') && steps.push(line(3, 1200))),
    }
    const held = { ...round, held: { skips: ['1s', '2s'] } }
    const holding: Scenario = { ...scenario, acts: [round, held, round], keeps: 1 }
    const { run } = await runScenario({ ...stage, lab, files, scenario: holding })
    expect(run.chains[0]?.requests.map(each => each.sent.tokens)).toEqual([1000, 1100, 1200, 1300])
    expect(run.timed).toBe(2)
  })

  it('says how many requests and how many accounts there are when the accounts never come', async () => {
    const two: Scenario = { ...scenario, acts: [round, round] }
    const stage = staged([[line(1, 1000)], [line(2, 1100)]], () => [account(1000)])
    const { run } = await runScenario({ ...stage, scenario: two, accountsMs: 0 })
    expect(run.chains[0]?.mismatch).toBe('2 requests, 1 accounts')
    expect(run.chains[0]?.requests).toHaveLength(1)
    // With no time to wait the accounts are read once.
    expect(stage.log.filter(each => each === 'usage s1')).toEqual(['usage s1'])
    // More accounts than requests is no agreement either.
    const more = staged([[line(1, 1000)], []], () => [account(1000), account(1100)])
    const over = await runScenario({ ...more, scenario: two, accountsMs: 0 })
    expect(over.run.chains[0]?.mismatch).toBe('1 requests, 2 accounts')
  })

  it('refuses a run in which a model request found no step of the script', async () => {
    const two: Scenario = { ...scenario, acts: [round, round] }
    const stage = staged([[line(1, 1000)], [line(null, 1100)]], () => [
      account(1000),
      account(1100),
    ])
    await expect(runScenario({ ...stage, scenario: two })).rejects.toThrow(
      '1 model requests of expiry found no step of the script',
    )
    expect(stage.log).not.toContain('usage s1')
  })

  it('takes a request line that carries no shape of the wire as a request the upstream refused: its account is unmeasured, and it is no request of the scenario', async () => {
    const two: Scenario = {
      ...scenario,
      acts: [round, { ...round, makes: 'spliced' }, { ...round, makes: 'expired' }],
    }
    const refused = { ...account(0), cache: null }
    const stage = staged([[line(1, 1000)], [line(3), line(2, 1100)], [line(4, 1200)]], () => [
      account(1000),
      refused,
      account(1100),
      account(1200),
    ])
    const { run } = await runScenario({ ...stage, scenario: two })
    expect(run.chains[0]?.requests).toEqual([
      { sent: sentOf(1000), account: account(1000) },
      { sent: sentOf(1100), account: account(1100) },
      { sent: sentOf(1200), account: account(1200) },
    ])
    // What a round makes names the first of its requests that was answered: the refused one is not counted.
    expect(run.chains[0]?.events).toEqual({ 1: 'spliced', 2: 'expired' })
    expect('mismatch' in (run.chains[0] ?? {})).toBe(false)
    // Agreed on the first reading: the unmeasured account of the refused request is not waited for.
    expect(stage.log.filter(each => each === 'usage s1')).toEqual(['usage s1', 'usage s1'])
  })

  it('says so when the request the upstream refused has a measured account, or has none', async () => {
    const two: Scenario = { ...scenario, acts: [round, round] }
    const lines = [[line(1, 1000)], [line(3), line(2, 1100)]]
    const measured = staged(lines, () => [account(1000), account(1050), account(1100)])
    const { run } = await runScenario({ ...measured, scenario: two, accountsMs: 0 })
    expect(run.chains[0]?.mismatch).toBe(
      'request 2 was refused by the upstream and has a measured account',
    )
    const short = staged(lines, () => [account(1000), account(1100)])
    const less = await runScenario({ ...short, scenario: two, accountsMs: 0 })
    expect(less.run.chains[0]?.mismatch).toBe('3 requests, 2 accounts')
  })

  it('prepares what the scenario needs before its session is opened under the definition it names: files under its directory, commands of the tenant', async () => {
    const prepared: Scenario = {
      ...scenario,
      definition: 'reviewer',
      setup: [
        { kind: 'files', files: { 'reviewer/AGENT.md': 'You review.' } },
        {
          kind: 'command',
          of: 'tenant',
          args: ['asset', 'create', 'AgentDefinition:reviewer', '--dir', '{dir}/reviewer'],
          makes: null,
        },
      ],
      acts: [round],
    }
    const stage = staged([[line(1, 1000)]], () => [account(1000)])
    await runScenario({ ...stage, scenario: prepared })
    expect(stage.log.slice(0, 7)).toEqual([
      'reset /lab/workspace notes.md',
      'skip 2h',
      'enter',
      'write /lab/scene/reviewer/AGENT.md 11',
      'omne asset create AgentDefinition:reviewer --dir /lab/scene/reviewer',
      'open reviewer anthropic/claude-haiku-5.5',
      'send s1 please work mk-round-0015',
    ])
  })

  it('keeps what a command printed and puts it where a later command names it, and writes files between rounds', async () => {
    const kept: Scenario = {
      ...scenario,
      setup: [
        {
          kind: 'command',
          of: 'tenant',
          args: ['workspace', 'register', '{dir}/held'],
          keeps: ['workspace', 'instance'],
          makes: null,
        },
      ],
      acts: [
        {
          kind: 'command',
          args: ['select-resource', '--workspace', '{workspace}', '--instance', '{instance}'],
          makes: null,
        },
        round,
        { kind: 'files', files: { 'note.md': 'later' } },
        {
          kind: 'command',
          of: 'tenant',
          args: ['destroy', '{workspace}', '--yes'],
          makes: 'spliced',
        },
        round,
      ],
    }
    const stage = staged([[line(1, 1000)], [line(2, 1100)]], () => [account(1000), account(1100)], {
      prints: { workspace: { workspace: 'wsp_1', instance: 'wsi_1' } },
    })
    const { run } = await runScenario({ ...stage, scenario: kept })
    expect(stage.log.filter(each => /^(omne|write) /u.test(each))).toEqual([
      'omne workspace register /lab/scene/held',
      'omne select-resource --workspace wsp_1 --instance wsi_1 --session s1',
      'write /lab/scene/note.md 5',
      'omne destroy wsp_1 --yes',
    ])
    expect(run.chains[0]?.events).toEqual({ 1: 'spliced' })
    const unknown: Scenario = {
      ...scenario,
      acts: [{ kind: 'command', args: ['select-resource', '{nothing}'], makes: null }],
    }
    await expect(runScenario({ ...staged([], () => []), scenario: unknown })).rejects.toThrow(
      'expiry names {nothing}, which no command before it printed',
    )
    const silent: Scenario = {
      ...scenario,
      acts: [{ kind: 'command', args: ['list'], keeps: ['workspace'], makes: null }],
    }
    await expect(runScenario({ ...staged([], () => []), scenario: silent })).rejects.toThrow(
      'omne list of expiry printed no workspace',
    )
  })

  it('names its directory in the text of a file it writes, and refuses a run that did not leave the file it says it leaves', async () => {
    const leaving: Scenario = {
      ...scenario,
      setup: [{ kind: 'files', files: { 'probe.mjs': 'write("{dir}/probe.ran")' } }],
      acts: [round],
      leaves: 'probe.ran',
    }
    const texts: string[] = []
    const stage = staged([[line(1, 1000)]], () => [account(1000)], {
      left: ['/lab/scene/probe.ran'],
    })
    const files = {
      ...stage.files,
      write: (_: string, data: string | Uint8Array) => void texts.push(String(data)),
    }
    await runScenario({ ...stage, files, scenario: leaving })
    expect(texts).toEqual(['write("/lab/scene/probe.ran")'])
    const idle = staged([[line(1, 1000)]], () => [account(1000)])
    await expect(runScenario({ ...idle, scenario: leaving })).rejects.toThrow(
      'expiry left no probe.ran: what it is there to walk through did not happen',
    )
  })

  it('attaches to a round the images it names: each a file of its own under the directory of the scenario, no two the same', async () => {
    const pictured: Scenario = {
      ...scenario,
      acts: [
        { ...round, images: 2 },
        { ...round, images: 1 },
      ],
    }
    const written: Record<string, Uint8Array> = {}
    const stage = staged([[line(1, 1000)], [line(2, 1100)]], () => [account(1000), account(1100)])
    const files = {
      ...stage.files,
      write: (file: string, data: string | Uint8Array) => {
        if (typeof data === 'string') throw new Error('an image is bytes')
        written[file] = data
      },
    }
    await runScenario({ ...stage, files, scenario: pictured })
    expect(stage.log.filter(each => each.startsWith('send'))).toEqual([
      'send s1 please work mk-round-0015 + /lab/scene/image-1.png + /lab/scene/image-2.png',
      'send s1 please work mk-round-0016 + /lab/scene/image-3.png',
    ])
    const images = Object.values(written).map(image => Buffer.from(image))
    expect(images.map(image => image.subarray(1, 4).toString('latin1'))).toEqual([
      'PNG',
      'PNG',
      'PNG',
    ])
    expect(new Set(images.map(image => image.toString('base64'))).size).toBe(3)
    for (const image of images) expect(Math.abs(image.length - 30_000)).toBeLessThan(900)
  })
})

describe('whether a session took the reports of those it dispatched', () => {
  it('is that each was delivered to the model and no run goes on, however many runs took them', async () => {
    const { reportsTaken } = await import('../src/trajectory.ts')
    const report = (n: number) =>
      `#${String(n)} message.delivered: This is background call b${String(n)} (Agents dispatch: x)`
    const [started, ended] = ['#1 run.started: Run r', '#2 run.terminal: Run r ended']
    const history = (...lines: string[]) => lines.join('\n')
    // Three reports taken by two runs.
    const taken = history(
      started,
      ended,
      started,
      report(1),
      report(2),
      ended,
      started,
      report(3),
      ended,
    )
    expect(reportsTaken(taken, 3)).toBe(true)
    expect(reportsTaken(taken, 4)).toBe(false)
    // The last run still goes on.
    expect(reportsTaken(history(started, ended, started, report(1), report(2), report(3)), 3)).toBe(
      false,
    )
    // What a person said is delivered too, and is no report.
    expect(reportsTaken(history(started, '#3 message.delivered: please work', ended), 1)).toBe(
      false,
    )
    expect(reportsTaken('', 0)).toBe(true)
  })
})
