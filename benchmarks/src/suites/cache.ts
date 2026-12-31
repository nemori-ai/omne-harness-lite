import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  judgeCount,
  type Control,
  type Gate,
  type Measured,
  type Reading,
  type Suite,
} from '@omne-harness/perf-harness'
import { coverageGate } from '../coverage.ts'
import { NotDone, clientOf, goalOf, type Client, type UsageRecord } from '../driver/client.ts'
import { startLab, type Lab, type StepLine } from '../driver/lab.ts'
import { onePagePdf } from '../driver/media.ts'
import { noisePng } from '../driver/png.ts'
import {
  inputOf,
  LIST,
  roundMark,
  scriptOf,
  SUMMARY_WORDS,
  type Call,
  type Place,
  type RoundShape,
  type Script,
} from '../script.ts'
import { compactedIn, digestsOf, reportsTaken } from '../trajectory.ts'
import {
  expectedOf,
  PRICES,
  relativeCost,
  STANDINGS,
  type Event,
  type Sent,
} from './cache-model.ts'
import { builtOf, sampledOf, type Vocabulary } from './cache-built.ts'
import { pairwise, sampled } from './cache-space.ts'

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
export function placeIn(base: string, name = ''): string {
  const room = PLACE_LENGTH - base.length - 1 - name.length
  if (room < 1)
    throw new Error(
      `${base} is too long for a lab directory of ${String(PLACE_LENGTH)} bytes: the counts of the cache suite would move with it`,
    )
  return join(base, `${'l'.repeat(room)}${name}`)
}

/** One model request: what the gateway saw of it on the wire, and the account the product gave of it. */
export type Request = Readonly<{ sent: Sent; account: UsageRecord }>
/** A keep-alive: a request Model sent again to read its entry, after the request of the chain counted from 0. */
export type Kept = Request & Readonly<{ after: number }>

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
  /** The requests, counted from 0, from which a resident the session took waits to be declared among the tools. */
  waits?: readonly number[]
  /** The requests, counted from 0, that are the first after a compaction, as the history of the session tells. */
  compacted?: readonly number[]
  /** It was dispatched in one step with others that share its tools and its system. */
  together?: true
  /** The requests, counted from 0, the upstream refused a reasoning state: the resend leaves it out, and so does the chain after. */
  refusals?: readonly number[]
  /** The keep-alives Model sent for the chain: they are no requests of it. */
  kept?: readonly Kept[]
  /** Why the accounts could not be laid beside the requests, when they could not. */
  mismatch?: string
}>

export type ScenarioRun = Readonly<{
  name: string
  chains: readonly ChainRun[]
  /** The kinds of request the scenario is there to walk through, by their label. */
  reaches: readonly string[]
  /** What it asks of the sessions it dispatches together: the beginning they share written once, or by each. */
  shared?: 'once' | 'each'
  /** How many keep-alives it is there to make; absent: none. */
  keeps?: number
  /**
   * The request of its own chain, counted from 0, from which on they hold what a tool printed after real time
   * passed on it: how long it ran is in their text, and their length moves with it.
   */
  timed?: number
}>

export type CacheRun = Readonly<{
  scenarios: readonly ScenarioRun[]
  /** The upstream of the assembly caches by the marks of a request; false: it caches by itself. */
  marks: boolean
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
  compacted: boolean
}>

const COMPACTED = 'a compaction'
const SUMMARY_LABEL = 'the summary of a compaction'
const LABELS: Readonly<Record<Event, string>> = {
  first: 'the first of a chain',
  warm: 'the first of a chain, its beginning written by another',
  extends: 'extends',
  rewritten: 'the first after a compaction',
  expired: 'past the lifetime',
  'tools-changed': 'the tools changed',
  'system-changed': 'the system prompt changed',
  'effort-changed': 'the reasoning effort changed',
  spliced: 'the history was rewritten midway',
  'expired+tools-changed': 'past the lifetime, and the tools changed',
  'expired+system-changed': 'past the lifetime, and the system prompt changed',
  'expired+rewritten': 'past the lifetime, and the first after a compaction',
}

const isSummary = (request: Request): boolean => request.account.purpose === 'summary'

const atOf = (chain: string, index: number): string =>
  `${chain === MAIN ? '' : `${chain} `}request ${String(index + 1)}`

/** What two things before one request make of it together: the entry ran out, and the request differs where the other says. */
export function bothOf(before: Event | undefined, made: Event): Event {
  if (before === undefined || before === made) return made
  // The first request to another model continues none: whether an entry ran out is nothing to it.
  if ([before, made].includes('first') && [before, made].includes('expired')) return 'first'
  const [ranOut, other] = before === 'expired' ? [before, made] : [made, before]
  const joined = `${ranOut}+${other}`
  if (ranOut !== 'expired' || !(joined in STANDINGS))
    throw new Error(`the cost model has no cell for ${before} and ${made} before one request`)
  return joined as Event
}

const ranOut = (event: Event): boolean =>
  event !== 'first' && event !== 'warm' && STANDINGS[event].expired
const changeOf = (event: Event): Event | null =>
  event === 'expired' ? null : event.startsWith('expired+') ? (event.slice(8) as Event) : event

/**
 * What a scenario made happen, by the request it names. A change of what the request holds is of the main loop:
 * where a summary came first, it names the request after the summary. A lifetime that ran out is of the upstream:
 * it names the summary too, which reads nothing and writes nothing, and so the request after it as well.
 */
export function madeOf(
  events: Readonly<Record<number, Event>>,
  requests: readonly Pick<Accounted, 'account'>[],
  waits: readonly number[] = [],
  compacted: readonly number[] = [],
): Readonly<Record<number, Event>> {
  const made: Record<number, Event> = {}
  for (const [at, event] of Object.entries(events)) {
    let index = Number(at)
    while (requests[index] !== undefined && isSummary(requests[index] as Request)) {
      if (ranOut(event)) made[index] = bothOf(made[index], 'expired')
      index += 1
    }
    const change = changeOf(event)
    if (ranOut(event)) made[index] = bothOf(made[index], 'expired')
    if (change !== null) made[index] = bothOf(made[index], change)
  }
  for (const from of waits) {
    const at = requests.findIndex(
      (request, index) => index >= from && anew(requests, made, compacted, index),
    )
    if (at >= 0) made[at] = withTools(made[at])
  }
  return made
}

const REWRITES_LAYERS: readonly (Event | undefined)[] = [
  'system-changed',
  'tools-changed',
  'expired+system-changed',
  'expired+tools-changed',
]
/** Whether the two layers of a request are worked out anew: it is the first after a compaction, or a reload rewrote what they hold. */
const anew = (
  requests: readonly Pick<Accounted, 'account'>[],
  made: Readonly<Record<number, Event>>,
  compacted: readonly number[],
  index: number,
): boolean => {
  if (isSummary(requests[index] as Request)) return false
  const before = requests[index - 1]
  return (
    compacted.includes(index) ||
    (before !== undefined && isSummary(before as Request)) ||
    REWRITES_LAYERS.includes(made[index])
  )
}
/** What a request is when the tools changed with whatever else happened before it; the first of a chain reads nothing either way. */
const withTools = (event: Event | undefined): Event =>
  event === 'first'
    ? 'first'
    : event !== undefined && ranOut(event)
      ? 'expired+tools-changed'
      : 'tools-changed'

/**
 * How each request of a chain stands to the one before it: what the scenario made happen, or else what the
 * requests themselves tell. A summary writes nothing: what it left is what the request before it left.
 */
