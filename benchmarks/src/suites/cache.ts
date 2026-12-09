import { mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import {
  judgeCount,
  type Control,
  type Gate,
  type Measured,
  type Reading,
  type Suite,
} from '@omne-harness/perf-harness'
import { coverageGate } from '../coverage.ts'
import { clientOf, type Client, type UsageRecord } from '../driver/client.ts'
import { startLab, type Lab } from '../driver/lab.ts'
import { inputOf, LIST, scriptOf, SUMMARY_WORDS, type RoundShape } from '../script.ts'
import { digestsOf } from '../trajectory.ts'
import { expectedOf, PRICES, relativeCost, type Event, type Sent } from './cache-model.ts'

const GENERATOR = 1
const MODEL = 'anthropic/claude-haiku-5.5'
const TRIGGER = '20'
// Longer than the lifetime of any mark: what a scenario left upstream is gone before the next begins.
const APART = '2h'
const LONG_INPUT = 100_000
const ROUND_MS = 900_000
const ACCOUNTS_MS = 30_000
const ACCOUNTS_POLL_MS = 200
const SUMMARY = { when: { has: [SUMMARY_WORDS] }, text: { seed: 9, bytes: 2000 } }

export const PLACE_LENGTH = 160

/**
 * A directory under `base` whose path is of one length wherever `base` is. The product tells the model where it
 * runs, so a request is as long as that path: with one length the counts do not move with where the checkout lies.
 */
export function placeIn(base: string): string {
  const room = PLACE_LENGTH - base.length - 1
  if (room < 1)
    throw new Error(
      `${base} is too long for a lab directory of ${String(PLACE_LENGTH)} bytes: the counts of the cache suite would move with it`,
    )
  return join(base, 'l'.repeat(room))
}

/** One model request: what the gateway saw of it on the wire, and the account the product gave of it. */
export type Request = Readonly<{ sent: Sent; account: UsageRecord }>

export type ScenarioRun = Readonly<{
  name: string
  requests: readonly Request[]
  /** The request the clock was moved past the lifetime before, counted from 0; null when it never was. */
  waitedBefore: number | null
  /** The kinds of request the scenario is there to walk through, by their label. */
  reaches: readonly string[]
  /** Why the accounts could not be laid beside the requests, when they could not. */
  mismatch?: string
}>

export type CacheRun = Readonly<{
  scenarios: readonly ScenarioRun[]
  digests: readonly string[]
  kinds: Readonly<Record<string, number>>
  entryKinds: readonly string[]
  wallMs: number
}>

type Cache = NonNullable<UsageRecord['cache']>
type Accounted = Request & Readonly<{ cache: Cache }>
type Placed = Readonly<{ request: Accounted; event: Event; label: string; continued: Sent | null }>

const SUMMARY_LABEL = 'the summary of a compaction'
const LABELS: Readonly<Record<Event, string>> = {
  first: 'the first of a chain',
  extends: 'extends',
  rewritten: 'the first after a compaction',
  expired: 'past the lifetime',
}

const isSummary = (request: Request): boolean => request.account.purpose === 'summary'

/** How each request stands to the one before it. A summary writes nothing: what it left is what the request before it left. */
function placedOf(requests: readonly Accounted[], waitedBefore: number | null): readonly Placed[] {
  return requests.map((request, index) => {
    const before = requests[index - 1]
    const event: Event =
      before === undefined
        ? 'first'
        : isSummary(request)
          ? 'extends'
          : isSummary(before)
            ? 'rewritten'
            : index === waitedBefore
              ? 'expired'
              : 'extends'
    return {
      request,
      event,
      label: isSummary(request) ? SUMMARY_LABEL : LABELS[event],
      continued: before?.sent ?? null,
    }
  })
}

const whole = (account: UsageRecord): number => account.input + account.read + account.written

/** The requests of a scenario, each with its measured account, or why the two books do not agree. */
function accountedOf(scenario: ScenarioRun): readonly Accounted[] | string {
  if (scenario.mismatch !== undefined) return scenario.mismatch
  const accounted: Accounted[] = []
  for (const [index, { sent, account }] of scenario.requests.entries()) {
    const at = `request ${String(index + 1)}`
    if (account.cache === null) return `${at} has no measured cache account`
    if (whole(account) !== sent.tokens)
      return `${at} is ${String(sent.tokens)} tokens on the wire and ${String(whole(account))} in its account`
    accounted.push({ sent, account, cache: account.cache })
  }
  return accounted
}

const QUANTITIES = [
  ['cache read', 'read'],
  ['cache lost for a reason given', 'declared'],
  ['cache lost as expired', 'expired'],
  ['cache lost for no reason given', 'unexplained'],
] as const

type Judgment = Readonly<{ gates: readonly Gate[]; controls: readonly Control[] }>

function countGates(scenario: string, placed: Placed, index: number): Judgment {
  const { sent, cache } = placed.request
  const expected = expectedOf({ event: placed.event, sent, continued: placed.continued })
  const measured = { read: cache.read, ...cache.lost }
  const judged = QUANTITIES.map(([quantity, key]) => {
    const name = `${quantity}, ${scenario}, request ${String(index + 1)} (${placed.label})`
    const expectation = { value: expected[key], from: expected.from, budget: expected[key] }
    const verdict = judgeCount(measured[key], expectation)
    const gate: Gate = {
      name,
      from: expected.from,
      state: verdict.state,
      detail:
        verdict.state === 'pass'
          ? `measured ${String(verdict.measured)}, expected ${String(verdict.expected)}`
          : verdict.reason,
    }
    // No account holds more than the request itself: one token more than the request must fail.
    const samples = [
      ['pass', expectation.value],
      ['fail', sent.tokens + 1],
    ] as const
    const controls = samples.map(([must, value]): Control => ({
      gate: name,
      expected: must,
      state: judgeCount(value, expectation).state,
      detail: `${String(value)} against ${String(expectation.value)}`,
    }))
    return { gate, controls }
  })
  return {
    gates: judged.map(each => each.gate),
    controls: judged.flatMap(each => each.controls),
  }
}

const BOOKS =
  'the two books of the suite: the request lines of the gateway and the usage records of the product, one for one'

function scenarioGates(scenario: ScenarioRun): Judgment {
  const accounted = accountedOf(scenario)
  const name = `the accounts of ${scenario.name} are those of the requests the gateway saw`
  if (typeof accounted === 'string')
    return {
      gates: [{ name, from: BOOKS, state: 'blocked', detail: accounted }],
      controls: [],
    }
  const aligned: Gate = {
    name,
    from: BOOKS,
    state: 'pass',
    detail: `${String(accounted.length)} requests, each the size of its account`,
  }
  const placed = placedOf(accounted, scenario.waitedBefore)
  const judged = placed.map((each, index) => countGates(scenario.name, each, index))
  const reached = scenario.reaches.map((label): Gate => {
    const found = placed.filter(each => each.label === label).length
    return {
      name: `the scenario ${scenario.name} reached ${label}`,
      from: 'the scenario itself: what it is there to walk through',
      state: found > 0 ? 'pass' : 'blocked',
      detail: `${String(found)} of its ${String(placed.length)} requests`,
    }
  })
  return {
    gates: [aligned, ...reached, ...judged.flatMap(each => each.gates)],
    controls: judged.flatMap(each => each.controls),
  }
}

const count = (name: string, value: number): Reading => ({
  name,
  kind: 'count',
  unit: 'tokens',
  value,
})

function readingsOf(scenario: ScenarioRun): readonly Reading[] {
  const measured = scenario.requests.flatMap(({ account, sent }) =>
    account.cache === null ? [] : [{ account, sent, cache: account.cache }],
  )
  const each = measured.flatMap(({ account, sent, cache }, index) => {
    const at = `${scenario.name}, request ${String(index + 1)}`
    return [
      count(`tokens of the request, ${at}`, sent.tokens),
      count(`cache read, ${at}`, cache.read),
      count(`cache written, ${at}`, account.written),
      count(`cache lost for a reason given, ${at}`, cache.lost.declared),
      count(`cache lost as expired, ${at}`, cache.lost.expired),
      count(`cache lost to the upstream, ${at}`, cache.lost.upstream),
      count(`cache lost for no reason given, ${at}`, cache.lost.unexplained),
    ]
  })
  const read = measured.reduce((sum, { cache }) => sum + cache.read, 0)
  const lost = measured.reduce(
    (sum, { cache }) =>
      sum + cache.lost.declared + cache.lost.expired + cache.lost.upstream + cache.lost.unexplained,
    0,
  )
  const cost = measured.reduce((sum, { account }) => sum + relativeCost(account), 0)
  return [
    ...each,
    {
      name: `hit efficiency, ${scenario.name}`,
      kind: 'ratio',
      unit: 'read over read and lost',
      // Nothing read and nothing lost is no efficiency: the division then gives no number.
      value: read / (read + lost),
    },
    {
      name: `relative cost in input tokens, ${scenario.name}`,
      kind: 'ratio',
      unit: 'input tokens',
      value: cost,
    },
  ]
}

export type Scenario = Readonly<{
  name: string
  rounds: readonly RoundShape[]
  waitBeforeRound: number | null
  reaches: readonly string[]
}>

const LISTING: RoundShape = { steps: [[LIST]] }
const listing = (count: number): RoundShape[] => Array.from({ length: count }, () => LISTING)
const long = (count: number): RoundShape[] =>
  Array.from({ length: count }, () => ({ steps: [], inputBytes: LONG_INPUT }))

const scenariosOf = (extension: number, compaction: number): readonly Scenario[] => [
  { name: 'extension', rounds: listing(extension), waitBeforeRound: null, reaches: [] },
  {
    name: 'compaction',
    rounds: long(compaction),
    waitBeforeRound: null,
    reaches: [SUMMARY_LABEL],
  },
  { name: 'expiry', rounds: [{ steps: [] }, LISTING], waitBeforeRound: 1, reaches: [] },
]

const TIERS: Readonly<Record<string, readonly Scenario[]>> = {
  short: scenariosOf(2, 12),
  full: scenariosOf(8, 24),
}

function tierOf(name: string): readonly Scenario[] {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`cache has no tier ${name}`)
  return tier
}

