import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Measured, Suite } from '@omne-harness/perf-harness'
import { clientOf } from '../driver/client.ts'
import { startLab } from '../driver/lab.ts'
import type { Memory } from '../driver/memory.ts'
import { inputOf, LIST, scriptOf, type RoundShape } from '../script.ts'

const GENERATOR = 1
const SHAPE: RoundShape = { steps: [[LIST], [LIST]] }
/** Longer than the release waits before a thread nobody uses leaves (30 s). */
const IDLE_MS = 45_000
const ROUND_MS = 120_000
const MIB = 1024 ** 2

type Tier = Readonly<{ tenants: number }>
const TIERS: Readonly<Record<string, Tier>> = { short: { tenants: 1 }, full: { tenants: 4 } }

const tierOf = (name: string): Tier => {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`idle has no tier ${name}`)
  return tier
}

const rested = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))

type Run = Readonly<{ worked: Memory; idle: Memory }>

const known = (memory: Memory | null): Memory => {
  if (memory === null) throw new Error('this platform does not say the memory of a process')
  return memory
}

async function runIdle(place: Parameters<Suite['measure']>[1], tier: Tier): Promise<Run> {
  const lab = await startLab({
    root: place.root,
    directory: join(place.dataDirectory, 'lab'),
    script: scriptOf([SHAPE]).script,
    stepReadings: false,
  })
  try {
    known(lab.memory())
    for (let index = 0; index < tier.tenants; index += 1) {
      const directory = join(place.dataDirectory, `client-${String(index)}`)
      mkdirSync(directory, { recursive: true })
      const client = clientOf({ root: place.root, directory, server: lab.server })
      const session = await client.session()
      await client.answered(session, await client.send(session, inputOf(1, SHAPE)), ROUND_MS)
    }
    const worked = known(lab.memory())
    await rested(IDLE_MS)
    return { worked, idle: known(lab.memory()) }
  } finally {
    await lab.stop()
  }
}

const NAMES: readonly (readonly [keyof Memory, string])[] = [
  ['sum', 'the whole server'],
  ['daemon', 'the daemon'],
  ['storage', 'the storage service'],
  ['worker', 'the workers'],
  ['other', 'the processes they started'],
]

export const measuredOf = (run: Run): Measured => ({
  readings: (['worked', 'idle'] as const).flatMap(when =>
    NAMES.map(([role, name]) => ({
      name: `memory of ${name}, ${when === 'idle' ? `idle for ${String(IDLE_MS / 1000)} s` : 'right after a round'}`,
      kind: 'clocked' as const,
      unit: 'MiB',
      value: Math.round(run[when][role] / MIB),
    })),
  ),
  gates: [],
  controls: [],
  digests: [],
})

export const IDLE: Suite = {
  id: 'idle',
  title: 'a server that worked and is left alone: the memory it keeps',
  tiers: Object.keys(TIERS),
  paths: ['packages/storage', 'packages/session', 'apps/harness-server/src', 'benchmarks/src'],
  limits: [
    'The memory is what the platform charges to each process: the footprint on macOS, the proportional share on Linux. Elsewhere the suite does not run.',
    'Each tenant has one session with one short round behind it, and nobody watches it.',
    'The readings are of one run on one machine and gate nothing: a change is judged only by comparing runs.',
  ],
  plan: name => {
    const tier = tierOf(name)
    return {
      workload: {
        suite: 'idle',
        generator: GENERATOR,
        tier: name,
        tenants: tier.tenants,
        idleMs: IDLE_MS,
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
  measure: async (name, place) => measuredOf(await runIdle(place, tierOf(name))),
  sample: async (name, place) => {
    const { idle } = await runIdle(place, tierOf(name))
    return { digests: [], measures: { 'idle memory of the server': idle.sum / MIB } }
  },
}