function placedOf(
  chain: ChainRun,
  requests: readonly Accounted[],
  continued: Sent | null,
): readonly Placed[] {
  const compactions = chain.compacted ?? []
  const made = madeOf(chain.events, requests, chain.waits, compactions)
  // A summary past the lifetime carries no mark of its own: what it left is then what the request before it left.
  const leftBy = (index: number): Sent | null => {
    const before = requests[index]
    if (before === undefined) return continued
    return isSummary(before) && before.sent.marked === 0 ? leftBy(index - 1) : before.sent
  }
  return requests.map((request, index) => {
    const before = requests[index - 1]
    const from = leftBy(index - 1)
    const compacted =
      compactions.includes(index) ||
      (before !== undefined && isSummary(before) && !isSummary(request))
    const told: Event = from === null ? 'first' : compacted ? 'rewritten' : 'extends'
    // The first request after a compaction whose entries ran out before it: both hold.
    const event =
      made[index] === 'expired' && told === 'rewritten'
        ? 'expired+rewritten'
        : (made[index] ?? told)
    return {
      at: atOf(chain.name, index),
      request,
      event,
      label: isSummary(request) ? SUMMARY_LABEL : LABELS[event],
      continued: event === 'first' || event === 'warm' ? null : from,
      compacted,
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

type Quantity = (typeof QUANTITIES)[number]
const UNEXPLAINED: readonly Quantity[] = QUANTITIES.filter(([, key]) => key === 'unexplained')

function countGates(
  scenario: string,
  placed: Placed,
  quantities: readonly Quantity[] = QUANTITIES,
): Judgment {
  const { sent, cache } = placed.request
  const expected = expectedOf({ event: placed.event, sent, continued: placed.continued })
  const measured = { read: cache.read, ...cache.lost }
  const judged = quantities.map(([quantity, key]) => {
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

const WIRE =
  'the request lines of the gateway: the longest beginning this request shares with an earlier one, against all of the request it continues'

/** Whether a request began with all of the one it continues, where it should, and with less, where it should not. */
function wireGate(scenario: string, placed: Placed): Judgment {
  const left = placed.continued?.tokens
  if (left === undefined) return { gates: [], controls: [] }
  const name = `the beginning on the wire, ${scenario}, ${placed.at} (${placed.label})`
  const whole = placed.event === 'extends'
  const state = (best: number): Gate['state'] => (best >= left === whole ? 'pass' : 'fail')
  const { best } = placed.request.sent
  const samples = [
    ['pass', whole ? left : 0],
    ['fail', whole ? left - 1 : left],
  ] as const
  return {
    gates: [
      {
        name,
        from: WIRE,
        state: state(best),
        detail: `began with ${String(best)} of the ${String(left)} tokens of the request it continues; expected ${whole ? 'all of them' : 'less'}`,
      },
    ],
    controls: samples.map(([expected, sample]) => ({
      gate: name,
      expected,
      state: state(sample),
      detail: `a beginning of ${String(sample)} of ${String(left)}`,
    })),
  }
}

/** The gates of one request: four counts where the upstream caches by marks, two where it caches by itself. */
function requestGates(scenario: string, placed: Placed, marks: boolean): Judgment {
  if (marks) return countGates(scenario, placed)
  const [counted, wire] = [countGates(scenario, placed, UNEXPLAINED), wireGate(scenario, placed)]
  return {
    gates: [...counted.gates, ...wire.gates],
    controls: [...counted.controls, ...wire.controls],
  }
}

const BOOKS =
  'the two books of the suite: the request lines of the gateway and the usage records of the product, one for one'

const KEEPS: readonly Event[] = ['first', 'warm', 'extends']

/** Whether, by the book of the gateway, the change the scenario made before a request cost it anything: a change that cost nothing did not happen. */
function lostBy(placed: Placed): boolean {
  if (isSummary(placed.request) || KEEPS.includes(placed.event)) return true
  const { sent } = placed.request
  const expected = expectedOf({ event: placed.event, sent, continued: placed.continued })
  return expected.declared + expected.expired > 0
}

/** Of the sessions a scenario dispatched together, how many wrote the beginning they share: the first request of one that did read nothing. */
function sharedGate(scenario: ScenarioRun): readonly Gate[] {
  if (scenario.shared === undefined) return []
  const firsts = scenario.chains
    .filter(chain => chain.together === true)
    .map(chain => chain.requests[0])
  const cold = firsts.filter(first => first?.account.cache?.read === 0).length
  const asked = scenario.shared === 'once' ? 1 : firsts.length
  const measured = firsts.length > 1 && firsts.every(first => first?.account.cache != null)
  return [
    {
      name: `the sessions ${scenario.name} dispatched together wrote the beginning they share ${scenario.shared === 'once' ? 'once' : 'by each'}`,
      from: 'the scenario itself: the upstream makes what a request wrote readable once its response has started',
      state: !measured ? 'blocked' : cold === asked ? 'pass' : 'fail',
      detail: `${String(cold)} of ${String(firsts.length)} read nothing on its first request`,
    },
  ]
}

const KEPT_FROM =
  'the cache page of Model: a keep-alive reads the entry its request left and writes none, and goes only for a chain the caller wants warm'

/** The keep-alives of a scenario: as many as it is there to make, each reading what its request left and writing nothing. One that asks for none and made none says nothing. */
export function keptGates(scenario: ScenarioRun): readonly Gate[] {
  const asked = scenario.keeps ?? 0
  const kept = scenario.chains.flatMap(chain =>
    (chain.kept ?? []).map(each => ({ each, left: chain.requests[each.after]?.sent.marked })),
  )
  if (asked === 0 && kept.length === 0) return []
  const counted: Gate = {
    name: `the chains of ${scenario.name} were kept warm ${String(asked)} times`,
    from: KEPT_FROM,
    state: kept.length === asked ? 'pass' : 'fail',
    detail: `${String(kept.length)} keep-alives`,
  }
  const each = kept.map(({ each, left }, at): Gate => {
    const read = each.account.cache?.read ?? null
    const held = read !== null && read === left && each.account.written === 0
    return {
      name: `keep-alive ${String(at + 1)} of ${scenario.name} read what its request left and wrote nothing`,
      from: KEPT_FROM,
      state: read === null || left === undefined ? 'blocked' : held ? 'pass' : 'fail',
      detail: `read ${String(read)}, wrote ${String(each.account.written)}; its request left ${String(left)}; the product has it ${each.account.outcome ?? 'with no outcome'}`,
    }
  })
  return [counted, ...each]
}

const ACCOUNTS_GATE = /^the accounts of (.+) are those of the requests the gateway saw$/su
export const accountsGate = (scenario: string): string =>
  `the accounts of ${scenario} are those of the requests the gateway saw`

/** The scenarios of a result whose two books do not agree, each with how: their readings are no measurement. */
export const apartIn = (gates: readonly Gate[]): string[] =>
  gates.flatMap(({ name, state, detail }) => {
    const scenario = ACCOUNTS_GATE.exec(name)?.[1]
    return scenario === undefined || state === 'pass' ? [] : [`${scenario} (${detail})`]
  })

function scenarioGates(scenario: ScenarioRun, marks: boolean): Judgment {
  const placed = placedIn(scenario)
  const name = accountsGate(scenario.name)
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
  const judged = placed.map(each => requestGates(scenario.name, each, marks))
  const reached = scenario.reaches.map((label): Gate => {
    const named = placed.filter(each =>
      label === COMPACTED ? each.compacted : each.label === label,
    )
    const idle = named.filter(each => !lostBy(each))
    const found = named.length - idle.length
    return {
      name: `the scenario ${scenario.name} reached ${label}`,
      from: 'the scenario itself: what it is there to walk through',
      state: found > 0 ? 'pass' : 'blocked',
      detail: `${String(found)} of its ${String(placed.length)} requests${
        idle.length === 0
          ? ''
          : `; ${String(idle.length)} named so lost nothing: ${idle.map(each => each.at).join(', ')}`
      }`,
    }
  })
  return {
    gates: [
      aligned,
      ...reached,
      ...sharedGate(scenario),
      ...keptGates(scenario),
      ...judged.flatMap(each => each.gates),
    ],
    controls: judged.flatMap(each => each.controls),
  }
}

function readingsOf(scenario: ScenarioRun): readonly Reading[] {
  const measured = scenario.chains.flatMap(chain =>
    chain.requests.flatMap(({ account, sent }, index) =>
      account.cache === null
        ? []
        : [
            {
              account,
              sent,
              cache: account.cache,
              at: atOf(chain.name, index),
              isTimed: chain.name === MAIN && index >= (scenario.timed ?? Infinity),
            },
          ],
    ),
  )
  const each = measured.flatMap(({ account, sent, cache, at: request, isTimed }) => {
    const at = `${scenario.name}, ${request}`
    const count = (name: string, value: number): Reading => ({
      name,
      kind: isTimed ? 'clocked' : 'count',
      unit: 'tokens',
      value,
    })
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

/**
 * A session the model of a round dispatches: the chain its requests are, and how its first request stands to the
 * dispatching one (`first`: it begins a chain of its own). `marker` is a word only its instruction holds: several
 * sessions of one round are told apart by it, and each is answered by a step of its own, after `delayMs`.
 */
export type Child = Readonly<{
  chain: string
  event: Event
  marker?: string
  delayMs?: number
  /** It is dispatched in one step with others under the same definition: whichever goes first writes what they share. */
  together?: true
  /** What its later requests are, by the request counted from 0, where they are not told by the requests themselves. */
  later?: Readonly<Record<number, Event>>
}>
/** A goal set on the session: the session works on it, a session of its own examines it, and it settles on what that one hands in. */
export type GoalAct = Readonly<{ kind: 'goal'; examiner: Child }>

export type Round = Readonly<{
  kind: 'round'
  shape: RoundShape
  children?: readonly Child[]
  /** Images of noise attached to the input, each a file of its own. */
  images?: number
  /** Other files attached to the input: a document of one page, a sound of noise. */
  attach?: readonly 'pdf'[]
  /** A picture put in the workspace of the lab before the round, by its name there, for a tool to open. */
  opens?: string
  /** The reply that ends the round carries reasoning. */
  thinks?: true
  /** The upstream refuses the reasoning state the request of the round carries, and is sent it again without. */
  refused?: true
  /** What the scenario made of the first request of the round that was answered. */
  makes?: Event
  /** Its tool is held while this much time passes, a part at a time, and then let go; `makes`: what that made of its next request. */
  held?: Readonly<{ skips: readonly string[]; makes?: Event }>
}>
/** A command of the client: on the session unless it is of the tenant. `{dir}` in an argument is the directory of the scenario, `{name}` what a command before it kept under that name. */
export type Command = Readonly<{
  kind: 'command'
  args: readonly string[]
  of?: 'tenant'
  /** The members of what the command prints that later commands name. */
  keeps?: readonly string[]
  /** The status the command ends with where the product refuses it today: 0 unless it says. */
  ends?: number
  makes: Event | null
  /** It gives the session a resident: the tools declare it from the first request whose two layers are worked out anew. */
  waits?: true
}>
/** Files under the directory of the scenario, by their path in it; `{dir}` in their text is that directory. */
export type Files = Readonly<{ kind: 'files'; files: Readonly<Record<string, string>> }>

/** One thing a scenario does. What an act `makes` names the next request of the session that is answered. */
export type Act =
  | Round
  | Readonly<{ kind: 'wait'; duration: string; makes: Event | null }>
  | Command
  | Files
  | GoalAct

export type Scenario = Readonly<{
  name: string
  /** The definition its session is opened under: `coding` unless it names one. */
  definition?: string
  /** The most bytes a model request may be in the lab it runs in, where that is not the limit of the release. */
  requestBytes?: string
  /** The share of the window of the model at which a compaction is due in the lab it runs in, where that is not the one of the suite. */
  trigger?: string
  /** How long a first request waits for another that writes the same beginning, in milliseconds; 0: none waits. Absent: as the release sets it. */
  warmFirstMs?: string
  /** What it asks of the sessions it dispatches together. */
  shared?: 'once' | 'each'
  /** How many keep-alives it is there to make; absent: none. */
  keeps?: number
  /** What is done as the tenant before the session is opened. */
  setup?: readonly (Command | Files)[]
  /** A file, by its path from its directory, that is there once it was walked, where no count would tell that it was not. */
  leaves?: string
  acts: readonly Act[]
  /** The kinds of request it must reach, by their label. */
  reaches: readonly string[]
  /** The reasons of the product for reading less that it walks to. */
  reasons: readonly string[]
}>

const round = (shape: RoundShape, ...children: readonly Child[]): Act =>
  children.length === 0 ? { kind: 'round', shape } : { kind: 'round', shape, children }
const LISTING: RoundShape = { steps: [[LIST]] }
/** The file whose coming lets a held tool go, in the workspace of the lab. */
const RELEASED = '.released'
// A tool that returns when the walk lets it go, or after a minute: the walk moves the clock of the lab meanwhile.
const HOLD: Call = {
  tool: 'Shell',
  arguments: {
    command: 'execute',
    intent: 'wait to be let go',
    params: {
      script: `n=0; while [ ! -f ${RELEASED} ] && [ $n -lt 300 ]; do sleep 0.2; n=$((n+1)); done; echo held`,
    },
  },
}
// Past the instant a keep-alive is due at (two minutes before the hour an entry lives), then half an hour more:
// the next request comes 88 minutes after the one that left the entry.
const HELD_SKIPS = ['3485s', '30m'] as const
const WARMTH_SETTING = ['--independent', 'agent/cache-warmth', 'while-running'] as const
const REWRITE = ['--independent', 'context/compact-before-rewrite'] as const
const rewriteSet = (item: string, value: string | null): Command => ({
  kind: 'command',
  of: 'tenant',
  args:
    value === null
      ? ['setting', 'unset', ...REWRITE, item]
      : ['setting', 'set', ...REWRITE, item, '--value', value],
  makes: null,
})
/** The least share a tenant may set: the long histories here are over it, and under the default. */
const SHARE_REACHED = rewriteSet('share-percent', '15')
const SHARE_DEFAULT = rewriteSet('share-percent', null)
const HELD_NAME = 'a tool held past the lifetime'
const listing = (count: number): Act[] => Array.from({ length: count }, () => round(LISTING))
const long = (count: number): Act[] =>
  Array.from({ length: count }, () => round({ steps: [], inputBytes: LONG_INPUT }))

// What a dispatched session is told first holds this sentence, and no request of the dispatching one does.
const FORKED = 'This session is forked from the dispatching session'
const CHILD = 'child'
const ROUND_MARKS = roundMark(0).replace(/[0-9]+$/u, '')
/** The dispatch of a forked session: under the definition and the effort of the dispatching session, or under what is named. */
const spawnOf = (named: Readonly<{ agent?: string; effort?: string }> = {}): Call => ({
  tool: 'Agents',
  arguments: {
    command: 'dispatch',
    intent: 'hand one piece of work to a forked agent',
    params: {
      mode: 'spawn',
      ...named,
      instruction: 'Reply with the single word done.',
    },
  },
})
/** The steps of the script that answer no round, and the chain each answers for. */
const RULES: readonly Readonly<{ rule: object; chain: string }>[] = [
  { rule: { when: { has: [SUMMARY_WORDS] }, text: { seed: 9, bytes: 2000 } }, chain: MAIN },
  { rule: { when: { has: [FORKED] }, say: 'done' }, chain: CHILD },
]
// A goal one file settles. The working session writes the file once it is told of the goal; the session that
// examines looks, hands in that the criterion holds, and has one request left when the goal settles on it.
const GOAL = {
  purpose: 'leave a file',
  criteria: [
    {
      statement: 'made.txt is there',
      evidence: { kind: 'examination', method: 'list the directory' },
    },
  ],
}
const EXAMINER = 'examiner'
const MADE_FILE = 'made.txt'
const BRIEF = 'Batch: examine/'
const [MADE, LOOK, HAND] = ['call_goal_made', 'call_goal_look', 'call_goal_hand']
const GOAL_RULES: readonly Readonly<{ rule: object; chain: string }>[] = [
  {
    rule: {
      when: { has: [BRIEF], lacks: [LOOK] },
      call: [
        {
          id: LOOK,
          tool: 'Files',
          arguments: { command: 'list', params: { path: '.' } },
        },
      ],
    },
    chain: EXAMINER,
  },
  {
    rule: {
      when: { has: [BRIEF, LOOK], lacks: [HAND] },
      call: [
        {
          id: HAND,
          tool: 'Goal',
          arguments: {
            command: 'submit',
            params: {
              // The batch stands at the last write of the working session before it.
              batch: `examine/1/1/${MADE}`,
              readings: [{ criterion: 'A1', value: 'holds', refs: [LOOK], note: 'it is there' }],
            },
          },
        },
      ],
    },
    chain: EXAMINER,
  },
  { rule: { when: { has: [BRIEF] }, say: 'handed in' }, chain: EXAMINER },
  {
    rule: {
      when: { has: ['A goal was set for this session'], lacks: [MADE] },
      call: [
        {
          id: MADE,
          tool: 'Files',
          arguments: {
            command: 'write',
            intent: 'write',
            params: { path: MADE_FILE, mode: 'create', text: 'made\n' },
          },
        },
      ],
    },
    chain: MAIN,
  },
]
const JUDGINGS = [{ when: {}, criterion: 'holds' }]
const OTHER_MODEL = 'anthropic/claude-sonnet-5.6'
const RELOAD: Command = { kind: 'command', args: ['reload-session'], makes: 'system-changed' }
const PLAIN: Round = { kind: 'round', shape: { steps: [] } }
const plain = (count: number): Round[] => Array.from({ length: count }, () => PLAIN)
const SMALL_REQUESTS = '262144'
// The default compaction keeps 16 of 100 of the window: a history has something to summarize past that. Seven long
// rounds hold about 20 of 100, which is where a compaction is due in the lab of the suite, so the scenarios with such
// a history run in a lab of their own, where it is due at 60. What comes before a rewrite is a setting of the tenant.
const LONG_ROUNDS = 7
const LONG_HISTORY = { trigger: '60' } as const
const IMAGE_BYTES = 30_000

const REVIEWER = 'reviewer'
const TOOLS: readonly string[] = ['Files', 'Tools']
const agentMd = (mark: string, tools: readonly string[]): string => `---
name: ${REVIEWER}
type: master
summary: Reviews one file and reports what it found.
references:
${tools.map(tool => `  - { category: tool, name: ${tool}, resident: true }`).join('\n')}
---
You review code, ${mark}. ${'Read the file before you judge it. '.repeat(120)}
`
const ADOPTED_RAN = 'adopted.ran'
/** A call of Files through Tools: how a tool is called that the session adopted after its declarations were fixed. */
const THROUGH_TOOLS: Call = {
  tool: 'Tools',
  arguments: {
    command: 'execute',
    intent: 'write a file with the tool adopted just now',
    params: {
      name: 'Files',
      command: 'write',
      arguments: { path: ADOPTED_RAN, mode: 'create', text: 'ran\n' },
    },
  },
}
/** The definition of the tenant as it is from here on; `makes` names the request of the run that adopts it. */
const defined = (mark: string, tools: readonly string[], makes: Event | null): [Files, Command] => [
  { kind: 'files', files: { [`${REVIEWER}/AGENT.md`]: agentMd(mark, tools) } },
  {
    kind: 'command',
    of: 'tenant',
    args: ['asset', 'create', `AgentDefinition:${REVIEWER}`, '--dir', `{dir}/${REVIEWER}`],
    makes,
  },
]
// The sessions one step dispatches together, by the word each is told to say. The first is answered twelve seconds
// after it came and the others two seconds apart: all came by then, and each report wakes the dispatching session alone.
// Their first requests come one after another: 0.5 to 4.2 seconds from the first to the last on a loaded machine.
const TOGETHER = ['alpha', 'bravo', 'delta'] as const
// The answers of the three begin 12 to 16 seconds after they came: a wait of half a minute outlasts them.
const TOGETHER_WAIT = '30000'
const wordOf = (word: string): string => `the single word ${word}`
const delegateOf = (word: string): Call => ({
  tool: 'Agents',
  arguments: {
    command: 'dispatch',
    intent: 'hand one piece of work to another agent',
    params: {
      mode: 'delegate',
      agent: REVIEWER,
      model: MODEL,
      instruction: `Reply with ${wordOf(word)}.`,
    },
  },
})
const togetherOf = (word: string, at: number): Child => ({
  chain: word,
  event: 'first',
  marker: wordOf(word),
  delayMs: 12_000 + 2000 * at,
  together: true,
})

/** A command extension that marks the first reply of the history in every request it passes. */
const REWRITER: Readonly<Record<string, string>> = {
  'rewriter/extension.json': JSON.stringify({
    name: 'rewriter',
    position: 'before_model_call',
    power: 'rewrite',
    implementation: {
      kind: 'command',
      interpreter: 'node',
      entry: 'rewrite.mjs',
      timeout: 'PT30S',
    },
  }),
  'rewriter/rewrite.mjs': `import { writeFileSync } from 'node:fs'
let text = ''
for await (const chunk of process.stdin) text += chunk
const { subject } = JSON.parse(text).input
const reply = subject.preparation.input.messages.find(message => message.role === 'assistant')
const block = reply?.blocks.find(each => each.kind === 'text')
if (block !== undefined) block.text += ' [noted]'
writeFileSync('{dir}/rewriter.ran', '')
process.stdout.write(JSON.stringify(block === undefined ? { kind: 'observed' } : { kind: 'rewrite', subject }))
`,
}

const scenariosOf = (extension: number, compaction: number): readonly Scenario[] => [
  { name: 'extension', acts: listing(extension), reaches: [], reasons: ['none'] },
  {
    name: 'compaction',
    acts: long(compaction),
    reaches: [COMPACTED],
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
    name: HELD_NAME,
    // The wait is within one round: Model reads the entry once before it dies, and the request after the tool reads all.
    acts: [
      ...plain(1),
      { kind: 'round', shape: { steps: [[HOLD]] }, held: { skips: HELD_SKIPS } },
      ...plain(1),
    ],
    keeps: 1,
    reaches: [],
    reasons: [],
  },
  {
    name: `${HELD_NAME}, not kept warm`,
    // The same with the tenant's setting off: nothing is sent while the tool holds, and the entry runs out.
    setup: [
      {
        kind: 'command',
        of: 'tenant',
        args: ['setting', 'set', ...WARMTH_SETTING, '--value', 'false'],
        makes: null,
      },
    ],
    acts: [
      ...plain(1),
      { kind: 'round', shape: { steps: [[HOLD]] }, held: { skips: HELD_SKIPS, makes: 'expired' } },
      ...plain(1),
      { kind: 'command', of: 'tenant', args: ['setting', 'unset', ...WARMTH_SETTING], makes: null },
    ],
    reaches: [LABELS.expired],
    reasons: ['expired'],
  },
  {
    name: 'fork',
    // A session forked under the definition and model of its source carries the two layers of the call it was
    // forked at: its first request reads all that call left.
    acts: [round({ steps: [[spawnOf()]] }, { chain: CHILD, event: 'extends' })],
    reaches: [],
    reasons: [],
  },
  {
    name: 'fork under another definition',
    // Another definition has other tools: this loss is what naming it costs, and it stays. It is the one
    // scenario that walks to the reason `tool-set`.
    acts: [
      round(
        { steps: [[spawnOf({ agent: 'general-purpose' })]] },
        { chain: CHILD, event: 'tools-changed' },
      ),
    ],
    reaches: [LABELS['tools-changed']],
    reasons: ['tool-set'],
  },
  {
    name: 'fork under another effort',
    // The upstream keeps the history of each effort apart. The first request of the fork begins with all its source
    // sent and reads the two layers alone. This loss is what naming an effort costs, and it stays.
    acts: [
      round({ steps: [[spawnOf({ effort: 'low' })]] }, { chain: CHILD, event: 'effort-changed' }),
    ],
    reaches: [LABELS['effort-changed']],
    reasons: ['effort-changed'],
  },
  {
    name: 'model switch',
    // Another model is another receiver: its first request continues nothing, and what the model before left
    // is neither read nor lost. These rounds are under the share that calls for a compaction first.
    acts: [
      round(LISTING),
      { kind: 'command', args: ['select-model', '--model', OTHER_MODEL], makes: 'first' },
      round(LISTING),
    ],
    reaches: [],
    reasons: [],
  },
  {
    name: 'instructions rewritten',
    // A new run adopts the definition as it then is. Today the request after is whatever the history holds
    // written again; once a change of the beginning compacts first (C18 of #2160) and the history is past the
    // share that calls for it, a compaction comes in between: that scenario comes with that share.
    definition: REVIEWER,
    setup: defined('first', TOOLS, null),
    acts: [...plain(2), ...defined('second', TOOLS, 'system-changed'), ...plain(2)],
    reaches: [LABELS['system-changed']],
    reasons: ['system-prompt'],
  },
  {
    name: 'resident admitted',
    // A tool the definition newly keeps resident does not enter the tool declarations of the epoch: the run that
    // adopts it extends the one before, the session is told of the tool, and calls it through Tools. The file
    // that call writes says that it ran.
    definition: REVIEWER,
    setup: defined('first', ['Tools'], null),
    acts: [
      ...plain(2),
      ...defined('first', ['Tools', 'Files'], null),
      round({ steps: [[THROUGH_TOOLS]] }),
      PLAIN,
    ],
    // A session writes in the workspace of the lab, which lies beside the directory of the scenario.
    leaves: `../workspace/${ADOPTED_RAN}`,
    reaches: [],
    reasons: [],
  },
  {
    name: 'guidance withdrawn',
    // The guidance of a workspace stays in the history after the session leaves it, and is taken out of every
    // later request once the workspace can no longer be read.
    setup: [
      {
        kind: 'files',
        files: { 'held/AGENTS.md': `# Guidance\n${'Keep every change small. '.repeat(200)}\n` },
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
      ...plain(2),
      { kind: 'command', args: ['select-resource', '--none'], makes: null },
      ...plain(1),
      {
        kind: 'command',
        of: 'tenant',
        args: ['workspace', 'destroy', '{workspace}', '--yes'],
        makes: 'spliced',
      },
      ...plain(2),
    ],
    reaches: [LABELS.spliced],
    reasons: ['withdrawn'],
  },
  {
    name: 'extension rewrites',
    // Today what an extension rewrites before a model call does not reach the request: the rewrite is recorded,
    // the request states the reason `extension`, and it still begins with all the one before it left. So the
    // requests after the extension is turned on extend, and lose nothing; that the extension ran is told by the
    // file it leaves. Once a rewrite reaches the request, the first of them is `spliced` at the reply it marks.
    // The definition is a small one: a command extension hands the whole request back, and no more than
    // 64 KiB of it is taken.
    definition: REVIEWER,
    setup: [
      ...defined('first', TOOLS, null),
      { kind: 'files', files: REWRITER },
      {
        kind: 'command',
        of: 'tenant',
        args: ['asset', 'create', 'loop-extension:rewriter', '--dir', '{dir}/rewriter'],
        makes: null,
      },
    ],
    acts: [
      ...plain(2),
      {
        kind: 'command',
        of: 'tenant',
        args: ['setting', 'set', 'loop-extension:rewriter', 'run', '--value', 'true'],
        makes: null,
      },
      ...plain(2),
    ],
    leaves: 'rewriter.ran',
    reaches: [],
    reasons: ['extension'],
  },
  {
    name: 'reasoning refused',
    // The upstream refuses the reasoning state of the first reply on the third round, as it does once a
    // signature no longer holds: that request is sent again without it and reads up to that reply. The
    // chain carries it no more, so the fourth round is not refused and extends the resend.
    acts: [{ ...PLAIN, thinks: true }, PLAIN, { ...PLAIN, refused: true, makes: 'spliced' }, PLAIN],
    reaches: [LABELS.spliced],
    reasons: ['replay-dropped'],
  },
  {
    name: 'image left out',
    // The lab of this scenario takes requests of a quarter of a mebibyte: the fifth image no longer fits
    // beside the four before it, and the oldest are left out of that request and of every one after.
    requestBytes: SMALL_REQUESTS,
    acts: [
      PLAIN,
      { ...PLAIN, images: 2 },
      { ...PLAIN, images: 2 },
      { ...PLAIN, images: 1, makes: 'spliced' },
      PLAIN,
    ],
    reaches: [LABELS.spliced],
    reasons: ['media-omitted'],
  },
  {
    name: 'reload',
    // An explicit reload with a short history. Today it is the rewrite of the instructions again, taken up at
    // the reload and not at the next run. It stays so once a change of the beginning compacts first (C18 of
    // #2160): a history under the share that calls for it is not compacted.
    definition: REVIEWER,
    setup: defined('first', TOOLS, null),
    acts: [...plain(2), ...defined('second', TOOLS, null), RELOAD, ...plain(2)],
    reaches: [LABELS['system-changed']],
    reasons: ['system-prompt'],
  },
  {
    name: 'reload over a long history',
    // A change of the beginning compacts first where the request is the share of its window that calls for it.
    // The compaction calls no model; the request after it writes only what the compaction left.
    definition: REVIEWER,
    ...LONG_HISTORY,
    setup: [SHARE_REACHED, ...defined('first', TOOLS, null)],
    acts: [...long(LONG_ROUNDS), ...defined('second', TOOLS, null), RELOAD, ...plain(2)],
    reaches: [COMPACTED, LABELS['system-changed']],
    reasons: ['compaction'],
  },
  {
    name: 'reload over a long history, under the share',
    // The same walk where the share is the default of the release, 20 of 100: these rounds are
    // under it, nothing is compacted first, and the request after the reload writes the whole history again.
    definition: REVIEWER,
    trigger: LONG_HISTORY.trigger,
    setup: [SHARE_DEFAULT, ...defined('first', TOOLS, null)],
    acts: [...long(LONG_ROUNDS), ...defined('second', TOOLS, null), RELOAD, ...plain(2)],
    reaches: [LABELS['system-changed']],
    reasons: ['system-prompt'],
  },
  {
    name: 'three dispatched at once',
    // One step hands work to three sessions under one other definition; each begins a chain of its own. Each is
    // answered seconds after it came, so the three are in flight together. A first request waits for the first of
    // its kind to be answered (C22 of #2160): the two that waited read the tools and the system of that
    // definition, which are written once. The lab lets them wait longer than an answer takes to begin here.
    setup: defined('first', TOOLS, null),
    warmFirstMs: TOGETHER_WAIT,
    shared: 'once',
    acts: [round({ steps: [TOGETHER.map(delegateOf)] }, ...TOGETHER.map(togetherOf))],
    reaches: [],
    reasons: [],
  },
  {
    name: 'three dispatched at once, none waiting',
    // The same with no wait: none reads what another writes, and the two layers are written three times. It is
    // the control of the scenario before it: where this one wrote them once too, that one would show nothing.
    setup: defined('first', TOOLS, null),
    warmFirstMs: '0',
    shared: 'each',
    acts: [round({ steps: [TOGETHER.map(delegateOf)] }, ...TOGETHER.map(togetherOf))],
    reaches: [],
    reasons: [],
  },
  {
    name: 'manual compaction',
    // A person asks for a compaction while no run goes on (C16 of #2160): a run that only compacts is opened,
    // and the request of the round after is the first after a compaction.
    // The model of the tier takes no request that ends with its own reply, as the history of that run does.
    ...LONG_HISTORY,
    acts: [
      ...long(LONG_ROUNDS),
      { kind: 'command', args: ['send-input', '--text', '/compact'], makes: null },
      PLAIN,
    ],
    reaches: [COMPACTED],
    reasons: ['compaction'],
  },
  {
    name: 'model switch over a long history',
    // A change of the model compacts first as a reload does: each model has a cache of its own. The first request to
    // the model after writes only what the compaction left.
    ...LONG_HISTORY,
    setup: [SHARE_REACHED],
    acts: [
      ...long(LONG_ROUNDS),
      { kind: 'command', args: ['select-model', '--model', OTHER_MODEL], makes: 'first' },
      PLAIN,
      PLAIN,
    ],
    reaches: [COMPACTED],
    reasons: [],
  },
  {
    name: 'left past the lifetime, history long',
    // The session is left until its entry ran out: the next request would write the whole history again, so the
    // history is compacted first and that request writes what the compaction left.
    ...LONG_HISTORY,
    setup: [SHARE_REACHED],
    acts: [...long(LONG_ROUNDS), { kind: 'wait', duration: APART, makes: 'expired' }, PLAIN, PLAIN],
    reaches: [LABELS['expired+rewritten']],
    reasons: [],
  },
  {
    name: 'left past the lifetime, history long, not compacted',
    // The same walk for a tenant that switched it off: it is the control of the scenario before it.
    ...LONG_HISTORY,
    setup: [SHARE_REACHED, rewriteSet('unused-minutes', '0')],
    acts: [
      ...long(LONG_ROUNDS),
      { kind: 'wait', duration: APART, makes: 'expired' },
      PLAIN,
      PLAIN,
      rewriteSet('unused-minutes', null),
    ],
    reaches: [LABELS.expired],
    reasons: ['expired'],
  },
  {
    name: 'reload past the lifetime',
    // Two things before one request: the entry the call before left ran out, and the reload changed the system
    // prompt. Nothing is read; the tools, which did not change, are lost as expired, the rest for the reason given.
    definition: REVIEWER,
    setup: defined('first', TOOLS, null),
    acts: [
      ...plain(2),
      { kind: 'wait', duration: APART, makes: 'expired' },
      ...defined('second', TOOLS, null),
      RELOAD,
      ...plain(2),
    ],
    reaches: [LABELS['expired+system-changed']],
    reasons: [],
  },
  {
    name: 'manual compaction past the lifetime',
    // A person asks for a compaction after the entries ran out: the request after it reads nothing.
    ...LONG_HISTORY,
    acts: [
      ...long(LONG_ROUNDS),
      { kind: 'wait', duration: APART, makes: 'expired' },
      { kind: 'command', args: ['send-input', '--text', '/compact'], makes: null },
      PLAIN,
      PLAIN,
    ],
    reaches: [COMPACTED, LABELS['expired+rewritten']],
    reasons: [],
  },
  {
    name: 'condition flips',
    // The session that examines for a goal may use the commands of an examiner while the goal stands. The goal
    // settles on what it hands in, and from then on it may use those of a working session. Its tool declarations
    // do not follow that: it is told in a reminder, and its last request extends the one before.
    acts: [PLAIN, { kind: 'goal', examiner: { chain: EXAMINER, event: 'first' } }],
    reaches: [],
    reasons: [],
  },
]

/** The reasoning of a reply that carries some. The reply that dispatches does, as that of a model that thinks: a reply then names its call, and by that name a forked session finds the call it continues. */
const REPLY_REASONING = { seed: 3, bytes: 200 }

export type Scripted = Script & Readonly<{ chains: readonly string[] }>

type Ruled = Readonly<{ rule: object; chain: string }>

/** A refusal comes before every other step: the request it fits is the one the round would answer. */
const refusalsOf = (rounds: readonly Round[]): readonly Ruled[] =>
  rounds.flatMap((act, at) =>
    act.refused === true
      ? [
          {
            rule: {
              when: { has: [roundMark(at + 1)], lacks: [roundMark(at + 2)] },
              refuse: 'reasoning',
            },
            chain: MAIN,
          },
        ]
      : [],
  )

/** The session that dispatched holds the word of each session too, in the call it made: its round mark tells it apart. */
const markedOf = (rounds: readonly Round[]): readonly Ruled[] =>
  rounds.flatMap(act =>
    (act.children ?? []).flatMap(child =>
      child.marker === undefined
        ? []
        : [
            {
              rule: {
                when: { has: [child.marker], lacks: [ROUND_MARKS] },
                say: 'done',
                ...(child.delayMs === undefined ? {} : { delayMs: child.delayMs }),
              },
              chain: child.chain,
            },
          ],
    ),
  )

/** Whether the reply a step of a round gives carries reasoning: the one that dispatches, and the one that ends a round that thinks. */
const reasons = (round: Round | undefined, step: number | 'end'): boolean =>
  (round?.children !== undefined && step === 1) || (round?.thinks === true && step === 'end')

/** The script of a run of scenarios, where each of its steps answers, and the chain each step that answers no round is for. */
export function scriptedOf(scenarios: readonly Scenario[]): Scripted {
  const rounds = scenarios.flatMap(scenario =>
    scenario.acts.flatMap(act => (act.kind === 'round' ? [act] : [])),
  )
  const goals = scenarios.some(scenario => scenario.acts.some(act => act.kind === 'goal'))
  const first = [...refusalsOf(rounds), ...RULES, ...markedOf(rounds), ...(goals ? GOAL_RULES : [])]
  const { script, places } = scriptOf(
    rounds.map(act => act.shape),
    first.map(each => each.rule),
  )
  const steps = script.steps.map((step, at) => {
    const place = places[at]
    return place != null && reasons(rounds[place.round - 1], place.step)
      ? { ...step, reasoning: REPLY_REASONING }
      : step
  })
  return {
    script: { ...script, steps, ...(goals ? { judgings: JUDGINGS } : {}) },
    places,
    chains: first.map(each => each.chain),
  }
}

/** The scenarios of a tier and the model its sessions run on; no model is the default one of the release. */
/** `keepsGoing`: a scenario that cannot be walked is told as one that was not, and the ones after it are walked. */
type Tier = Readonly<{ scenarios: readonly Scenario[]; model?: string; keepsGoing?: true }>

// The default model of the release is on an engine that places no marks: its upstream caches by itself, and
// the simulation of that was measured against no upstream. Its tier walks the two scenarios that need no more
// of the simulation than the longest beginning two requests share.
const AUTOMATIC = ['extension', 'compaction']
// With every scenario the short tier ran past four minutes. These walk to no reason another scenario of
// the short tier does not walk to, and are the slowest of those that do not: the full tier keeps them.
const FULL_ONLY = [
  'reload over a long history',
  'reload over a long history, under the share',
  'three dispatched at once',
  'three dispatched at once, none waiting',
  'left past the lifetime, history long, not compacted',
  'reload past the lifetime',
  'manual compaction past the lifetime',
]
const OPENED = 'space-picture.png'
const OPEN: Call = {
  tool: 'Files',
  arguments: { command: 'open', intent: 'look at a picture', params: { path: OPENED } },
}
// One round takes no more than one argument holds, so a history near the input limit is many long rounds: 24 of them
// are about two thirds of the window, and near four fifths of what a request may carry in.
const NEAR_ROUNDS = 24
// A mark reads the entries of about twenty blocks before it: one step of this many calls puts more than that between
// two requests. Of 1,220 sessions of real work one in twelve holds a step of twenty calls or more.
const WIDE_CALLS = 24
const GUIDANCE = scenariosOf(2, 12).find(each => each.name === 'guidance withdrawn')
const REWRITES = scenariosOf(2, 12).find(each => each.name === 'extension rewrites')
if (GUIDANCE?.setup === undefined || REWRITES?.setup === undefined)
  throw new Error('the scenarios the space borrows its setups from are gone')
const commandsOf = (scenario: Scenario): Command[] =>
  scenario.acts.filter((act): act is Command => act.kind === 'command')

/** The acts the combinations of the space are made of. */
const VOCABULARY: Vocabulary = {
  reviewer: REVIEWER,
  rounds: {
    plain: PLAIN,
    long: { kind: 'round', shape: { steps: [], inputBytes: LONG_INPUT } },
    listing: { kind: 'round', shape: LISTING },
    parallel: { kind: 'round', shape: { steps: [[LIST, LIST]] } },
    chained: { kind: 'round', shape: { steps: [[LIST], [LIST]] } },
    wide: { kind: 'round', shape: { steps: [Array.from({ length: WIDE_CALLS }, () => LIST)] } },
    thinking: { ...PLAIN, thinks: true },
    refused: { ...PLAIN, refused: true },
    pictured: { ...PLAIN, images: 1 },
    filed: { ...PLAIN, attach: ['pdf'] },
    toolPicture: { kind: 'round', shape: { steps: [[OPEN]] }, opens: OPENED },
  },
  defined: (mark, tools) => defined(mark, tools, null),
  tools: TOOLS,
  reload: makes => ({ ...RELOAD, makes }),
  select: { kind: 'command', args: ['select-model', '--model', OTHER_MODEL], makes: 'first' },
  compact: { kind: 'command', args: ['send-input', '--text', '/compact'], makes: null },
  wait: (duration, makes) => ({ kind: 'wait', duration, makes }),
  apart: APART,
  // The shortest retention measured of a model the release turns on is 20 minutes: the wait that must stay within one is shorter even on an upstream that caches by itself.
  within: engine => (engine === 'automatic' ? '10s' : '30m'),
  fork: (agent, event) =>
    round({ steps: [[spawnOf(agent === undefined ? {} : { agent })]] }, { chain: CHILD, event }),
  together: round({ steps: [TOGETHER.map(delegateOf)] }, ...TOGETHER.map(togetherOf)),
  goal: { kind: 'goal', examiner: { chain: EXAMINER, event: 'first' } },
  guidance: {
    setup: GUIDANCE.setup,
    enter: commandsOf(GUIDANCE)[0] as Command,
    leave: commandsOf(GUIDANCE)[1] as Command,
    destroy: commandsOf(GUIDANCE)[2] as Command,
  },
  rewriter: {
    setup: REWRITES.setup.filter(
      each =>
        !defined('first', TOOLS, null).some(own => JSON.stringify(own) === JSON.stringify(each)),
    ),
    on: commandsOf(REWRITES)[0] as Command,
  },
  longRounds: LONG_ROUNDS,
  nearRounds: NEAR_ROUNDS,
  labs: {
    long: { trigger: LONG_HISTORY.trigger },
    near: { trigger: '95' },
    tight: { requestBytes: SMALL_REQUESTS },
  },
}

/** The scenarios that together hold every pair of values of the space, for one way the upstream caches. */
export const spaceScenarios = (engine: 'marks' | 'automatic'): readonly Scenario[] =>
  pairwise()
    .filter(each => each.engine === engine)
    .map(each => builtOf(each, VOCABULARY))

/** How many sessions the sample tier draws: seeds 1 to this. */
export const SAMPLE_SESSIONS = 40
/** The scenarios of sessions drawn by the seeds 1 to `count`, on an upstream that caches by marks. */
export const sampleScenarios = (count: number): readonly Scenario[] =>
  Array.from({ length: count }, (_, at) => sampledOf(at + 1, sampled(at + 1), VOCABULARY))

const BEFORE_REWRITE = [
  'reload over a long history',
  'reload over a long history, under the share',
  'model switch over a long history',
  'left past the lifetime, history long',
  'left past the lifetime, history long, not compacted',
]
const SPACE_PARTS = [1, 2, 3, 4] as const
const TIERS: Readonly<Record<string, Tier>> = {
  short: {
    scenarios: scenariosOf(2, 12).filter(scenario => !FULL_ONLY.includes(scenario.name)),
    model: MODEL,
  },
  full: { scenarios: scenariosOf(8, 24), model: MODEL },
  // The waits within one round alone: what a change to the keep-alive is tried on.
  warmth: {
    scenarios: scenariosOf(2, 12).filter(scenario => scenario.name.startsWith(HELD_NAME)),
    model: MODEL,
  },
  // The long histories compacted before a rewrite, and their controls: what a change to when to compact is tried on.
  rewrite: {
    scenarios: scenariosOf(2, 12).filter(scenario => BEFORE_REWRITE.includes(scenario.name)),
    model: MODEL,
  },
  automatic: {
    scenarios: scenariosOf(2, 12).filter(scenario => AUTOMATIC.includes(scenario.name)),
  },
  // Every pair of values of what a session context is made of, once at least; `pilot` walks one in eight of them.
  space: { scenarios: spaceScenarios('marks'), model: MODEL, keepsGoing: true },
  // The same in four parts, each a run of its own: a run that ends badly then loses a quarter of them, not all.
  ...Object.fromEntries(
    SPACE_PARTS.map((part): [string, Tier] => [
      `space-${String(part)}`,
      {
        scenarios: spaceScenarios('marks').filter((_, at) => at % SPACE_PARTS.length === part - 1),
        model: MODEL,
        keepsGoing: true,
      },
    ]),
  ),
  'space-automatic': { scenarios: spaceScenarios('automatic'), keepsGoing: true },
  pilot: {
    scenarios: spaceScenarios('marks').filter((_, at) => at % 8 === 0),
    model: MODEL,
    keepsGoing: true,
  },
  // Sessions drawn by a seed, where more than one thing happens: the sample the statistics of the suite are taken over.
  sample: { scenarios: sampleScenarios(SAMPLE_SESSIONS), model: MODEL, keepsGoing: true },
}

function tierOf(name: string): Tier {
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
      .flatMap(tier => tier.scenarios)
      .map(scenario => [scenario.name, scenario] as const),
  ).values(),
]

export function measuredOf(run: CacheRun): Measured {
  const judged = run.scenarios.map(scenario => scenarioGates(scenario, run.marks))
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

type Warm = ReturnType<Seen['kept']>
/** The two books of a chain, read together: the requests and keep-alives of the gateway, the accounts of the product. */
type Books = Readonly<{
  sent: readonly (Sent | null)[]
  warm: Warm
  accounts: readonly UsageRecord[]
  kept: readonly UsageRecord[]
}>

/** One account for every request and every keep-alive, each measured. A request the upstream refused (null) has an account that is never measured. */
const agree = ({ sent, warm, accounts, kept }: Books): boolean =>
  accounts.length === sent.length &&
  kept.length === warm.length &&
  kept.every(account => account.cache !== null) &&
  accounts.every((account, at) => sent[at] === null || account.cache !== null)

/**
 * The two books once they agree and a second reading found them no longer, or what there is when the wait runs
 * out. Both are read each time: a request may reach the one before the other, whichever is asked first.
 */
async function booksOf(
  walk: Pick<Walk, 'client' | 'accountsMs'>,
  session: string,
  gateway: () => Pick<Books, 'sent' | 'warm'>,
): Promise<Books> {
  const deadline = performance.now() + walk.accountsMs
  let agreedOn: number | undefined
  for (;;) {
    const all = await walk.client.usage(session)
    const books: Books = {
      ...gateway(),
      accounts: all.filter(account => account.keepAlive !== true),
      kept: all.filter(account => account.keepAlive === true),
    }
    if ((agree(books) && agreedOn === all.length) || performance.now() > deadline) return books
    agreedOn = agree(books) ? all.length : undefined
    await new Promise(done => setTimeout(done, ACCOUNTS_POLL_MS))
  }
}

// How long a walk waits for a goal to settle or a dispatched session to end. It is the bound past which a walk
// gives up, so it is wide: a session of long rounds takes minutes to examine on a machine that runs other things.
const SETTLE_MS = 600_000
const terminals = (history: string): number => digestsOf(history).kinds['run.terminal'] ?? 0

type Walk = Readonly<{
  lab: Pick<Lab, 'skip' | 'steps' | 'workspace'>
  client: Pick<
    Client,
    'omne' | 'enter' | 'open' | 'send' | 'answered' | 'usage' | 'history' | 'children' | 'call'
  >
  scenario: Scenario
  /** The rounds the script holds before those of this scenario. */
  roundsBefore: number
  /** Where a step of the script answers: its round and step, or the chain a step that answers no round is for. */
  script: Readonly<{ places: readonly (Place | null)[]; chains: readonly string[] }>
  /** The model the session is opened on; none: the default one of the release. */
  model: string | undefined
  /** The directory the files of the scenario are written under. */
  directory: string
  files: Readonly<{
    write(file: string, data: string | Uint8Array): void
    exists(file: string): boolean
    /** Takes everything out of a directory but the names laid out there. */
    reset(directory: string, laidOut: readonly string[]): void
  }>
  accountsMs: number
  settleMs: number
}>

/** Waits until every dispatched session ended a run and the dispatching one took the report of each. */
async function settled(
  walk: Walk,
  session: string,
  dispatched: number,
): Promise<readonly string[]> {
  const { client } = walk
  const deadline = performance.now() + walk.settleMs
  for (;;) {
    const children = await client.children(session)
    const ended = await Promise.all(
      children.map(async child => terminals(await client.history(child, true)) > 0),
    )
    const took = reportsTaken(await client.history(session), dispatched)
    if ((ended.every(Boolean) && took) || performance.now() > deadline) return children
    await new Promise(done => setTimeout(done, ACCOUNTS_POLL_MS))
  }
}

/**
 * Waits until the goal of a session no longer drives it: the session that examines for it ended its run, the session
 * ended `runs` at least, the goal is no longer active and no run of the session is going on. A goal goes on after its
 * examination by itself, and what it makes the session do then is this scenario's: the next one moves the clock, and
 * a request of this session after that would find its entries gone and write them anew. Gives the examining session,
 * and where the wait ran out, what it was still waiting for.
 */
async function examinerEnded(
  walk: Walk,
  session: string,
  runs: number,
): Promise<Readonly<{ session: string | undefined; why?: string }>> {
  const { client } = walk
  const deadline = performance.now() + walk.settleMs
  for (;;) {
    const goal = goalOf(await client.call('goal/v1/read-goal', { session }))
    const ended =
      goal.examiner === undefined ? 0 : terminals(await client.history(goal.examiner, true))
    const { kinds } = digestsOf(await client.history(session))
    const ran = kinds['run.terminal'] ?? 0
    const going = Math.max(0, (kinds['run.started'] ?? 0) - ran)
    const quiet = goal.status !== 'active' && going === 0
    if (goal.examiner !== undefined && ended > 0 && ran >= runs && quiet)
      return { session: goal.examiner }
    if (performance.now() > deadline)
      return {
        session: undefined,
        why: `the goal is ${goal.status} with ${goal.examiner === undefined ? 'no examiner' : `an examiner that ended ${String(ended)} runs`}, and the session ended ${String(ran)} of ${String(runs)} with ${String(going)} going on`,
      }
    await new Promise(wait => setTimeout(wait, ACCOUNTS_POLL_MS))
  }
}

async function chainOf(
  walk: Walk,
  given: Readonly<{
    name: string
    session: string | undefined
    /** What the gateway saw by now of each request, in order; null for one the upstream refused. */
    sent: () => readonly (Sent | null)[]
    continues: number | null
    events: Readonly<Record<number, Event>>
    refusals?: readonly number[]
    waits?: readonly number[]
    compacted?: readonly number[]
    together?: true
    kept?: () => Warm
    /** Where the session of this chain is not there: what the walk was still waiting for when it gave up. */
    why?: string
  }>,
): Promise<ChainRun> {
  const { name, continues, events } = given
  const waits = given.waits === undefined || given.waits.length === 0 ? {} : { waits: given.waits }
  const gateway = () => ({ sent: given.sent(), warm: given.kept?.() ?? [] })
  const books: Books =
    given.session === undefined
      ? { ...gateway(), accounts: [], kept: [] }
      : await booksOf(walk, given.session, gateway)
  const { sent, warm, accounts } = books
  // A keep-alive the gateway saw and the product gave no account of stays, with none: its gate then says so.
  const kept = warm.flatMap((each, at): Kept[] => {
    const account = books.kept[at]
    return account === undefined ? [] : [{ ...each, account }]
  })
  const at = name === MAIN ? '' : `${name}: `
  const requests: Request[] = []
  let fault =
    sent.length === accounts.length
      ? undefined
      : given.session === undefined
        ? `${at}${String(sent.length)} requests, and no session to read their accounts from: the wait of ${String(walk.settleMs / 1000)} s for it ran out, ${given.why ?? 'with no reason given'}`
        : `${at}${String(sent.length)} requests, ${String(accounts.length)} accounts`
  sent.forEach((each, index) => {
    const account = accounts[index]
    if (account === undefined) return
    if (each !== null) requests.push({ sent: each, account })
    else if (account.cache !== null)
      fault ??= `${at}request ${String(index + 1)} was refused by the upstream and has a measured account`
  })
  // Of those dispatched together the one that went first is not known beforehand: a first request that read
  // something is one whose beginning another wrote.
  const warmed = given.together === true && (requests[0]?.account.cache?.read ?? 0) > 0
  return {
    name,
    requests,
    continues,
    events: warmed ? { ...events, 0: 'warm' } : events,
    ...(given.refusals === undefined || given.refusals.length === 0
      ? {}
      : { refusals: given.refusals }),
    ...(given.together === true ? { together: true } : {}),
    ...waits,
    ...(given.compacted === undefined || given.compacted.length === 0
      ? {}
      : { compacted: given.compacted }),
    ...(warm.length === 0 && books.kept.length === 0 ? {} : { kept }),
    ...(warm.length === books.kept.length
      ? {}
      : {
          mismatch: `${at}${String(warm.length)} keep-alives at the gateway, ${String(books.kept.length)} in the accounts`,
        }),
    ...(fault === undefined ? {} : { mismatch: fault }),
  }
}

/** What a scenario holds while it is walked: its session once it is opened, and what its commands kept. */
type Doing = { session: string | undefined; kept: Record<string, string>; images: number }

function written(walk: Walk, act: Files): void {
  for (const [name, text] of Object.entries(act.files))
    walk.files.write(join(walk.directory, name), text.replaceAll('{dir}', walk.directory))
}

async function commanded(walk: Walk, act: Command, doing: Doing): Promise<void> {
  const { scenario } = walk
  const filled = (argument: string): string =>
    argument.replaceAll(/\{([a-z]+)\}/gu, (_, key: string) => {
      const value = key === 'dir' ? walk.directory : doing.kept[key]
      if (value === undefined)
        throw new Error(`${scenario.name} names {${key}}, which no command before it printed`)
      return value
    })
  const on = act.of === 'tenant' || doing.session === undefined ? [] : ['--session', doing.session]
  const ran = await walk.client.omne([...act.args.map(filled), ...on])
  const what = `omne ${act.args[0] ?? ''} of ${scenario.name}`
  const ends = act.ends ?? 0
  if (ran.status !== ends)
    throw new Error(
      ends === 0
        ? `${what}: ${ran.stderr.trim() || ran.stdout.trim().slice(0, 300)}`
        : `${what} ended with ${String(ran.status)}, not with ${String(ends)}${ran.status === 0 ? '' : `: ${ran.stderr.trim()}`}`,
    )
  if (act.keeps === undefined) return
  const body = (JSON.parse(ran.stdout) as { body?: Readonly<Record<string, unknown>> }).body
  for (const key of act.keeps) {
    const value = body?.[key]
    if (typeof value !== 'string') throw new Error(`${what} printed no ${key}`)
    doing.kept[key] = value
  }
}

/** The images of a round, each written as a file of its own: no two of a scenario hold the same bytes. */
function pictured(walk: Walk, count: number, doing: Doing): readonly string[] {
  return Array.from({ length: count }, () => {
    doing.images += 1
    const file = join(walk.directory, `image-${String(doing.images)}.png`)
    walk.files.write(file, noisePng(IMAGE_BYTES, doing.images))
    return file
  })
}

/** The other files of a round: each a file of its own, none of a scenario with the bytes of another. */
function filed(walk: Walk, kinds: readonly 'pdf'[], doing: Doing): readonly string[] {
  return kinds.map(kind => {
    doing.images += 1
    const file = join(walk.directory, `attached-${String(doing.images)}.${kind}`)
    walk.files.write(file, onePagePdf(doing.images))
    return file
  })
}

/** The session of each dispatched child: the one whose history holds its word, or else the next in the order they were made. */
async function sessionsOf(
  walk: Walk,
  made: readonly string[],
  children: readonly Child[],
): Promise<readonly (string | undefined)[]> {
  const markers = children.flatMap(child => (child.marker === undefined ? [] : [child.marker]))
  const histories =
    markers.length === 0
      ? []
      : await Promise.all(made.map(async id => [id, await walk.client.history(id, true)] as const))
  const marked = new Map(
    markers.map(marker => [marker, histories.find(([, text]) => text.includes(marker))?.[0]]),
  )
  const taken = new Set(marked.values())
  const rest = made.filter(id => !taken.has(id))
  return children.map(child =>
    child.marker === undefined ? rest.shift() : marked.get(child.marker),
  )
}

type Dispatched = Readonly<{ child: Child; round: number }>
type Examined = Readonly<{ child: Child; session: string | undefined; why?: string }>
/** What the acts of a scenario left: its rounds, what each request of its own chain is, and the sessions it brought about. */
type Acted = Readonly<{
  rounds: number
  events: Readonly<Record<number, Event>>
  refusals: readonly number[]
  waits: readonly number[]
  dispatched: readonly Dispatched[]
  examined: readonly Examined[]
  /** The first request after a tool was held while real time passed. */
  timed?: number
}>

/** The request lines of the gateway since a session was opened, by the chain each belongs to. */
function seenSince(walk: Walk, opened: number) {
  const { lab, script } = walk
  // Only the steps that answer no round name a chain: a step of a round answers for the session of the scenario.
  const chainAt = (line: StepLine): string =>
    line.step === null ? MAIN : (script.chains[line.step] ?? MAIN)
  const lines = (): readonly StepLine[] => lab.steps().slice(opened)
  // A request that asks for one token of output is a keep-alive: no request of a session asks for so little.
  const isKept = (line: StepLine): boolean => line.maxTokens === 1
  const every = (chain: string): readonly StepLine[] =>
    lines().filter(line => chainAt(line) === chain)
  const by = (chain: string): readonly StepLine[] => every(chain).filter(line => !isKept(line))
  return {
    lines,
    /** Those the upstream answered: a refused one has no shape on the wire. */
    answered: (chain: string): readonly StepLine[] =>
      by(chain).filter(line => line.wire !== undefined),
    sent: (chain: string): readonly (Sent | null)[] => by(chain).map(line => line.wire ?? null),
    /** The keep-alives of a chain, each after the answered request of it counted from 0. */
    kept: (chain: string): readonly Readonly<{ sent: Sent; after: number }>[] => {
      let answered = 0
      return every(chain).flatMap(line => {
        if (line.wire === undefined) return []
        if (isKept(line)) return [{ sent: line.wire, after: answered - 1 }]
        answered += 1
        return []
      })
    },
  }
}
type Seen = ReturnType<typeof seenSince>

/** Sets the goal of a session and waits for it to settle: the goal starts a run of the session as an input does. */
async function goalSet(walk: Walk, session: string, act: GoalAct, runs: number): Promise<Examined> {
  const operation = `cache-${walk.scenario.name}`
  const proposal = { kind: 'set', draft: GOAL }
  await walk.client.call('goal/v1/write-goal', { session, operation, proposal, words: null })
  return { child: act.examiner, ...(await examinerEnded(walk, session, runs)) }
}

const HOLD_POLL_MS = 100
// How long a round that is to make no keep-alive is left held: long enough for one sent by mistake to reach the gateway.
const HOLD_QUIET_MS = 3000
// The held tool gives up after a minute: a keep-alive that has not come by then never comes in time.
const KEPT_WAIT_MS = 45_000

async function reached(what: string, holds: () => boolean, waitMs: number): Promise<void> {
  const deadline = performance.now() + waitMs
  while (!holds()) {
    if (performance.now() > deadline) throw new Error(`${what}: the wait for it ran out`)
    await new Promise(done => setTimeout(done, HOLD_POLL_MS))
  }
}

/** Lets time pass while the tool of a round holds it, a part at a time, then lets the tool go. After the first part a keep-alive is waited for where the scenario is there to make one. */
async function heldThrough(
  walk: Walk,
  held: NonNullable<Round['held']>,
  seen: Seen,
  asked: number,
): Promise<void> {
  await reached(
    'the request that calls the held tool',
    () => seen.answered(MAIN).length > asked,
    ROUND_MS,
  )
  const before = seen.kept(MAIN).length
  const [first, ...rest] = held.skips
  if (first !== undefined) await walk.lab.skip(first)
  if ((walk.scenario.keeps ?? 0) > 0)
    await reached(
      'the keep-alive of the held round',
      () => seen.kept(MAIN).length > before,
      KEPT_WAIT_MS,
    )
  else await new Promise(done => setTimeout(done, HOLD_QUIET_MS))
  for (const part of rest) await walk.lab.skip(part)
  walk.files.write(join(walk.lab.workspace.directory, RELEASED), '')
}

/** Sends the input of one round and waits for its answer; gives the sessions the round dispatches. */
async function rounded(
  walk: Walk,
  session: string,
  act: Round,
  number: number,
  doing: Doing,
  seen: Seen,
): Promise<readonly Dispatched[]> {
  const attached = [
    ...pictured(walk, act.images ?? 0, doing),
    ...filed(walk, act.attach ?? [], doing),
  ]
  if (act.opens !== undefined)
    walk.files.write(join(walk.lab.workspace.directory, act.opens), noisePng(IMAGE_BYTES, 1))
  const asked = seen.answered(MAIN).length
  const input = await walk.client.send(session, inputOf(number, act.shape), attached)
  if (act.held !== undefined) await heldThrough(walk, act.held, seen, asked)
  await walk.client.answered(session, input, ROUND_MS)
  return (act.children ?? []).map(child => ({ child, round: number }))
}

/** Does the acts of a scenario in its session, in their order. */
async function acted(walk: Walk, session: string, doing: Doing, seen: Seen): Promise<Acted> {
  const events: Record<number, Event> = {}
  const refusals: number[] = []
  const waits: number[] = []
  const dispatched: Dispatched[] = []
  const examined: Examined[] = []
  let rounds = 0
  let timed: number | undefined
  for (const act of walk.scenario.acts) {
    if (act.kind === 'wait') await walk.lab.skip(act.duration)
    if (act.kind === 'files') written(walk, act)
    if (act.kind === 'command') await commanded(walk, act, doing)
    if (act.kind === 'goal')
      examined.push(await goalSet(walk, session, act, rounds + examined.length + 1))
    if ('makes' in act && act.makes != null) {
      const at = seen.answered(MAIN).length
      events[at] = bothOf(events[at], act.makes)
    }
    if (act.kind === 'command' && act.waits === true) waits.push(seen.answered(MAIN).length)
    if (act.kind === 'round' && act.refused === true) refusals.push(seen.answered(MAIN).length)
    if (act.kind !== 'round') continue
    // The request after the held tool is the second of the round.
    if (act.held !== undefined) {
      const after = seen.answered(MAIN).length + 1
      timed ??= after
      if (act.held.makes !== undefined) events[after] = act.held.makes
    }
    rounds += 1
    dispatched.push(...(await rounded(walk, session, act, walk.roundsBefore + rounds, doing, seen)))
  }
  return {
    rounds,
    events,
    refusals,
    waits,
    dispatched,
    examined,
    ...(timed === undefined ? {} : { timed }),
  }
}

/** Refuses a walk in which what the scenario is there for did not happen, or a request found no step of the script. */
function walkedThrough(walk: Walk, seen: Seen): void {
  const { scenario } = walk
  if (scenario.leaves !== undefined && !walk.files.exists(join(walk.directory, scenario.leaves)))
    throw new Error(
      `${scenario.name} left no ${scenario.leaves}: what it is there to walk through did not happen`,
    )
  const unanswered = seen.lines().filter(line => line.step === null).length
  if (unanswered > 0)
    throw new Error(
      `${String(unanswered)} model requests of ${scenario.name} found no step of the script`,
    )
}

/** The chains of a walked scenario: its own, one of each session it dispatched, one of each that examined its goal. */
async function chainsOf(
  walk: Walk,
  session: string,
  done: Acted,
  children: readonly string[],
  seen: Seen,
  history: string,
): Promise<readonly ChainRun[]> {
  const { script } = walk
  const main = await chainOf(walk, {
    name: MAIN,
    session,
    sent: () => seen.sent(MAIN),
    continues: null,
    events: done.events,
    refusals: done.refusals,
    waits: done.waits,
    compacted: compactedIn(history),
    kept: () => seen.kept(MAIN),
  })
  const sessions = await sessionsOf(
    walk,
    children,
    done.dispatched.map(each => each.child),
  )
  const others = await Promise.all(
    done.dispatched.map(({ child, round: number }, index) => {
      // The request that dispatched: the first of that round, which its first step answered.
      const from = seen
        .answered(MAIN)
        .findIndex(line => line.step !== null && script.places[line.step]?.round === number)
      return chainOf(walk, {
        name: child.chain,
        session: sessions[index],
        sent: () => seen.sent(child.chain),
        continues: child.event === 'first' ? null : from,
        events: { 0: child.event },
        ...(child.together === true ? { together: true } : {}),
      })
    }),
  )
  const examiners = await Promise.all(
    done.examined.map(({ child, session: examiner, why }) =>
      chainOf(walk, {
        name: child.chain,
        session: examiner,
        sent: () => seen.sent(child.chain),
        continues: null,
        events: { 0: child.event, ...child.later },
        ...(why === undefined ? {} : { why }),
      }),
    ),
  )
  return [main, ...others, ...examiners]
}

/** Walks one scenario in a session of its own, and lays the accounts of the product beside the requests the gateway saw. */
export async function runScenario(
  walk: Walk,
): Promise<Readonly<{ run: ScenarioRun; history: string }>> {
  const { lab, client, scenario } = walk
  // The scenarios of a lab share its workspace: each starts from what the lab was laid out with, not from what
  // the one before it left. A session that writes a file anew would be refused by a leftover of the same name.
  walk.files.reset(lab.workspace.directory, lab.workspace.laidOut)
  await lab.skip(APART)
  await client.enter()
  const doing: Doing = { session: undefined, kept: {}, images: 0 }
  for (const act of scenario.setup ?? [])
    if (act.kind === 'files') written(walk, act)
    else await commanded(walk, act, doing)
  const session = await client.open(scenario.definition ?? 'coding', walk.model)
  doing.session = session
  const seen = seenSince(walk, lab.steps().length)
  const done = await acted(walk, session, doing, seen)
  const children =
    done.dispatched.length === 0 ? [] : await settled(walk, session, done.dispatched.length)
  walkedThrough(walk, seen)
  const history = await client.history(session)
  const chains = await chainsOf(walk, session, done, children, seen, history)
  return {
    run: {
      name: scenario.name,
      chains,
      reaches: scenario.reaches,
      ...(scenario.shared === undefined ? {} : { shared: scenario.shared }),
      ...(scenario.keeps === undefined ? {} : { keeps: scenario.keeps }),
      ...(done.timed === undefined ? {} : { timed: done.timed }),
    },
    history,
  }
}

const roundsOf = (scenario: Scenario): readonly RoundShape[] =>
  scenario.acts.flatMap(act => (act.kind === 'round' ? [act.shape] : []))

export const WORKSPACE_FILES: Walk['files'] = {
  write: (file, data) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data)
  },
  exists: existsSync,
  reset: (directory, laidOut) => {
    for (const entry of readdirSync(directory))
      if (!laidOut.includes(entry)) rmSync(join(directory, entry), { recursive: true, force: true })
  },
}

type LabOf = Readonly<{
  requestBytes: string | undefined
  trigger?: string
  warmFirstMs?: string
  scenarios: readonly Scenario[]
}>

/** The scenarios that run in one lab: those that ask the same of it, in the order of the tier. */
export function labsOf(scenarios: readonly Scenario[]): readonly LabOf[] {
  const labs = new Map<string, { -readonly [K in keyof LabOf]: LabOf[K] }>()
  for (const scenario of scenarios) {
    const { requestBytes, trigger, warmFirstMs } = scenario
    const key = JSON.stringify([requestBytes ?? null, trigger ?? null, warmFirstMs ?? null])
    const held = labs.get(key)
    if (held === undefined)
      labs.set(key, {
        requestBytes,
        ...(trigger === undefined ? {} : { trigger }),
        ...(warmFirstMs === undefined ? {} : { warmFirstMs }),
        scenarios: [scenario],
      })
    else held.scenarios = [...held.scenarios, scenario]
  }
  return [...labs.values()]
}

/** Whatever stopped a walk is told with what the server had said by then. */
const toldBy =
  (lab: Lab) =>
  (failure: unknown): never => {
    if (failure instanceof NotDone) throw failure
    throw new NotDone(failure instanceof Error ? failure.message : String(failure), lab)
  }

/** Enough for what failed and for what the server said by then. */
const WHY_KEPT = 10_000

/** A scenario that could not be walked, told as one whose two books do not agree, with why. */
const unwalked =
  (scenario: Scenario) =>
  (failure: unknown): Awaited<ReturnType<typeof runScenario>> => ({
    run: {
      name: scenario.name,
      chains: [
        {
          name: MAIN,
          requests: [],
          continues: null,
          events: {},
          mismatch: `it was not walked: ${String(failure instanceof Error ? failure.message : failure).slice(0, WHY_KEPT)}`,
        },
      ],
      reaches: scenario.reaches,
    },
    history: '',
  })

async function runCache(place: Parameters<Suite['measure']>[1], tier: Tier): Promise<CacheRun> {
  const { scenarios, model } = tier
  const { script, places, chains } = scriptedOf(scenarios)
  const base = realpathSync(place.dataDirectory)
  const runs: ScenarioRun[] = []
  const digests: string[] = []
  const kinds: Record<string, number> = {}
  let reasons: readonly string[] = []
  let entryKinds: readonly string[] = []
  const from = performance.now()
  for (const [index, held] of labsOf(scenarios).entries()) {
    const directory = placeIn(base, String(index))
    mkdirSync(directory)
    const lab = await startLab({
      root: place.root,
      directory,
      script: { ...script, cache: true },
      compactionTrigger: held.trigger ?? TRIGGER,
      ...(model === undefined ? {} : { examinerModel: model }),
      ...(held.requestBytes === undefined ? {} : { requestBytes: held.requestBytes }),
      ...(held.warmFirstMs === undefined ? {} : { warmFirstMs: held.warmFirstMs }),
    })
    try {
      const client = clientOf({ root: place.root, directory, lab })
      for (const scenario of held.scenarios) {
        const at = scenarios.indexOf(scenario)
        const walked = runScenario({
          lab,
          client,
          scenario,
          roundsBefore: scenarios.slice(0, at).flatMap(roundsOf).length,
          script: { places, chains },
          model,
          directory: join(directory, `scene-${String(at).padStart(2, '0')}`),
          files: WORKSPACE_FILES,
          accountsMs: ACCOUNTS_MS,
          settleMs: SETTLE_MS,
        }).catch(toldBy(lab))
        const settled =
          tier.keepsGoing === true ? await walked.catch(unwalked(scenario)) : await walked
        const { run, history } = settled
        runs.push(run)
        const read = digestsOf(history)
        digests.push(...read.digests)
        for (const [kind, seen] of Object.entries(read.kinds))
          kinds[kind] = (kinds[kind] ?? 0) + seen
      }
      reasons = await lab.cacheReasons()
      entryKinds = await lab.entryKinds()
    } finally {
      await lab.stop()
    }
  }
  return {
    scenarios: runs,
    marks: model !== undefined,
    reasons,
    digests,
    kinds,
    entryKinds,
    wallMs: performance.now() - from,
  }
}

type Workload = ReturnType<Suite['plan']>['workload']
const told = (value: unknown): Workload => JSON.parse(JSON.stringify(value)) as Workload

/** An act as the plan of a run tells it: the calls of a round as text, and only what the act says of itself. */
function described(act: Act): Workload {
  if (act.kind !== 'round') return told(act)
  const { shape, ...said } = act
  return told({
    ...said,
    steps: shape.steps.map(calls => calls.map(call => JSON.stringify(call))),
    inputBytes: shape.inputBytes ?? null,
    children: act.children ?? [],
  })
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
    `The model of the tiers short and full is ${MODEL} on the Messages engine, whose requests carry cache marks. The tier automatic runs on the default model of the release, whose upstream caches by itself: what such an upstream reads was measured against none, so that tier gates only what was lost for no reason given and whether each request began with the one it continues.`,
    `A token is four bytes of a block of the request. The product tells the model where it runs, so the lab of this suite runs in a directory whose path is ${String(PLACE_LENGTH)} bytes wherever the checkout lies, and the counts do not move with it. They were not compared between kinds of machine.`,
    `The relative cost is the tokens of every request priced over an input token that is not cached (read ${String(PRICES.read)}, written ${String(PRICES.written)}; ${PRICES.from}). It gates nothing.`,
    'A compaction is due at a fifth of the window of the model, and each scenario begins two hours after the one before, past the lifetime of every entry. The scenarios with a long history run in labs of their own, where a compaction is due at three fifths of the window: the default compaction keeps 16 of 100 of the window, and a shorter history leaves it nothing to summarize. In one of those labs a compaction comes before a reload from a tenth of the window; in the other from the default of the release, two fifths, which the history does not reach.',
    `The scenario that leaves an image out runs in a lab of its own, where a model request may be ${SMALL_REQUESTS} bytes at most: under the limit of the release no short run reaches it.`,
  ],
  plan: name => ({
    workload: {
      suite: 'cache',
      generator: GENERATOR,
      tier: name,
      scenarios: told(
        tierOf(name).scenarios.map(scenario => ({
          name: scenario.name,
          ...(scenario.definition === undefined ? {} : { definition: scenario.definition }),
          ...(scenario.requestBytes === undefined ? {} : { requestBytes: scenario.requestBytes }),
          ...(scenario.trigger === undefined ? {} : { trigger: scenario.trigger }),
          ...(scenario.warmFirstMs === undefined ? {} : { warmFirstMs: scenario.warmFirstMs }),
          ...(scenario.shared === undefined ? {} : { shared: scenario.shared }),
          ...(scenario.keeps === undefined ? {} : { keeps: scenario.keeps }),
          ...(scenario.setup === undefined ? {} : { setup: scenario.setup.map(described) }),
          ...(scenario.leaves === undefined ? {} : { leaves: scenario.leaves }),
          acts: scenario.acts.map(described),
          reaches: [...scenario.reaches],
          reasons: [...scenario.reasons],
        })),
      ),
      apart: APART,
    },
    assembly: {
      server: 'harness-server-lab',
      definition: 'coding',
      model: `${tierOf(name).model ?? 'the default model of the release'} through the scripted gateway, its prefix cache simulated`,
      examinerModel: tierOf(name).model ?? null,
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