export function measuredOf(run: CacheRun): Measured {
  const judged = run.scenarios.map(scenarioGates)
  return {
    readings: run.scenarios.flatMap(readingsOf),
    gates: [
      ...judged.flatMap(each => each.gates),
      coverageGate(run.entryKinds, Object.keys(run.kinds)),
    ],
    controls: judged.flatMap(each => each.controls),
    digests: [...run.digests],
  }
}

/** The accounts of a session once there is one for every request the gateway saw, or what there is when the wait runs out. */
async function accountsOf(
  client: Pick<Client, 'usage'>,
  session: string,
  requests: number,
  waitMs: number,
): Promise<readonly UsageRecord[]> {
  const deadline = performance.now() + waitMs
  for (;;) {
    const accounts = await client.usage(session)
    const settled = accounts.length >= requests && accounts.every(account => account.cache !== null)
    if (settled || performance.now() > deadline) return accounts
    await new Promise(done => setTimeout(done, ACCOUNTS_POLL_MS))
  }
}

/** Walks one scenario in a session of its own, and lays the accounts of the product beside the requests the gateway saw. */
export async function runScenario(
  given: Readonly<{
    lab: Pick<Lab, 'skip' | 'steps'>
    client: Pick<Client, 'session' | 'send' | 'answered' | 'usage' | 'history'>
    scenario: Scenario
    roundsBefore: number
    accountsMs: number
  }>,
): Promise<Readonly<{ run: ScenarioRun; history: string }>> {
  const { lab, client, scenario } = given
  await lab.skip(APART)
  const session = await client.session('coding', MODEL)
  const opened = lab.steps().length
  const sentSoFar = (): readonly Sent[] =>
    lab
      .steps()
      .slice(opened)
      .flatMap(line => (line.wire === undefined ? [] : [line.wire]))
  let waitedBefore: number | null = null
  for (const [index, shape] of scenario.rounds.entries()) {
    if (index === scenario.waitBeforeRound) {
      await lab.skip(APART)
      waitedBefore = sentSoFar().length
    }
    const input = await client.send(session, inputOf(given.roundsBefore + index + 1, shape))
    await client.answered(session, input, ROUND_MS)
  }
  const unanswered = lab
    .steps()
    .slice(opened)
    .filter(line => line.step === null).length
  if (unanswered > 0)
    throw new Error(
      `${String(unanswered)} model requests of ${scenario.name} found no step of the script`,
    )
  const sent = sentSoFar()
  const accounts = await accountsOf(client, session, sent.length, given.accountsMs)
  const requests = sent.flatMap((each, index) => {
    const account = accounts[index]
    return account === undefined ? [] : [{ sent: each, account }]
  })
  return {
    run: {
      name: scenario.name,
      requests,
      waitedBefore,
      reaches: scenario.reaches,
      ...(sent.length === accounts.length
        ? {}
        : {
            mismatch: `${String(sent.length)} requests, ${String(accounts.length)} accounts`,
          }),
    },
    history: await client.history(session),
  }
}

