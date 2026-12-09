import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import {
  childrenOf,
  everyPage,
  loggedIn,
  usagePageOf,
  type UsageRecord,
} from '../src/driver/client.ts'
import type { StepLine } from '../src/driver/lab.ts'
import type { Event } from '../src/suites/cache-model.ts'
import {
  CACHE,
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
const REASONS = ['none', 'compaction', 'expired', 'tool-set']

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
): ChainRun => ({ name: 'main', requests, continues: null, events })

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
    const known = ['none', 'compaction', 'expired', 'tool-set']
    expect(gateOf({ ...run(), reasons: known }, REASONS_GATE)?.state).toBe('pass')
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
        { ...plain, child: { chain: 'child', event: 'tools-changed' } },
      ],
      reaches: [],
      reasons: [],
    },
  ]

  it('answers the rounds of every scenario in turn, after the steps that answer a summary and a dispatched session', () => {
    const { script, places } = scriptedOf(scenarios)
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
      child: null,
    })
    const LIST = '{"tool":"Files","arguments":{"command":"list","params":{"path":"."}}}'
    const SPAWN =
      '{"tool":"Agents","arguments":{"command":"dispatch","intent":"hand one piece of work to a forked agent","params":{"mode":"spawn","instruction":"Reply with the single word done."}}}'
    expect(plan.workload).toEqual({
      suite: 'cache',
      generator: 2,
      tier: 'short',
      scenarios: [
        {
          name: 'extension',
          acts: [round([[LIST]]), round([[LIST]])],
          reaches: [],
          reasons: ['none'],
        },
        {
          name: 'compaction',
          acts: Array.from({ length: 12 }, () => round([], 100_000)),
          reaches: ['the summary of a compaction'],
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
          name: 'fork',
          acts: [{ ...round([[SPAWN]]), child: { chain: 'child', event: 'tools-changed' } }],
          reaches: ['the tools changed'],
          reasons: ['tool-set'],
        },
        {
          name: 'fork under another definition',
          acts: [
            {
              ...round([[SPAWN.replace('"mode":"spawn",', '"mode":"spawn","agent":"assistant",')]]),
              child: { chain: 'child', event: 'tools-changed' },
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
              args: ['select-model', '--model', 'anthropic/claude-sonnet-5.5'],
              makes: 'first',
            },
            round([[LIST]]),
          ],
          reaches: [],
          reasons: [],
        },
      ],
      apart: '2h',
    })
    expect(plan.assembly).toEqual({
      server: 'harness-server-lab',
      definition: 'coding',
      model: 'anthropic/claude-haiku-5.5 through the scripted gateway, its prefix cache simulated',
      storage: { backend: 'sqlite', journalMode: 'wal', synchronous: 'before-effects' },
      compactionTrigger: '20',
    })
    expect(plan.settings).toEqual({ journalMode: 'wal', synchronous: 'full' })
    expect(plan.release).toBe(true)
    expect(() => CACHE.plan('huge')).toThrow('cache has no tier huge')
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

  // A lab and a client that keep what was asked of them: each input makes the requests `answers` names for it.
  function staged(
    answers: readonly (readonly StepLine[])[],
    usage: (session: string) => readonly UsageRecord[],
    over: Readonly<{
      children?: readonly string[]
      histories?: Readonly<Record<string, string>>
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
        skip: async (duration: string) => void log.push(`skip ${duration}`),
      },
      client: {
        omne: async (args: readonly string[]) => {
          log.push(`omne ${args.join(' ')}`)
          return { status: args[0] === 'refuse' ? 1 : 0, stdout: '', stderr: 'it was refused\n' }
        },
        session: async (definition?: string, model?: string) => {
          log.push(`session ${String(definition)} ${String(model)}`)
          return 's1'
        },
        send: async (session: string, text: string) => {
          log.push(`send ${session} ${text}`)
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
      },
      roundsBefore: 14,
      script: SCRIPT,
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
      'skip 2h',
      'session coding anthropic/claude-haiku-5.5',
      'send s1 please work mk-round-0015',
      'answered input-1',
      'skip 30m',
      'send s1 please work mk-round-0016',
      'answered input-2',
      'skip 2h',
      'send s1 please work mk-round-0017',
      'answered input-3',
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

  const forking: Scenario = {
    name: 'fork',
    acts: [round, { ...round, child: { chain: 'child', event: 'tools-changed' } }],
    reaches: [],
    reasons: ['tool-set'],
  }

  it('gives a dispatched session a chain of its own, which continues the request that dispatched it', async () => {
    // Round 15 is one request; in round 16 the first step dispatches, the child answers twice between the
    // requests of the session that dispatched it.
    const answers = [
      [line(2, 900)],
      [line(3, 1000), line(0, 1150), line(4, 1100), line(0, 1250), line(4, 1200)],
    ]
    const accounts: Readonly<Record<string, readonly UsageRecord[]>> = {
      s1: [900, 1000, 1100, 1200].map(account),
      c1: [1150, 1250].map(account),
    }
    const stage = staged(answers, session => accounts[session] ?? [], {
      children: ['c1'],
      histories: { s1: TERMINAL.repeat(3), c1: TERMINAL },
    })
    const { run } = await runScenario({ ...stage, scenario: forking })
    expect(run.chains).toEqual([
      {
        name: 'main',
        requests: [900, 1000, 1100, 1200].map(tokens => ({
          sent: sentOf(tokens),
          account: account(tokens),
        })),
        continues: null,
        events: {},
      },
      {
        name: 'child',
        requests: [1150, 1250].map(tokens => ({ sent: sentOf(tokens), account: account(tokens) })),
        // The second request of the main chain is the one the first step of round 16 answered.
        continues: 1,
        events: { 0: 'tools-changed' },
      },
    ])
    expect(stage.log.filter(each => each.startsWith('usage'))).toEqual(['usage s1', 'usage c1'])
  })

  it('waits for the dispatched session to end a run and for its report to wake the session that dispatched it', async () => {
    const histories: Record<string, string> = { s1: TERMINAL.repeat(2), c1: '' }
    let listed = 0
    const stage = staged(
      [[line(2, 900)], [line(3, 1000), line(0, 1150), line(4, 1100)]],
      session => (session === 's1' ? [900, 1000, 1100].map(account) : [account(1150)]),
      { histories },
    )
    stage.client.children = async () => {
      listed += 1
      // The child shows at the second look, ends at the third, and its report wakes the parent at the fourth.
      if (listed >= 3) histories['c1'] = TERMINAL
      if (listed >= 4) histories['s1'] = TERMINAL.repeat(3)
      return listed >= 2 ? ['c1'] : []
    }
    const { run } = await runScenario({ ...stage, scenario: forking })
    expect(listed).toBe(4)
    expect(run.chains.map(chain => chain.requests.length)).toEqual([3, 1])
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
      mismatch: 'child: 1 requests, 0 accounts',
    })
  })

  it('reads the accounts again until there is a measured one for every request', async () => {
    const pending = { ...account(1100), cache: null }
    const reads = [[account(1000)], [account(1000), pending], [account(1000), account(1100)]]
    let read = 0
    const two: Scenario = { ...scenario, acts: [round, round] }
    const stage = staged([[line(1, 1000)], [line(2, 1100)]], () => reads[read++] ?? reads[2]!)
    const { run } = await runScenario({ ...stage, scenario: two })
    expect(read).toBe(3)
    expect(run.chains[0]?.requests.map(each => each.account.cache === null)).toEqual([false, false])
    expect('mismatch' in (run.chains[0] ?? {})).toBe(false)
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

  it('takes a request line that carries no shape of the wire as no request of the scenario', async () => {
    const two: Scenario = { ...scenario, acts: [round, round] }
    const stage = staged([[line(1)], [line(2, 1100)]], () => [account(1100)])
    const { run } = await runScenario({ ...stage, scenario: two })
    expect(run.chains[0]?.requests).toEqual([{ sent: sentOf(1100), account: account(1100) }])
    expect('mismatch' in (run.chains[0] ?? {})).toBe(false)
  })
})
