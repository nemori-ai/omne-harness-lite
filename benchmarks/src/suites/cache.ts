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
import { startLab, type Lab, type StepLine } from '../driver/lab.ts'
import {
  inputOf,
  LIST,
  scriptOf,
  SUMMARY_WORDS,
  type Call,
  type Place,
  type RoundShape,
  type Script,
} from '../script.ts'
import { digestsOf } from '../trajectory.ts'
import { expectedOf, PRICES, relativeCost, type Event, type Sent } from './cache-model.ts'

const GENERATOR = 2
const MODEL = 'anthropic/claude-haiku-5.5'
const TRIGGER = '20'
// Longer than the lifetime of any mark: what a scenario left upstream is gone before the next begins.
const APART = '2h'
const LONG_INPUT = 100_000
const ROUND_MS = 900_000
const ACCOUNTS_MS = 30_000
const ACCOUNTS_POLL_MS = 200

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

export const MAIN = 'main'

/** The requests of one session of a scenario, in the order they were sent. */
export type ChainRun = Readonly<{
  /** `main` for the session the scenario opens, another name for a session it dispatches. */
  name: string
  requests: readonly Request[]
  /** The request of the main chain the first request of this chain continues, counted from 0; null: none. */
  continues: number | null
  /** What the scenario made happen before a request, by the request counted from 0. */
  events: Readonly<Record<number, Event>>
  /** Why the accounts could not be laid beside the requests, when they could not. */
  mismatch?: string
}>

export type ScenarioRun = Readonly<{
  name: string
  chains: readonly ChainRun[]
  /** The kinds of request the scenario is there to walk through, by their label. */
  reaches: readonly string[]
}>

export type CacheRun = Readonly<{
  scenarios: readonly ScenarioRun[]
  /** Every reason the product can give for a request to read less, as the lab tells them. */
  reasons: readonly string[]
  digests: readonly string[]
  kinds: Readonly<Record<string, number>>
  entryKinds: readonly string[]
  wallMs: number
}>

type Cache = NonNullable<UsageRecord['cache']>
type Accounted = Request & Readonly<{ cache: Cache }>
type Placed = Readonly<{
  at: string
  request: Accounted
  event: Event
  label: string
  continued: Sent | null
}>

const SUMMARY_LABEL = 'the summary of a compaction'
const LABELS: Readonly<Record<Event, string>> = {
  first: 'the first of a chain',
  extends: 'extends',
  rewritten: 'the first after a compaction',
  expired: 'past the lifetime',
  'tools-changed': 'the tools changed',
  'system-changed': 'the system prompt changed',
  spliced: 'the history was rewritten midway',
}

const isSummary = (request: Request): boolean => request.account.purpose === 'summary'

const atOf = (chain: string, index: number): string =>
  `${chain === MAIN ? '' : `${chain} `}request ${String(index + 1)}`

/**
 * How each request of a chain stands to the one before it: what the scenario made happen, or else what the
 * requests themselves tell. A summary writes nothing: what it left is what the request before it left.
 */
function placedOf(
  chain: ChainRun,
  requests: readonly Accounted[],
  continued: Sent | null,
): readonly Placed[] {
  return requests.map((request, index) => {
    const before = requests[index - 1]
    const from = before?.sent ?? continued
    const told: Event =
      from === null
        ? 'first'
        : before !== undefined && isSummary(before) && !isSummary(request)
          ? 'rewritten'
          : 'extends'
    const event = chain.events[index] ?? told
    return {
      at: atOf(chain.name, index),
      request,
      event,
      label: isSummary(request) ? SUMMARY_LABEL : LABELS[event],
      continued: event === 'first' ? null : from,
    }
  })
}

const whole = (account: UsageRecord): number => account.input + account.read + account.written

/** The requests of a chain, each with its measured account, or why the two books do not agree. */
function accountedOf(chain: ChainRun): readonly Accounted[] | string {
  if (chain.mismatch !== undefined) return chain.mismatch
  const accounted: Accounted[] = []
  for (const [index, { sent, account }] of chain.requests.entries()) {
    const at = atOf(chain.name, index)
    if (account.cache === null) return `${at} has no measured cache account`
    if (whole(account) !== sent.tokens)
      return `${at} is ${String(sent.tokens)} tokens on the wire and ${String(whole(account))} in its account`
    accounted.push({ sent, account, cache: account.cache })
  }
  return accounted
}

