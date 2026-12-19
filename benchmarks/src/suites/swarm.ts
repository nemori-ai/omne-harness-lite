import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  judgeBudget,
  judgeCount,
  median,
  type BudgetVerdict,
  type Control,
  type CountVerdict,
  type Expectation,
  type Gate,
  type Measured,
  type Reading,
  type Suite,
} from '@omne-harness/perf-harness'
import { readTenantText } from '@omne-harness/public-contract'
import { createClient, createHttpProtocolTransport } from '@omne-harness/sdk'
import { sessionProtocol, userTextMessage } from '@omne-harness/session-protocol'
import { clientOf, runEnded, type Client } from '../driver/client.ts'
import { startLab, type Readings, type WriterStarts } from '../driver/lab.ts'
import { inputOf, LIST, scriptOf, type RoundShape } from '../script.ts'
import { digestsOf } from '../trajectory.ts'

const GENERATOR = 1
const SHAPE: RoundShape = { steps: [[LIST], [LIST]] }
const ROUND_MS = 600_000
const POLL_MS = 50
const STEPS_PER_ROUND = SHAPE.steps.length

export type Arrangement = 'one tenant' | 'spread'

export type Level = Readonly<{
  sessions: number
  arrangement: Arrangement
  tenants: number
  wallMs: number
  roundMs: readonly number[]
  sessionMs: readonly number[]
  calls: number
  refused: number
  processorMs: number | null
  writers: WriterStarts | null
}>

export type SwarmRun = Readonly<{ levels: readonly Level[]; digests: readonly string[] }>

type Tier = Readonly<{ levels: readonly number[]; rounds: number; tenants: number }>

const TIERS: Readonly<Record<string, Tier>> = {
  short: { levels: [1, 4, 8], rounds: 3, tenants: 4 },
  full: { levels: [1, 4, 8, 16, 32], rounds: 5, tenants: 4 },
}

const tierOf = (name: string): Tier => {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`swarm has no tier ${name}`)
  return tier
}

const middle = (values: readonly number[]): number =>
  values.length === 0 ? Number.NaN : median(values)

const at = (level: Level): string =>
  `${String(level.sessions)} sessions, ${level.arrangement === 'spread' ? `spread over ${String(level.tenants)} tenants` : 'one tenant'}`

function writerReadings(writers: WriterStarts | null, steps: number, where: string): Reading[] {
  if (writers === null) return []
  const a = (name: string, count: number): Reading => ({
    name: `${name} a step, ${where}`,
    kind: 'ratio',
    unit: 'x',
    value: count / steps,
  })
  return [
    a('write Workers started', writers.opened),
    a('write Workers that gave their slot away', writers.yielded),
    a('write Workers marked leaving', writers.marked),
  ]
}

const startsIn = (readings: Readings): WriterStarts | null =>
  readings.writers === undefined
    ? null
    : readings.writers.reduce(
        (sum, item) => ({
          opened: sum.opened + item.opened,
          yielded: sum.yielded + item.yielded,
          idled: sum.idled + item.idled,
          marked: sum.marked + item.marked,
        }),
        { opened: 0, yielded: 0, idled: 0, marked: 0 },
      )

const startsBetween = (before: WriterStarts | null, after: WriterStarts | null) =>
  before === null || after === null
    ? null
    : {
        opened: after.opened - before.opened,
        yielded: after.yielded - before.yielded,
        idled: after.idled - before.idled,
        marked: after.marked - before.marked,
      }

function readingsOf(run: SwarmRun): Reading[] {
  const alone = run.levels.find(level => level.sessions === 1)
  const aloneRound = alone === undefined ? Number.NaN : middle(alone.roundMs)
  return run.levels.flatMap((level): Reading[] => {
    const where = at(level)
    const steps = level.roundMs.length * STEPS_PER_ROUND
    const round = middle(level.roundMs)
    const slowest = Math.max(...level.sessionMs)
    const fastest = Math.min(...level.sessionMs)
    return [
      {
        name: `steps a second, ${where}`,
        kind: 'ratio',
        unit: 'steps/s',
        value: steps / (level.wallMs / 1000),
      },
      { name: `round of a session, ${where}`, kind: 'time', unit: 'ms', value: round },
      {
        name: `round of a session, ${where}, over one session alone`,
        kind: 'ratio',
        unit: 'x',
        value: round / aloneRound,
      },
      {
        name: `slowest session over fastest, ${where}`,
        kind: 'ratio',
        unit: 'x',
        value: slowest / fastest,
      },
      { name: `calls refused, ${where}`, kind: 'clocked', unit: 'calls', value: level.refused },
      ...(level.processorMs === null
        ? []
        : [
            {
              name: `processor time of the server over wall time, ${where}`,
              kind: 'ratio' as const,
              unit: 'x',
              value: level.processorMs / level.wallMs,
            },
          ]),
      ...writerReadings(level.writers, steps, where),
    ]
  })
}