async function runCache(
  place: Parameters<Suite['measure']>[1],
  scenarios: readonly Scenario[],
): Promise<CacheRun> {
  const { script } = scriptOf(
    scenarios.flatMap(scenario => scenario.rounds),
    [SUMMARY],
  )
  const directory = placeIn(realpathSync(place.dataDirectory))
  mkdirSync(directory)
  const lab = await startLab({
    root: place.root,
    directory,
    script: { ...script, cache: true },
    compactionTrigger: TRIGGER,
  })
  try {
    const client = clientOf({ root: place.root, directory, server: lab.server })
    const from = performance.now()
    const runs: ScenarioRun[] = []
    const digests: string[] = []
    const kinds: Record<string, number> = {}
    let roundsBefore = 0
    for (const scenario of scenarios) {
      const { run, history } = await runScenario({
        lab,
        client,
        scenario,
        roundsBefore,
        accountsMs: ACCOUNTS_MS,
      })
      roundsBefore += scenario.rounds.length
      runs.push(run)
      const read = digestsOf(history)
      digests.push(...read.digests)
      for (const [kind, seen] of Object.entries(read.kinds)) kinds[kind] = (kinds[kind] ?? 0) + seen
    }
    const wallMs = performance.now() - from
    return { scenarios: runs, digests, kinds, entryKinds: await lab.entryKinds(), wallMs }
  } finally {
    await lab.stop()
  }
}

