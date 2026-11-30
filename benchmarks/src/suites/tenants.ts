import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  judgeCount,
  median,
  type CountVerdict,
  type Expectation,
  type Measured,
  type Reading,
  type Suite,
} from '@omne-harness/perf-harness'
import { clientOf, fateOf, runEnded, type Client } from '../driver/client.ts'
import { flood, type Flooded } from '../driver/flood.ts'
import { startLab, type Lab, type Readings } from '../driver/lab.ts'
import { until } from '../driver/process.ts'
import { inputOf, LIST, requestsOf, scriptOf, type RoundShape } from '../script.ts'
import { digestsOf } from '../trajectory.ts'
import { timesOf } from './scale.ts'

const GENERATOR = 1
const SHAPE: RoundShape = { steps: [[LIST], [LIST]] }
const ROUND_MS = 600_000
const SHARED = 'system.identity'

export type Quiet = Readonly<{ calls: number; refused: number; roundMs: readonly number[] }>

export type Level = Readonly<{
  concurrency: number
  quiet: Quiet
  flooded: Flooded
  sharedUnavailable: number
}>

export type TenantsRun = Readonly<{
  calm: Quiet
  levels: readonly Level[]
  digests: readonly string[]
  wallMs: number
  processorMs: number | null
}>

type Tier = Readonly<{ history: number; rounds: number; levels: readonly number[] }>

const TIERS: Readonly<Record<string, Tier>> = {
  short: { history: 12, rounds: 2, levels: [64, 128] },
  full: { history: 12, rounds: 5, levels: [64, 128] },
}

const tierOf = (name: string): Tier => {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`two-tenants has no tier ${name}`)
  return tier
}

export const NOT_REFUSED: Expectation = {
  value: 0,
  from: 'two-tenants: a full waiting list refuses or sends away only a request whose flow is no shorter than the longest less one, and the quiet tenant waits with one request at a time',
  budget: 0,
}

const refusedName = (level: Level): string =>
  `calls of the quiet tenant refused, the other at ${String(level.concurrency)}`

const detailOf = (verdict: CountVerdict): string =>
  verdict.state === 'pass'
    ? `measured ${String(verdict.measured)}, expected ${String(verdict.expected)}`
    : verdict.reason

function gatesOf(run: TenantsRun): Pick<Measured, 'gates' | 'controls'> {
  const calm = judgeCount(run.calm.refused, NOT_REFUSED)
  return {
    gates: run.levels.map(level => {
      const held = judgeCount(level.quiet.refused, NOT_REFUSED)
      return {
        name: refusedName(level),
        from: NOT_REFUSED.from,
        state: held.state,
        detail: detailOf(held),
      }
    }),
    controls: run.levels.flatMap(level => {
      const other = judgeCount(level.flooded.refused, NOT_REFUSED)
      return [
        {
          gate: refusedName(level),
          expected: 'fail' as const,
          state: other.state,
          detail: `the refused calls of the flooding tenant in the same span, which asks for more than its share: ${detailOf(other)}`,
        },
        {
          gate: refusedName(level),
          expected: 'pass' as const,
          state: calm.state,
          detail: 'the refused calls of the quiet tenant before the flood',
        },
      ]
    }),
  }
}

const middle = (values: readonly number[]): number =>
  values.length === 0 ? Number.NaN : median(values)

function readingsOf(run: TenantsRun): Reading[] {
  const calm = middle(run.calm.roundMs)
  const count = (name: string, value: number, kind: Reading['kind'] = 'clocked'): Reading => ({
    name,
    kind,
    unit: 'calls',
    value,
  })
  return [
    count(
      'calls of the quiet tenant refused',
      run.levels.reduce((sum, level) => sum + level.quiet.refused, 0),
      'count',
    ),
    { name: 'round of the quiet tenant, no flood', kind: 'time', unit: 'ms', value: calm },
    ...run.levels.flatMap((level): Reading[] => {
      const at = `the other at ${String(level.concurrency)}`
      const round = middle(level.quiet.roundMs)
      return [
        count(`calls of the quiet tenant, ${at}`, level.quiet.calls),
        count(`calls of the flooding tenant at ${String(level.concurrency)}`, level.flooded.calls),
        count(
          `calls of the flooding tenant refused at ${String(level.concurrency)}`,
          level.flooded.refused,
        ),
        {
          name: `reads of the shared identity domain answered unavailable, ${at}`,
          kind: 'clocked',
          unit: 'reads',
          value: level.sharedUnavailable,
        },
        { name: `round of the quiet tenant, ${at}`, kind: 'time', unit: 'ms', value: round },
        {
          name: `round of the quiet tenant, ${at}, over no flood`,
          kind: 'ratio',
          unit: 'x',
          value: round / calm,
        },
      ]
    }),
    ...timesOf(run),
  ]
}

export const measuredOf = (run: TenantsRun): Measured => ({
  readings: readingsOf(run),
  ...gatesOf(run),
  digests: run.digests,
})

const sharedUnavailable = (readings: Readings): number =>
  readings.reads.filter(row => row.domain === SHARED).reduce((sum, row) => sum + row.unavailable, 0)