/** Every request of a scenario placed on its chain, or why the two books do not agree. */
function placedIn(scenario: ScenarioRun): readonly Placed[] | string {
  const main = scenario.chains.find(chain => chain.name === MAIN)
  const first = main === undefined ? [] : accountedOf(main)
  if (typeof first === 'string') return first
  const placed: Placed[] = []
  for (const chain of scenario.chains) {
    const accounted = chain === main ? first : accountedOf(chain)
    if (typeof accounted === 'string') return accounted
    const continued = chain.continues === null ? null : first[chain.continues]?.sent
    if (continued === undefined)
      return `${chain.name} continues request ${String((chain.continues ?? 0) + 1)} of the main chain, which is not there`
    placed.push(...placedOf(chain, accounted, continued))
  }
  return placed
}

const QUANTITIES = [
  ['cache read', 'read'],
  ['cache lost for a reason given', 'declared'],
  ['cache lost as expired', 'expired'],
  ['cache lost for no reason given', 'unexplained'],
] as const

type Judgment = Readonly<{ gates: readonly Gate[]; controls: readonly Control[] }>

function countGates(scenario: string, placed: Placed): Judgment {
  const { sent, cache } = placed.request
  const expected = expectedOf({ event: placed.event, sent, continued: placed.continued })
  const measured = { read: cache.read, ...cache.lost }
  const judged = QUANTITIES.map(([quantity, key]) => {
    const name = `${quantity}, ${scenario}, ${placed.at} (${placed.label})`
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
  const placed = placedIn(scenario)
  const name = `the accounts of ${scenario.name} are those of the requests the gateway saw`
  if (typeof placed === 'string')
    return {
      gates: [{ name, from: BOOKS, state: 'blocked', detail: placed }],
      controls: [],
    }
  const aligned: Gate = {
    name,
    from: BOOKS,
    state: 'pass',
    detail: `${String(placed.length)} requests, each the size of its account`,
  }
  const judged = placed.map(each => countGates(scenario.name, each))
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
  const measured = scenario.chains.flatMap(chain =>
    chain.requests.flatMap(({ account, sent }, index) =>
      account.cache === null
        ? []
        : [{ account, sent, cache: account.cache, at: atOf(chain.name, index) }],
    ),
  )
  const each = measured.flatMap(({ account, sent, cache, at: request }) => {
    const at = `${scenario.name}, ${request}`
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

/** A session the model of a round dispatches: the chain its requests are, and how its first request stands to the dispatching one. */
export type Child = Readonly<{ chain: string; event: Event }>

/** One thing a scenario does: a round of the session, a move of the clock, or a command of the client on the session. */
export type Act =
  | Readonly<{ kind: 'round'; shape: RoundShape; child?: Child }>
  | Readonly<{ kind: 'wait'; duration: string; makes: Event | null }>
  | Readonly<{ kind: 'command'; args: readonly string[]; makes: Event }>

export type Scenario = Readonly<{
  name: string
  acts: readonly Act[]
  /** The kinds of request it must reach, by their label. */
  reaches: readonly string[]
  /** The reasons of the product for reading less that it walks to. */
  reasons: readonly string[]
}>

const round = (shape: RoundShape, child?: Child): Act =>
  child === undefined ? { kind: 'round', shape } : { kind: 'round', shape, child }
const LISTING: RoundShape = { steps: [[LIST]] }
const listing = (count: number): Act[] => Array.from({ length: count }, () => round(LISTING))
const long = (count: number): Act[] =>
  Array.from({ length: count }, () => round({ steps: [], inputBytes: LONG_INPUT }))

// What a dispatched session is told first holds this sentence, and no request of the dispatching one does.
const FORKED = 'This session is forked from the dispatching session'
const CHILD = 'child'
/** The dispatch of a forked session: under the definition of the dispatching session, or under the one named. */
const spawnOf = (agent?: string): Call => ({
  tool: 'Agents',
  arguments: {
    command: 'dispatch',
    intent: 'hand one piece of work to a forked agent',
    params: {
      mode: 'spawn',
      ...(agent === undefined ? {} : { agent }),
      instruction: 'Reply with the single word done.',
    },
  },
})
/** The steps of the script that answer no round, and the chain each answers for. */
const RULES: readonly Readonly<{ rule: object; chain: string }>[] = [
  { rule: { when: { has: [SUMMARY_WORDS] }, text: { seed: 9, bytes: 2000 } }, chain: MAIN },
  { rule: { when: { has: [FORKED] }, say: 'done' }, chain: CHILD },
]
const OTHER_MODEL = 'anthropic/claude-sonnet-5.5'

const scenariosOf = (extension: number, compaction: number): readonly Scenario[] => [
  { name: 'extension', acts: listing(extension), reaches: [], reasons: ['none'] },
  {
    name: 'compaction',
    acts: long(compaction),
    reaches: [SUMMARY_LABEL],
    reasons: ['compaction'],
  },
  {
    name: 'expiry',
    acts: [
      round({ steps: [] }),
      // Half an hour is within the hour the marks of this model keep an entry.
      { kind: 'wait', duration: '30m', makes: null },
      round({ steps: [] }),
      { kind: 'wait', duration: APART, makes: 'expired' },
      round(LISTING),
    ],
    reaches: [LABELS.expired],
    reasons: ['expired'],
  },
  {
    name: 'fork',
    // Today a forked session is offered other tools than the session it is forked from, and the tools come
    // first: its first request reads nothing. Once the two layers of a request are those of the call it
    // continues (C12 and C13 of #2160) this becomes `extends`, and the reason `tool-set` needs another scenario.
    acts: [round({ steps: [[spawnOf()]] }, { chain: CHILD, event: 'tools-changed' })],
    reaches: [LABELS['tools-changed']],
    reasons: ['tool-set'],
  },
  {
    name: 'fork under another definition',
    // Another definition has other tools: this loss is what naming it costs, and it stays.
    acts: [round({ steps: [[spawnOf('assistant')]] }, { chain: CHILD, event: 'tools-changed' })],
    reaches: [LABELS['tools-changed']],
    reasons: ['tool-set'],
  },
  {
    name: 'model switch',
    // Another model is another receiver: its first request continues nothing, and what the model before left
    // is neither read nor lost. Once a change of the beginning compacts first (C19 of #2160) and the session is
    // long enough, a summary request to the model before comes in between.
    acts: [
      round(LISTING),
      { kind: 'command', args: ['select-model', '--model', OTHER_MODEL], makes: 'first' },
      round(LISTING),
    ],
    reaches: [],
    reasons: [],
  },
]

/** The reply that dispatches carries reasoning, as that of a model that thinks does: a reply then names its call, and by that name a forked session finds the call it continues. */
const DISPATCH_REASONING = { seed: 3, bytes: 200 }

/** The script of a run of scenarios, and where each of its steps answers. */
export function scriptedOf(scenarios: readonly Scenario[]): Script {
  const rounds = scenarios.flatMap(scenario =>
    scenario.acts.flatMap(act => (act.kind === 'round' ? [act] : [])),
  )
  const { script, places } = scriptOf(
    rounds.map(act => act.shape),
    RULES.map(each => each.rule),
  )
  const steps = script.steps.map((step, at) => {
    const place = places[at]
    const dispatches = place != null && place.step === 1 && rounds[place.round - 1]?.child
    return dispatches === undefined || dispatches === false
      ? step
      : { ...step, reasoning: DISPATCH_REASONING }
  })
  return { script: { ...script, steps }, places }
}

const TIERS: Readonly<Record<string, readonly Scenario[]>> = {
  short: scenariosOf(2, 12),
  full: scenariosOf(8, 24),
}

function tierOf(name: string): readonly Scenario[] {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`cache has no tier ${name}`)
  return tier
}

export const REASONS_GATE =
  'every reason the product can give for reading less of the cache is walked by a scenario'

/** Blocked when the product knows a reason no scenario walks to, or the scenarios name one it does not know. */
export function reasonsGate(known: readonly string[], scenarios: readonly Scenario[]): Gate {
  const walked = new Map<string, string>()
  for (const scenario of scenarios)
    for (const reason of scenario.reasons)
      if (!walked.has(reason)) walked.set(reason, scenario.name)
  const unwalked = known.filter(reason => !walked.has(reason))
  const gone = [...walked.keys()].filter(reason => !known.includes(reason))
  const faults = [
    ...(unwalked.length === 0 ? [] : [`no scenario walks to: ${unwalked.join(', ')}`]),
    ...(gone.length === 0
      ? []
      : [`the scenarios name reasons the product does not: ${gone.join(', ')}`]),
  ]
  return {
    name: REASONS_GATE,
    from: 'the reasons of the cache account, as the lab tells them, against the reasons each scenario names',
    state: faults.length === 0 ? 'pass' : 'blocked',
    detail:
      faults.length === 0
        ? known.map(reason => `${reason}: ${walked.get(reason) ?? ''}`).join('; ')
        : faults.join('; '),
  }
}

const everyScenario = (): readonly Scenario[] => [
  ...new Map(
    Object.values(TIERS)
      .flat()
      .map(scenario => [scenario.name, scenario] as const),
  ).values(),
]

export function measuredOf(run: CacheRun): Measured {
  const judged = run.scenarios.map(scenarioGates)
  return {
    readings: run.scenarios.flatMap(readingsOf),
    gates: [
      ...judged.flatMap(each => each.gates),
      reasonsGate(run.reasons, everyScenario()),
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

const SETTLE_MS = 120_000
const terminals = (history: string): number => digestsOf(history).kinds['run.terminal'] ?? 0

type Walk = Readonly<{
  lab: Pick<Lab, 'skip' | 'steps'>
  client: Pick<Client, 'omne' | 'session' | 'send' | 'answered' | 'usage' | 'history' | 'children'>
  scenario: Scenario
  /** The rounds the script holds before those of this scenario. */
  roundsBefore: number
  /** Where a step of the script answers: its round and step, or the chain a step that answers no round is for. */
  script: Readonly<{ places: readonly (Place | null)[]; chains: readonly string[] }>
  accountsMs: number
  settleMs: number
}>

/** Waits until every dispatched session ended a run and the report of each woke the dispatching one to one more. */
async function settled(walk: Walk, session: string, runs: number): Promise<readonly string[]> {
  const { client } = walk
  const deadline = performance.now() + walk.settleMs
  for (;;) {
    const children = await client.children(session)
    const ended = await Promise.all(
      children.map(async child => terminals(await client.history(child, true)) > 0),
    )
    const woken = terminals(await client.history(session)) >= runs
    if ((ended.every(Boolean) && woken) || performance.now() > deadline) return children
    await new Promise(done => setTimeout(done, ACCOUNTS_POLL_MS))
  }
}

async function chainOf(
  walk: Walk,
  given: Readonly<{
    name: string
    session: string | undefined
    sent: readonly Sent[]
    continues: number | null
    events: Readonly<Record<number, Event>>
  }>,
): Promise<ChainRun> {
  const { name, sent, continues, events } = given
  const accounts =
    given.session === undefined
      ? []
      : await accountsOf(walk.client, given.session, sent.length, walk.accountsMs)
  const requests = sent.flatMap((each, index) => {
    const account = accounts[index]
    return account === undefined ? [] : [{ sent: each, account }]
  })
  const at = name === MAIN ? '' : `${name}: `
  return {
    name,
    requests,
    continues,
    events,
    ...(sent.length === accounts.length
      ? {}
      : {
          mismatch: `${at}${String(sent.length)} requests, ${String(accounts.length)} accounts`,
        }),
  }
}

/** Walks one scenario in a session of its own, and lays the accounts of the product beside the requests the gateway saw. */
export async function runScenario(
  walk: Walk,
): Promise<Readonly<{ run: ScenarioRun; history: string }>> {
  const { lab, client, scenario, script } = walk
  await lab.skip(APART)
  const session = await client.session('coding', MODEL)
  const opened = lab.steps().length
  const lines = (): readonly StepLine[] => lab.steps().slice(opened)
  const chainAt = (line: StepLine): string =>
    line.step === null || script.places[line.step] != null
      ? MAIN
      : (script.chains[line.step] ?? MAIN)
  const sentBy = (chain: string): readonly StepLine[] =>
    lines().filter(line => line.wire !== undefined && chainAt(line) === chain)
  const events: Record<number, Event> = {}
  const dispatched: Readonly<{ child: Child; round: number }>[] = []
  let rounds = 0
  for (const act of scenario.acts) {
    if (act.kind === 'wait') await lab.skip(act.duration)
    if (act.kind === 'command') {
      const ran = await client.omne([...act.args, '--session', session])
      if (ran.status !== 0)
        throw new Error(`omne ${act.args[0] ?? ''} of ${scenario.name}: ${ran.stderr.trim()}`)
    }
    if (act.kind !== 'round') {
      if (act.makes !== null) events[sentBy(MAIN).length] = act.makes
      continue
    }
    rounds += 1
    const number = walk.roundsBefore + rounds
    const input = await client.send(session, inputOf(number, act.shape))
    await client.answered(session, input, ROUND_MS)
    if (act.child !== undefined) dispatched.push({ child: act.child, round: number })
  }
  const children =
    dispatched.length === 0 ? [] : await settled(walk, session, rounds + dispatched.length)
  const unanswered = lines().filter(line => line.step === null).length
  if (unanswered > 0)
    throw new Error(
      `${String(unanswered)} model requests of ${scenario.name} found no step of the script`,
    )
  const wires = (chain: string): readonly Sent[] =>
    sentBy(chain).flatMap(line => (line.wire === undefined ? [] : [line.wire]))
  const main = await chainOf(walk, {
    name: MAIN,
    session,
    sent: wires(MAIN),
    continues: null,
    events,
  })
  const others = await Promise.all(
    dispatched.map(({ child, round: number }, index) => {
      // The request that dispatched: the one the first step of that round answered.
      const from = sentBy(MAIN).findIndex(line => {
        const place = line.step === null ? null : script.places[line.step]
        return place?.round === number && place.step === 1
      })
      return chainOf(walk, {
        name: child.chain,
        session: children[index],
        sent: wires(child.chain),
        continues: from,
        events: { 0: child.event },
      })
    }),
  )
  return {
    run: { name: scenario.name, chains: [main, ...others], reaches: scenario.reaches },
    history: await client.history(session),
  }
}

const roundsOf = (scenario: Scenario): readonly RoundShape[] =>
  scenario.acts.flatMap(act => (act.kind === 'round' ? [act.shape] : []))

async function runCache(
  place: Parameters<Suite['measure']>[1],
  scenarios: readonly Scenario[],
): Promise<CacheRun> {
  const { script, places } = scriptedOf(scenarios)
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
        script: { places, chains: RULES.map(each => each.chain) },
        accountsMs: ACCOUNTS_MS,
        settleMs: SETTLE_MS,
      })
      roundsBefore += roundsOf(scenario).length
      runs.push(run)
      const read = digestsOf(history)
      digests.push(...read.digests)
      for (const [kind, seen] of Object.entries(read.kinds)) kinds[kind] = (kinds[kind] ?? 0) + seen
    }
    const wallMs = performance.now() - from
    return {
      scenarios: runs,
      reasons: await lab.cacheReasons(),
      digests,
      kinds,
      entryKinds: await lab.entryKinds(),
      wallMs,
    }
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
        acts: scenario.acts.map(act =>
          act.kind === 'round'
            ? {
                kind: act.kind,
                steps: act.shape.steps.map(calls => calls.map(call => JSON.stringify(call))),
                inputBytes: act.shape.inputBytes ?? null,
                child: act.child ?? null,
              }
            : { ...act },
        ),
        reaches: [...scenario.reaches],
        reasons: [...scenario.reasons],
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