export const CACHE: Suite = {
  id: 'cache',
  title:
    'one session through each event that changes the beginning of a request: how much the prefix cache of the upstream reads, and which kind of loss the rest is',
  tiers: Object.keys(TIERS),
  paths: [
    'packages/context',
    'packages/model',
    'packages/session',
    'packages/agent',
    'packages/tool',
    'packages/dispatch',
    'packages/storage',
    'apps/harness-server/src',
    'benchmarks/src',
  ],
  limits: [
    'The upstream is the simulation of the scripted gateway. It holds what was measured of one upstream on 2026-12-07 and is replayed against a recording of that upstream; what a real upstream reads under the traffic of others on the same key is not here.',
    `The model is ${MODEL} on the Messages engine, whose requests carry cache marks. A model whose upstream caches by itself is not in this assembly.`,
    `A token is four bytes of a block of the request. The product tells the model where it runs, so the lab of this suite runs in a directory whose path is ${String(PLACE_LENGTH)} bytes wherever the checkout lies, and the counts do not move with it. They were not compared between kinds of machine.`,
    `The relative cost is the tokens of every request priced over an input token that is not cached (read ${String(PRICES.read)}, written ${String(PRICES.written)}; ${PRICES.from}). It gates nothing.`,
    'A compaction is due at a fifth of the window of the model, and each scenario begins two hours after the one before, past the lifetime of every entry.',
  ],
  plan: name => ({
    workload: {
      suite: 'cache',
      generator: GENERATOR,
      tier: name,
      scenarios: tierOf(name).map(scenario => ({
        name: scenario.name,
        rounds: scenario.rounds.map(round => ({
          steps: round.steps.map(calls => calls.map(call => JSON.stringify(call))),
          inputBytes: round.inputBytes ?? null,
        })),
        waitBeforeRound: scenario.waitBeforeRound,
        reaches: [...scenario.reaches],
      })),
      apart: APART,
    },
    assembly: {
      server: 'harness-server-lab',
      definition: 'coding',
      model: `${MODEL} through the scripted gateway, its prefix cache simulated`,
      storage: { backend: 'sqlite', journalMode: 'wal', synchronous: 'before-effects' },
      compactionTrigger: TRIGGER,
    },
    settings: { journalMode: 'wal', synchronous: 'full' },
    release: true,
  }),
  measure: async (name, place) => measuredOf(await runCache(place, tierOf(name))),
  sample: async (name, place) => {
    const run = await runCache(place, tierOf(name))
    return { digests: [...run.digests], measures: { 'wall ms': run.wallMs } }
  },
}