export const NOT_REFUSED: Expectation = {
  value: 0,
  from: 'swarm: each session waits with one request at a time, so K sessions are K flows of the same length, and a full waiting list refuses only a flow longer than the shortest by two',
  budget: 0,
}

const refusedName = (level: Level): string => `calls of the sessions refused, ${at(level)}`

const detailOf = (verdict: CountVerdict): string =>
  verdict.state === 'pass'
    ? `measured ${String(verdict.measured)}, expected ${String(verdict.expected)}`
    : verdict.reason

const stepsOf = (level: Level): number =>
  (level.roundMs.length * STEPS_PER_ROUND) / (level.wallMs / 1000)

/** The design point is 16 hot sessions in one process: 32 must keep at least 0.8 of the steps a second. */
export const DESIGN_RATIO = 0.8
export const TAKE_BACK_BUDGET = 0.5
const DESIGN_POINT = 16
const PRESSED = 32

const levelAt = (run: SwarmRun, sessions: number, arrangement: Arrangement): Level | undefined =>
  run.levels.find(level => level.sessions === sessions && level.arrangement === arrangement)

const ratioName = (small: Level, wide: Level): string =>
  `steps a second, ${at(wide)}, over ${at(small)}`

const takeBackName = (level: Level): string =>
  `write Workers that gave their slot away a step, ${at(level)}, within ${String(TAKE_BACK_BUDGET)}`

type RatioVerdict =
  | Readonly<{ state: 'pass' | 'fail'; measured: number }>
  | Readonly<{ state: 'blocked'; reason: string }>

function judgeRatio(measured: number): RatioVerdict {
  if (!Number.isFinite(measured)) return { state: 'blocked', reason: 'the ratio was not measured' }
  return measured >= DESIGN_RATIO ? { state: 'pass', measured } : { state: 'fail', measured }
}

const ratioDetail = (verdict: RatioVerdict): string =>
  verdict.state === 'blocked'
    ? verdict.reason
    : `measured ${verdict.measured.toFixed(3)}, at least ${String(DESIGN_RATIO)}`

const budgetDetail = (verdict: BudgetVerdict): string =>
  verdict.state === 'blocked'
    ? verdict.reason
    : `measured ${String(verdict.measured)}, budget ${String(verdict.budget)}`

function gatesOf(run: SwarmRun): Pick<Measured, 'gates' | 'controls'> {
  const alone = run.levels.find(level => level.sessions === 1)
  const calm = judgeCount(alone === undefined ? Number.NaN : alone.refused, NOT_REFUSED)
  const pressed = run.levels.filter(level => level.sessions > 1)
  const gates: Gate[] = pressed.map(level => {
    const held = judgeCount(level.refused, NOT_REFUSED)
    return {
      name: refusedName(level),
      from: NOT_REFUSED.from,
      state: held.state,
      detail: detailOf(held),
    }
  })
  const controls: Control[] = pressed.flatMap(level => {
    const made = judgeCount(level.calls, NOT_REFUSED)
    return [
      {
        gate: refusedName(level),
        expected: 'fail' as const,
        state: made.state,
        detail: `the calls the sessions made at the same level, never none: ${detailOf(made)}`,
      },
      {
        gate: refusedName(level),
        expected: 'pass' as const,
        state: calm.state,
        detail: 'the refused calls of one session stepping alone',
      },
    ]
  })

  const small = levelAt(run, DESIGN_POINT, 'spread')
  const wide = levelAt(run, PRESSED, 'spread')
  if (small !== undefined && wide !== undefined) {
    const name = ratioName(small, wide)
    const ratio = judgeRatio(stepsOf(wide) / stepsOf(small))
    gates.push({
      name,
      from: `swarm: the design point is ${String(DESIGN_POINT)} hot sessions in one process; past it the server slows down and does not fall: ${String(PRESSED)} sessions keep at least ${String(DESIGN_RATIO)} of the steps a second of ${String(DESIGN_POINT)}`,
      state: ratio.state,
      detail: ratioDetail(ratio),
    })
    controls.push(
      {
        gate: name,
        expected: 'fail' as const,
        state: judgeRatio(DESIGN_RATIO / 2).state,
        detail: 'a ratio of one half, below the floor',
      },
      {
        gate: name,
        expected: 'pass' as const,
        state: judgeRatio(1).state,
        detail: 'a ratio of one',
      },
    )
  }
  if (wide !== undefined) {
    const name = takeBackName(wide)
    const steps = wide.roundMs.length * STEPS_PER_ROUND
    const rate = wide.writers === null ? Number.NaN : wide.writers.yielded / steps
    const held = judgeBudget(rate, TAKE_BACK_BUDGET)
    gates.push({
      name,
      from: `swarm: a seat is taken back no more than once per two steps at ${String(PRESSED)} sessions; the shortest stay bounds how often a domain is reopened`,
      state: held.state,
      detail: budgetDetail(held),
    })
    controls.push(
      {
        gate: name,
        expected: 'fail' as const,
        state: judgeBudget(Number.isFinite(rate) ? rate + 1 : Number.NaN, TAKE_BACK_BUDGET).state,
        detail: 'the take-backs of the same level plus one a step, above the budget',
      },
      {
        gate: name,
        expected: 'pass' as const,
        state: judgeBudget(0, TAKE_BACK_BUDGET).state,
        detail: 'a count that is zero',
      },
    )
  }
  return { gates, controls }
}

