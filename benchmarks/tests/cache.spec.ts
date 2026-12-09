import { judged, outcomeOf } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import { everyPage, usagePageOf, type UsageRecord } from '../src/driver/client.ts'
import {
  CACHE,
  measuredOf,
  PLACE_LENGTH,
  placeIn,
  runScenario,
  type CacheRun,
  type Request,
  type Scenario,
} from '../src/suites/cache.ts'
import type { StepLine } from '../src/driver/lab.ts'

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
    {
      name: 'extension',
      requests: over['extension'] ?? EXTENSION,
      waitedBefore: null,
      reaches: [],
    },
    {
      name: 'compaction',
      requests: over['compaction'] ?? COMPACTION,
      waitedBefore: null,
      reaches: ['the summary of a compaction'],
    },
    { name: 'expiry', requests: over['expiry'] ?? EXPIRY, waitedBefore: 1, reaches: [] },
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

  const ALIGNED = 'the accounts of extension are those of the requests the gateway saw'
  const BOOKS =
    'the two books of the suite: the request lines of the gateway and the usage records of the product, one for one'
  const gateOf = (given: CacheRun, name: string) =>
    measuredOf(given).gates.find(gate => gate.name === name)

  it('say that the two books agree, request for request', () => {
    expect(gateOf(run(), ALIGNED)).toEqual({
      name: ALIGNED,
      from: BOOKS,
      state: 'pass',
      detail: '3 requests, each the size of its account',
    })
  })

  it('are blocked for a scenario whose accounts are not those of the requests the gateway saw, and say which request', () => {
    const one = run().scenarios[0]!
    const fewer = { ...run(), scenarios: [{ ...one, mismatch: '3 requests, 2 accounts' }] }
    expect(failing(fewer)).toEqual([`${ALIGNED}: blocked`])
    expect(gateOf(fewer, ALIGNED)).toMatchObject({ from: BOOKS, detail: '3 requests, 2 accounts' })
    expect(measuredOf(fewer).controls).toEqual([])
    const second = EXTENSION[1]!
    const unmeasured = [EXTENSION[0]!, { ...second, account: { ...second.account, cache: null } }]
    expect(failing(run({ extension: unmeasured }))).toEqual([`${ALIGNED}: blocked`])
    expect(gateOf(run({ extension: unmeasured }), ALIGNED)?.detail).toBe(
      'request 2 has no measured cache account',
    )
    const off = [EXTENSION[0]!, { ...second, sent: { tokens: 1301, fixed: 200, marked: 1301 } }]
    expect(failing(run({ extension: off }))).toEqual([`${ALIGNED}: blocked`])
    expect(gateOf(run({ extension: off }), ALIGNED)?.detail).toBe(
      'request 2 is 1301 tokens on the wire and 1300 in its account',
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

  it('take the request after a summary as the first after a compaction, and each request as continuing the one before it', () => {
    const names = gatesOf(run())
      .map(item => item.gate.name)
      .filter(name => name.startsWith('cache read, compaction'))
    expect(names).toEqual([
      'cache read, compaction, request 1 (the first of a chain)',
      'cache read, compaction, request 2 (extends)',
      'cache read, compaction, request 3 (the summary of a compaction)',
      'cache read, compaction, request 4 (the first after a compaction)',
      'cache read, compaction, request 5 (extends)',
    ])
    // A session that begins with a summary has a first request, not a request after a compaction.
    const begun = [
      request(1000, 0, { purpose: 'summary' }),
      request(1300, 200, { lost: { declared: 800 } }),
    ]
    expect(
      gatesOf(run({ extension: begun }))
        .map(item => item.gate.name)
        .filter(name => name.startsWith('cache read, extension')),
    ).toEqual([
      'cache read, extension, request 1 (the summary of a compaction)',
      'cache read, extension, request 2 (the first after a compaction)',
    ])
  })

  it('say what was measured against what was expected, and where the expectation comes from, when a gate fails', () => {
    const short = [EXTENSION[0]!, request(1300, 600, { lost: { upstream: 400 } }), EXTENSION[2]!]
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
  it('names a Messages model in its assembly and turns the cache simulation on', () => {
    const plan = CACHE.plan('short')
    expect(plan.assembly).toMatchObject({
      model: 'anthropic/claude-haiku-5.5 through the scripted gateway, its prefix cache simulated',
      compactionTrigger: '20',
    })
    const listing = {
      steps: [['{"tool":"Files","arguments":{"command":"list","params":{"path":"."}}}']],
      inputBytes: null,
    }
    const long = { steps: [], inputBytes: 100_000 }
    expect(plan.workload).toEqual({
      suite: 'cache',
      generator: 1,
      tier: 'short',
      scenarios: [
        { name: 'extension', rounds: [listing, listing], waitBeforeRound: null, reaches: [] },
        {
          name: 'compaction',
          rounds: Array.from({ length: 12 }, () => long),
          waitBeforeRound: null,
          reaches: ['the summary of a compaction'],
        },
        {
          name: 'expiry',
          rounds: [{ steps: [], inputBytes: null }, listing],
          waitBeforeRound: 1,
          reaches: [],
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

describe('walking one scenario of the cache suite', () => {
  const LIST = { tool: 'Files', arguments: { command: 'list', params: { path: '.' } } }
  const scenario: Scenario = {
    name: 'expiry',
    rounds: [{ steps: [] }, { steps: [[LIST]] }],
    waitBeforeRound: 1,
    reaches: ['past the lifetime'],
  }
  const line = (step: number | null, tokens?: number): StepLine =>
    ({
      step,
      ...(tokens === undefined ? {} : { wire: { tokens, fixed: 200, marked: tokens } }),
    }) as StepLine
  const account = (tokens: number): UsageRecord => request(tokens, 0).account

  // A lab and a client that keep what was asked of them: each input makes the requests `answers` names for it.
  function staged(answers: readonly (readonly StepLine[])[], usage: () => readonly UsageRecord[]) {
    // What the lab saw before the scenario began: a request, and one that found no step.
    const steps: StepLine[] = [line(0, 50), line(null, 60)]
    const log: string[] = []
    let sent = 0
    return {
      log,
      lab: {
        steps: () => steps,
        skip: async (duration: string) => void log.push(`skip ${duration}`),
      },
      client: {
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
        usage: async () => {
          log.push('usage')
          return usage()
        },
        history: async () => 'the history',
      },
      accountsMs: 1_000,
    }
  }

  it('begins past the lifetime of what came before, in a session of its own on the model of the suite, and counts its rounds on from those before', async () => {
    const stage = staged([[line(1, 1000)], [line(2, 1200), line(3, 1400)]], () => [
      account(1000),
      account(1200),
      account(1400),
    ])
    const { run, history } = await runScenario({ ...stage, scenario, roundsBefore: 14 })
    expect(stage.log).toEqual([
      'skip 2h',
      'session coding anthropic/claude-haiku-5.5',
      'send s1 please work mk-round-0015',
      'answered input-1',
      'skip 2h',
      'send s1 please work mk-round-0016',
      'answered input-2',
      'usage',
    ])
    // The request the lab saw before the scenario began is not one of its requests.
    expect(run).toEqual({
      name: 'expiry',
      requests: [
        { sent: { tokens: 1000, fixed: 200, marked: 1000 }, account: account(1000) },
        { sent: { tokens: 1200, fixed: 200, marked: 1200 }, account: account(1200) },
        { sent: { tokens: 1400, fixed: 200, marked: 1400 }, account: account(1400) },
      ],
      waitedBefore: 1,
      reaches: ['past the lifetime'],
    })
    expect(history).toBe('the history')
  })

  it('never waited when the scenario names no round to wait before', async () => {
    const stage = staged([[line(1, 1000)], [line(2, 1200)]], () => [account(1000), account(1200)])
    const { run } = await runScenario({
      ...stage,
      scenario: { ...scenario, waitBeforeRound: null },
      roundsBefore: 0,
    })
    expect(run.waitedBefore).toBeNull()
    expect(stage.log.filter(each => each.startsWith('skip'))).toEqual(['skip 2h'])
  })

  it('reads the accounts again until there is a measured one for every request', async () => {
    const pending = { ...account(1200), cache: null }
    const reads = [[account(1000)], [account(1000), pending], [account(1000), account(1200)]]
    let read = 0
    const stage = staged([[line(1, 1000)], [line(2, 1200)]], () => reads[read++] ?? reads[2]!)
    const { run } = await runScenario({ ...stage, scenario, roundsBefore: 0 })
    expect(read).toBe(3)
    expect(run.requests.map(each => each.account.cache === null)).toEqual([false, false])
    expect('mismatch' in run).toBe(false)
  })

  it('says how many requests and how many accounts there are when the accounts never come', async () => {
    const stage = staged([[line(1, 1000)], [line(2, 1200)]], () => [account(1000)])
    const { run } = await runScenario({ ...stage, scenario, roundsBefore: 0, accountsMs: 0 })
    expect(run.mismatch).toBe('2 requests, 1 accounts')
    // With no time to wait the accounts are read once.
    expect(stage.log.filter(each => each === 'usage')).toEqual(['usage'])
    expect(run.requests).toHaveLength(1)
    // More accounts than requests is no agreement either.
    const more = staged([[line(1, 1000)], []], () => [account(1000), account(1200)])
    const over = await runScenario({ ...more, scenario, roundsBefore: 0, accountsMs: 0 })
    expect(over.run.mismatch).toBe('1 requests, 2 accounts')
  })

  it('refuses a run in which a model request found no step of the script', async () => {
    const stage = staged([[line(1, 1000)], [line(null, 1200)]], () => [
      account(1000),
      account(1200),
    ])
    await expect(runScenario({ ...stage, scenario, roundsBefore: 0 })).rejects.toThrow(
      '1 model requests of expiry found no step of the script',
    )
    expect(stage.log).not.toContain('usage')
  })

  it('takes a request line that carries no shape of the wire as no request of the scenario', async () => {
    const stage = staged([[line(1)], [line(2, 1200)]], () => [account(1200)])
    const { run } = await runScenario({ ...stage, scenario, roundsBefore: 0 })
    expect(run.requests).toEqual([
      { sent: { tokens: 1200, fixed: 200, marked: 1200 }, account: account(1200) },
    ])
    expect(run.waitedBefore).toBe(0)
    expect('mismatch' in run).toBe(false)
  })
})
