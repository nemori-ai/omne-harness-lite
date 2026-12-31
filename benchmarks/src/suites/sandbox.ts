import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  judgeBudget,
  judgeCount,
  type Expectation,
  type Measured,
  type Place,
  type Suite,
} from '@omne-harness/perf-harness'

const GENERATOR = 1
const START_BUDGET_MS = 20
const CONNECT_BUDGET_MS = 2

type Tier = Readonly<{ starts: number; connections: number }>
const TIERS: Readonly<Record<string, Tier>> = {
  short: { starts: 60, connections: 300 },
  full: { starts: 200, connections: 1_200 },
}
const tierOf = (name: string): Tier => {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`sandbox has no tier ${name}`)
  return tier
}

/** One thing done both ways, one after the other, so what the machine does meanwhile is in both. */
export type Pair = Readonly<{ plain: number; confined: number }>
export type SandboxRun = Readonly<{
  starts: readonly Pair[]
  connections: readonly Pair[]
  asked: number
}>

const at = (values: readonly number[], share: number): number =>
  values.toSorted((a, b) => a - b)[
    Math.min(values.length - 1, Math.floor(values.length * share))
  ] ?? Number.NaN
const extra = (pairs: readonly Pair[]) => pairs.map(({ plain, confined }) => confined - plain)
const rounded = (value: number) => Math.round(value * 100) / 100

const PROGRAM = 'packages/execution/execution-environment-sandbox/tests/alone/cost.mjs'
const LONGEST_MS = 20 * 60_000

/** The program does both and tells how long each took; it goes by what the members offer to anybody. */
async function runSandbox({ root, dataDirectory }: Place, tier: Tier): Promise<SandboxRun> {
  const asked = [dataDirectory, tier.starts, tier.connections].map(String)
  const { stdout } = await promisify(execFile)(process.execPath, [join(root, PROGRAM), ...asked], {
    timeout: LONGEST_MS,
    maxBuffer: 16 * 1024 ** 2,
  })
  return JSON.parse(stdout) as SandboxRun
}

const DESTINATIONS = 3
const ASKED: Expectation = {
  value: DESTINATIONS,
  from: 'sandbox: each destination is asked about once, however many connections go there',
  budget: DESTINATIONS,
}

export function measuredOf({ starts, connections: links, asked }: SandboxRun): Measured {
  const kinds = [
    { name: 'a start', pairs: starts, budget: START_BUDGET_MS },
    { name: 'a new connection', pairs: links, budget: CONNECT_BUDGET_MS },
  ]
  const told = (value: number) => `${rounded(value)} ms more in the sandbox at the 95th percentile`
  const gate = (name: string) => `${name} costs little more in the sandbox`
  const once = judgeCount(asked, ASKED)
  return {
    readings: kinds.flatMap(({ name, pairs }) => {
      const sides = {
        'on the host': pairs.map(({ plain }) => plain),
        'in the sandbox': pairs.map(({ confined }) => confined),
        'more in the sandbox': extra(pairs),
      }
      return Object.entries(sides).flatMap(([side, values]) =>
        ([0.5, 0.95] as const).map(share => ({
          name: `${name}, ${side}, ${share === 0.5 ? 'the middle' : 'the 95th percentile'}`,
          kind: 'time' as const,
          unit: 'ms',
          value: rounded(at(values, share)),
        })),
      )
    }),
    gates: [
      ...kinds.map(({ name, pairs, budget }) => {
        const more = at(extra(pairs), 0.95)
        return {
          name: gate(name),
          from: `at most ${budget} ms more than the same thing beside it on the host`,
          state: judgeBudget(more, budget).state,
          detail: told(more),
        }
      }),
      {
        name: 'each destination is asked about once',
        from: ASKED.from,
        state: once.state,
        detail: `asked ${asked} times over ${links.length} connections to ${DESTINATIONS} destinations`,
      },
    ],
    controls: kinds.flatMap(({ name, pairs, budget }) => {
      const slow = at(extra(pairs), 0.95) + 2 * budget
      const same = at(extra(pairs.map(({ plain }) => ({ plain, confined: plain }))), 0.95)
      return [
        {
          gate: gate(name),
          expected: 'fail' as const,
          state: judgeBudget(slow, budget).state,
          detail: `twice the allowance added to every one: ${told(slow)}`,
        },
        {
          gate: gate(name),
          expected: 'pass' as const,
          state: judgeBudget(same, budget).state,
          detail: 'the host beside itself',
        },
      ]
    }),
    digests: [],
  }
}

export const SANDBOX: Suite = {
  id: 'sandbox',
  title: 'a command and a new connection in the sandbox, beside the same on the host',
  tiers: Object.keys(TIERS),
  paths: ['packages/execution', 'benchmarks/src/suites/sandbox.ts'],
  limits: [
    'It runs on macOS alone, where the sandbox is.',
    'The command is /usr/bin/true: what a program does in the sandbox once it runs is not measured.',
    'The first start in a place, which compiles its rules, is left out.',
    'The connections go to destinations that are open already, by a proxy on this machine that is on both sides of the comparison.',
  ],
  plan: name => ({
    workload: { suite: 'sandbox', generator: GENERATOR, tier: name, ...tierOf(name) },
    assembly: { provider: 'execution-environment-sandbox', backend: 'macos-seatbelt' },
    settings: { journalMode: 'none', synchronous: 'none' },
    release: true,
  }),
  measure: async (name, place) => measuredOf(await runSandbox(place, tierOf(name))),
  sample: async (name, place) => {
    const { starts, connections: links } = await runSandbox(place, tierOf(name))
    return {
      digests: [],
      measures: {
        'ms of a start in the sandbox': at(
          starts.map(({ confined }) => confined),
          0.5,
        ),
        'ms of a connection in the sandbox': at(
          links.map(({ confined }) => confined),
          0.5,
        ),
      },
    }
  },
}
