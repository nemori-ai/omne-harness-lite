import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Measured, Reading, Suite } from '@omne-harness/perf-harness'
import { clientOf } from '../driver/client.ts'
import { startLab, type Readings } from '../driver/lab.ts'
import { inputOf, LIST, scriptOf, type RoundShape } from '../script.ts'

const GENERATOR = 1
const ROUND_MS = 120_000
/** The first step of a round carries what taking the input costs. */
const LEFT_OUT = 1

type Tier = Readonly<{ steps: number }>
const TIERS: Readonly<Record<string, Tier>> = { short: { steps: 8 }, full: { steps: 24 } }
const CALLS = [1, 2, 4, 8] as const

const tierOf = (name: string): Tier => {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`fan-out has no tier ${name}`)
  return tier
}

const shapeOf = (calls: number, steps: number): RoundShape => ({
  steps: Array.from({ length: steps }, () => Array.from({ length: calls }, () => LIST)),
})

export type Rung = Readonly<{ calls: number; wallMs: number; commits: number; operations: number }>

const committed = (readings: Readings): Readonly<{ commits: number; operations: number }> => ({
  commits: readings.commits.reduce((sum, item) => sum + item.committed, 0),
  operations: readings.commits.reduce((sum, item) => sum + (item.operations ?? 0), 0),
})

/** The time of a step from the times the requests of its round arrived: the first steps are left out. */
export function stepMsOf(arrivedMs: readonly number[]): number {
  const from = arrivedMs[LEFT_OUT]
  const to = arrivedMs.at(-1)
  if (from === undefined || to === undefined || arrivedMs.length < LEFT_OUT + 2)
    throw new Error('a round of fan-out has too few requests to time a step')
  return (to - from) / (arrivedMs.length - 1 - LEFT_OUT)
}

/** What one more call of a step costs: the slope of the least squares line through the rungs. */
export function perCall(rungs: readonly Rung[], of: (rung: Rung) => number): number {
  const mean = (values: readonly number[]): number =>
    values.reduce((sum, value) => sum + value, 0) / values.length
  const x = mean(rungs.map(rung => rung.calls))
  const y = mean(rungs.map(of))
  const up = rungs.reduce((sum, rung) => sum + (rung.calls - x) * (of(rung) - y), 0)
  return up / rungs.reduce((sum, rung) => sum + (rung.calls - x) ** 2, 0)
}

async function runFanOut(
  place: Parameters<Suite['measure']>[1],
  tier: Tier,
): Promise<readonly Rung[]> {
  const shapes = CALLS.map(calls => shapeOf(calls, tier.steps))
  const lab = await startLab({
    root: place.root,
    directory: join(place.dataDirectory, 'lab'),
    script: scriptOf(shapes).script,
    stepReadings: false,
  })
  try {
    const directory = join(place.dataDirectory, 'client')
    mkdirSync(directory, { recursive: true })
    const client = clientOf({ root: place.root, directory, server: lab.server })
    const session = await client.session()
    const rungs: Rung[] = []
    for (const [index, shape] of shapes.entries()) {
      const seen = lab.steps().length
      const before = committed(await lab.readings())
      const input = await client.send(session, inputOf(index + 1, shape))
      await client.answered(session, input, ROUND_MS)
      const after = committed(await lab.readings())
      const arrived = lab.steps().slice(seen)
      rungs.push({
        calls: CALLS[index] ?? 0,
        wallMs: stepMsOf(arrived.map(step => step.receivedMs)),
        commits: (after.commits - before.commits) / arrived.length,
        operations: (after.operations - before.operations) / arrived.length,
      })
    }
    return rungs
  } finally {
    await lab.stop()
  }
}

const KINDS: readonly (readonly [Exclude<keyof Rung, 'calls'>, string, Reading['kind'], string])[] =
  [
    ['wallMs', 'wall time', 'time', 'ms'],
    ['commits', 'commits', 'clocked', 'commits'],
    ['operations', 'storage operations', 'clocked', 'operations'],
  ]

export const measuredOf = (rungs: readonly Rung[]): Measured => ({
  readings: KINDS.flatMap(([key, name, kind, unit]) => [
    ...rungs.map(rung => ({
      name: `${name} of a step of ${String(rung.calls)} calls`,
      kind,
      unit,
      value: rung[key],
    })),
    { name: `${name} of one more call`, kind, unit, value: perCall(rungs, rung => rung[key]) },
  ]),
  gates: [],
  controls: [],
  digests: [],
})

export const FAN_OUT: Suite = {
  id: 'fan-out',
  title: 'a step that calls several tools at once: what one more call costs',
  tiers: Object.keys(TIERS),
  paths: [
    'packages/storage',
    'packages/session',
    'packages/agent',
    'packages/tool',
    'packages/model',
    'apps/harness-server/src',
    'benchmarks/src',
  ],
  limits: [
    'Every call lists a directory with one file: what a tool itself takes is as small as it gets.',
    'The rounds run in one session, the fewest calls first, so the wider steps stand on a longer history.',
    'Times are those of one run on one machine and gate nothing: a change is judged only by comparing runs.',
  ],
  plan: name => {
    const tier = tierOf(name)
    return {
      workload: {
        suite: 'fan-out',
        generator: GENERATOR,
        tier: name,
        steps: tier.steps,
        calls: [...CALLS],
        call: JSON.stringify(LIST),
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
  measure: async (name, place) => measuredOf(await runFanOut(place, tierOf(name))),
  sample: async (name, place) => {
    const rungs = await runFanOut(place, tierOf(name))
    const widest = rungs.at(-1)
    const narrowest = rungs[0]
    if (widest === undefined || narrowest === undefined) throw new Error('fan-out ran no round')
    return {
      digests: [],
      measures: {
        'wall ms of a step at the most calls': widest.wallMs,
        'wall ms of a step of one call': narrowest.wallMs,
      },
    }
  },
}