async function work(
  lab: Lab,
  client: Client,
  session: string,
  rounds: readonly number[],
): Promise<Quiet> {
  let calls = 0
  let refused = 0
  const roundMs: number[] = []
  const call = async (args: readonly string[]): Promise<string | undefined> => {
    calls += 1
    const result = await client.omne(args)
    if (result.status === 0) return result.stdout
    refused += 1
    return undefined
  }
  for (const round of rounds) {
    const input = randomUUID()
    const of = ['--session', session, '--input-id', input]
    const seen = lab.steps().length
    const from = Date.now()
    await until(
      () => call(['send-input', ...of, '--text', inputOf(round, SHAPE)]),
      `round ${String(round)} of the quiet tenant to be taken`,
      ROUND_MS,
    )
    let over = false
    const arrived = until(
      () => (over || lab.steps().length >= seen + requestsOf(SHAPE) ? Date.now() : undefined),
      `the requests of round ${String(round)} of the quiet tenant`,
      ROUND_MS,
    )
    const ended = until(
      async () => {
        const printed = await call(['read-input-fate', ...of])
        return printed !== undefined && runEnded(fateOf(printed)) ? true : undefined
      },
      `round ${String(round)} of the quiet tenant to end`,
      ROUND_MS,
    ).finally(() => (over = true))
    const [at] = await Promise.all([arrived, ended])
    roundMs.push(at - from)
  }
  return { calls, refused, roundMs }
}

async function runTenants(place: Parameters<Suite['measure']>[1], tier: Tier): Promise<TenantsRun> {
  const quietRounds = 1 + tier.rounds * (tier.levels.length + 1)
  const shapes = Array.from({ length: Math.max(tier.history, quietRounds) }, () => SHAPE)
  const lab = await startLab({
    root: place.root,
    directory: join(place.dataDirectory, 'lab'),
    script: scriptOf(shapes).script,
  })
  const tenant = (name: string) => {
    const directory = join(place.dataDirectory, name)
    mkdirSync(directory, { recursive: true })
    return { directory, client: clientOf({ root: place.root, directory, server: lab.server }) }
  }
  const roundsFrom = (first: number): number[] =>
    Array.from({ length: tier.rounds }, (_, index) => first + index)
  try {
    const loud = tenant('loud')
    const pressed = await loud.client.session()
    for (let round = 1; round <= tier.history; round += 1)
      await loud.client.answered(
        pressed,
        await loud.client.send(pressed, inputOf(round, SHAPE)),
        ROUND_MS,
      )
    const quiet = tenant('quiet')
    const session = await quiet.client.session()
    await work(lab, quiet.client, session, [1])
    const from = process.hrtime.bigint()
    const calm = await work(lab, quiet.client, session, roundsFrom(2))
    const levels: Level[] = []
    for (const [index, concurrency] of tier.levels.entries()) {
      const before = sharedUnavailable(await lab.readings())
      const pressing = await flood({
        home: join(loud.directory, 'omne'),
        server: lab.server,
        session: pressed,
        concurrency,
      })
      let done: Quiet
      let flooded: Flooded
      try {
        done = await work(lab, quiet.client, session, roundsFrom(2 + tier.rounds * (index + 1)))
      } finally {
        flooded = await pressing.stop()
      }
      levels.push({
        concurrency,
        quiet: done,
        flooded,
        sharedUnavailable: sharedUnavailable(await lab.readings()) - before,
      })
    }
    const wallMs = Number(process.hrtime.bigint() - from) / 1e6
    const history = await quiet.client.history(session)
    return {
      calm,
      levels,
      digests: digestsOf(history).digests,
      wallMs,
      processorMs: lab.processorMs(),
    }
  } finally {
    await lab.stop()
  }
}

export const TWO_TENANTS: Suite = {
  id: 'two-tenants',
  title:
    'one tenant floods the server with reads: what another tenant is answered on the domains they share',
  tiers: Object.keys(TIERS),
  paths: [
    'packages/storage',
    'packages/identity',
    'packages/access',
    'apps/harness-server/src',
    'benchmarks/src',
  ],
  limits: [
    'The flood is one process that keeps calls of read-history of one session going. Requests that press a shared domain in another way are not in this workload.',
    'The two tenants share one server process. The time of a round of the quiet tenant holds the main thread the flood keeps busy, which no storage queue orders: it gates nothing.',
    'The domains of the organization settings and of the calendar pass no share to the storage, and nothing here presses them.',
    'The model is a script on this machine: nothing here says what a provider costs.',
    'Times are those of one run on one machine and gate nothing.',
  ],
  plan: name => {
    const tier = tierOf(name)
    return {
      workload: {
        suite: 'two-tenants',
        generator: GENERATOR,
        tier: name,
        history: tier.history,
        rounds: tier.rounds,
        levels: [...tier.levels],
        steps: SHAPE.steps.map(calls => calls.map(call => JSON.stringify(call))),
        flood: 'read-history',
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
  measure: async (name, place) => measuredOf(await runTenants(place, tierOf(name))),
  sample: async (name, place) => {
    const run = await runTenants(place, tierOf(name))
    return {
      digests: run.digests,
      measures: {
        'wall ms': run.wallMs,
        ...(run.processorMs === null ? {} : { 'server processor ms': run.processorMs }),
        'round ms of the quiet tenant under the flood': middle(
          run.levels.flatMap(level => level.quiet.roundMs),
        ),
      },
    }
  },
}