export const measuredOf = (run: SwarmRun): Measured => ({
  readings: readingsOf(run),
  ...gatesOf(run),
  digests: run.digests,
})

type Login = Readonly<{ tenantId: string; loginProof: string }>

const protocolOf = (server: string, proof: string) =>
  createClient(
    sessionProtocol,
    createHttpProtocolTransport({ origin: server, credentials: () => ({ proof }) }),
  )

type Tenant = Readonly<{
  client: Client
  protocol: ReturnType<typeof protocolOf>
  tenant: NonNullable<ReturnType<typeof readTenantText>>
  first: string
}>

async function tenantAt(root: string, directory: string, server: string): Promise<Tenant> {
  mkdirSync(directory, { recursive: true })
  const client = clientOf({ root, directory, server })
  const first = await client.session()
  const login = JSON.parse(readFileSync(join(directory, 'omne', 'login.json'), 'utf8')) as Login
  const tenant = readTenantText(login.tenantId)
  if (tenant === undefined) throw new Error('the login of the client names no tenant')
  return { client, protocol: protocolOf(server, login.loginProof), tenant, first }
}

async function created(of: Tenant): Promise<string> {
  const made = await of.client.omne(['create-session', '--definition', 'coding'])
  const body = (JSON.parse(made.stdout) as { body?: { session?: string } }).body
  if (made.status !== 0 || body?.session === undefined)
    throw new Error(`no session was created: ${made.stderr.trim() || made.stdout}`)
  return body.session
}

type Tally = { calls: number; refused: number }

async function roundOf(of: Tenant, session: string, round: number, tally: Tally): Promise<number> {
  const inputId = randomUUID()
  const target = { tenant: of.tenant, session }
  const from = performance.now()
  for (;;) {
    tally.calls += 1
    const sent = await of.protocol['send-input']({
      ...target,
      acceptId: randomUUID(),
      inputId,
      message: await userTextMessage(inputOf(round, SHAPE), inputId),
    } as never)
    if (sent.outcome === 'succeeded') break
    tally.refused += 1
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
  const deadline = from + ROUND_MS
  while (performance.now() < deadline) {
    tally.calls += 1
    const read = await of.protocol['read-input-fate']({ ...target, inputId } as never)
    if (read.outcome !== 'succeeded') tally.refused += 1
    else {
      const fate = (read as unknown as Readonly<{ body: { fate: Parameters<typeof runEnded>[0] } }>)
        .body.fate
      if (runEnded(fate)) return performance.now() - from
    }
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
  throw new Error(`round ${String(round)} of session ${session} did not end`)
}

async function levelOf(
  tenants: readonly Tenant[],
  sessions: number,
  arrangement: Arrangement,
  rounds: number,
  processorMs: () => number | null,
  readings: () => Promise<Readings>,
): Promise<Level> {
  const used = arrangement === 'spread' ? tenants : tenants.slice(0, 1)
  const placed: { of: Tenant; session: string }[] = []
  for (let index = 0; index < sessions; index += 1) {
    const of = used[index % used.length]!
    placed.push({ of, session: await created(of) })
  }
  const warm: Tally = { calls: 0, refused: 0 }
  await Promise.all(placed.map(({ of, session }) => roundOf(of, session, 1, warm)))
  const tally: Tally = { calls: 0, refused: 0 }
  const roundMs: number[] = []
  const startsBefore = startsIn(await readings())
  const cpuBefore = processorMs()
  const from = performance.now()
  const sessionMs = await Promise.all(
    placed.map(async ({ of, session }) => {
      const began = performance.now()
      for (let round = 2; round <= rounds + 1; round += 1)
        roundMs.push(await roundOf(of, session, round, tally))
      return performance.now() - began
    }),
  )
  const wallMs = performance.now() - from
  const cpuAfter = processorMs()
  const startsAfter = startsIn(await readings())
  return {
    sessions,
    arrangement,
    tenants: used.length,
    wallMs,
    roundMs,
    sessionMs,
    calls: tally.calls,
    refused: tally.refused,
    processorMs: cpuBefore === null || cpuAfter === null ? null : cpuAfter - cpuBefore,
    writers: startsBetween(startsBefore, startsAfter),
  }
}

async function runSwarm(place: Parameters<Suite['measure']>[1], tier: Tier): Promise<SwarmRun> {
  const lab = await startLab({
    root: place.root,
    directory: join(place.dataDirectory, 'lab'),
    script: scriptOf(Array.from({ length: tier.rounds + 1 }, () => SHAPE)).script,
    stepReadings: false,
  })
  try {
    const tenants: Tenant[] = []
    for (let index = 0; index < tier.tenants; index += 1)
      tenants.push(
        await tenantAt(
          place.root,
          join(place.dataDirectory, `tenant-${String(index)}`),
          lab.server,
        ),
      )
    const levels: Level[] = []
    for (const sessions of tier.levels)
      for (const arrangement of ['one tenant', 'spread'] as const) {
        if (arrangement === 'spread' && sessions === 1) continue
        levels.push(
          await levelOf(tenants, sessions, arrangement, tier.rounds, lab.processorMs, lab.readings),
        )
      }
    const first = tenants[0]!
    const history = await first.client.history(first.first)
    return { levels, digests: digestsOf(history).digests }
  } finally {
    await lab.stop()
  }
}

export const SWARM: Suite = {
  id: 'swarm',
  title:
    'many sessions step at once, in one tenant and spread over tenants: how many steps a second the server makes, and how much slower each session steps',
  tiers: Object.keys(TIERS),
  paths: [
    'packages/storage',
    'packages/session',
    'packages/agent',
    'packages/tool',
    'packages/model',
    'packages/access',
    'apps/harness-server/src',
    'benchmarks/src',
  ],
  limits: [
    'Every session steps through the same short rounds: two steps, one listing call each. A swarm whose sessions run long commands or read large files is not here.',
    'Each session waits for its round by reading the fate of its input every 50 milliseconds, which adds reads a desktop client watching the session does not make, and up to 50 milliseconds to a round.',
    'The model is a script on this machine: nothing here says what a provider costs or how it limits a tenant.',
    'Times are those of one run on one machine and gate nothing: a change is judged only by comparing runs.',
  ],
  plan: name => {
    const tier = tierOf(name)
    return {
      workload: {
        suite: 'swarm',
        generator: GENERATOR,
        tier: name,
        levels: [...tier.levels],
        rounds: tier.rounds,
        tenants: tier.tenants,
        arrangements: ['one tenant', 'spread'],
        steps: SHAPE.steps.map(calls => calls.map(call => JSON.stringify(call))),
      },
      assembly: {
        server: 'harness-server-lab',
        definition: 'coding',
        model: 'scripted gateway',
        storage: { backend: 'sqlite', journalMode: 'wal', synchronous: 'before-effects' },
        compactionTrigger: 'release',
      },
      settings: { journalMode: 'wal', synchronous: 'full' },
      release: true,
    }
  },
  measure: async (name, place) => measuredOf(await runSwarm(place, tierOf(name))),
  sample: async (name, place) => {
    const run = await runSwarm(place, tierOf(name))
    const widest = run.levels.at(-1)
    return {
      digests: run.digests,
      measures: {
        'wall ms': run.levels.reduce((sum, level) => sum + level.wallMs, 0),
        ...(widest === undefined
          ? {}
          : { 'round ms of a session at the widest level': middle(widest.roundMs) }),
      },
    }
  },
}
