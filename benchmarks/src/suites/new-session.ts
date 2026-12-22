import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { median, type Measured, type Reading, type Suite } from '@omne-harness/perf-harness'
import { clientOf } from '../driver/client.ts'
import { startLab, type Readings } from '../driver/lab.ts'
import { until } from '../driver/process.ts'
import { inputOf, LIST, scriptOf, type RoundShape } from '../script.ts'
import { timesOf } from './scale.ts'

const GENERATOR = 1
const SHAPE: RoundShape = { steps: [[LIST]] }
const TIERS: Readonly<Record<string, Readonly<{ sessions: number }>>> = {
  short: { sessions: 3 },
  full: { sessions: 5 },
}

type Sample = Readonly<{
  wallMs: number
  reads: number
  commits: number
  commitBytes: number
  readerStarts: ReaderStarts
}>

export type ReaderStarts = Readonly<{
  tenantOpened: number
  tenantStayed: number
  otherOpened: number
}>

/** The read Workers started, and kept across a migration, between two readings: on tenant domains and on the rest. */
export function readerStartsBetween(before: Readings, after: Readings): ReaderStarts {
  const total = (readings: Readings, tenant: boolean, pick: 'opened' | 'stayed'): number =>
    (readings.readers ?? [])
      .filter(row => row.domain.startsWith('tenant/') === tenant)
      .reduce((sum, row) => sum + row[pick], 0)
  const delta = (tenant: boolean, pick: 'opened' | 'stayed'): number =>
    total(after, tenant, pick) - total(before, tenant, pick)
  return {
    tenantOpened: delta(true, 'opened'),
    tenantStayed: delta(true, 'stayed'),
    otherOpened: delta(false, 'opened'),
  }
}
type Run = Readonly<{
  samples: readonly Sample[]
  startupMs: readonly number[]
  wallMs: number
  processorMs: number | null
}>

const tierOf = (name: string): Readonly<{ sessions: number }> => {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`new-session has no tier ${name}`)
  return tier
}

const readsIn = (readings: Readings): number =>
  readings.reads.reduce((sum, item) => sum + item.read, 0)
const commitsIn = (readings: Readings): number =>
  readings.commits.reduce((sum, item) => sum + item.committed, 0)
const bytesIn = (readings: Readings): number =>
  readings.commits.reduce((sum, item) => sum + item.bytes, 0)

async function runNewSession(
  place: Parameters<Suite['measure']>[1],
  tier: Readonly<{ sessions: number }>,
): Promise<Run> {
  const lab = await startLab({
    root: place.root,
    directory: join(place.dataDirectory, 'lab'),
    script: scriptOf([SHAPE]).script,
  })
  try {
    const directory = join(place.dataDirectory, 'client')
    mkdirSync(directory, { recursive: true })
    const client = clientOf({ root: place.root, directory, server: lab.server })
    await client.enter()
    const samples: Sample[] = []
    const from = process.hrtime.bigint()
    for (let index = 0; index < tier.sessions; index += 1) {
      const before = await lab.readings()
      const seen = lab.steps().length
      const startedAt = performance.now()
      const session = await client.open('coding')
      const input = inputOf(1, SHAPE)
      const inputId = await client.send(session, input)
      const first = await until(
        () => (lab.steps().length > seen ? lab.steps()[seen] : undefined),
        'the first model request of a new session',
        60_000,
      )
      const wallMs = first.receivedMs - startedAt
      const after = await lab.readings()
      samples.push({
        wallMs,
        reads: readsIn(after) - readsIn(before),
        commits: commitsIn(after) - commitsIn(before),
        commitBytes: bytesIn(after) - bytesIn(before),
        readerStarts: readerStartsBetween(before, after),
      })
      await client.answered(session, inputId, 60_000)
    }
    return {
      samples,
      startupMs: [lab.readyMs],
      wallMs: Number(process.hrtime.bigint() - from) / 1e6,
      processorMs: lab.processorMs(),
    }
  } finally {
    await lab.stop()
  }
}

/** The first session is the one its tenant is set up for; the later ones find the tenant ready. */
const firstSessionOf = (run: Run): Reading[] => {
  const first = run.samples[0]
  if (first === undefined) return []
  const reading = (name: string, value: number, kind: Reading['kind'], unit: string): Reading => ({
    name,
    kind,
    unit,
    value,
  })
  return [
    reading(
      'wall ms of the first new session to its first model request',
      first.wallMs,
      'time',
      'ms',
    ),
    reading(
      'read Workers started on tenant domains by the first new session',
      first.readerStarts.tenantOpened,
      'clocked',
      'Workers',
    ),
    reading(
      'read Workers kept across a migration on tenant domains by the first new session',
      first.readerStarts.tenantStayed,
      'clocked',
      'Workers',
    ),
    reading(
      'read Workers started on other domains by the first new session',
      first.readerStarts.otherOpened,
      'clocked',
      'Workers',
    ),
  ]
}

const measuredOf = (run: Run): Measured => {
  const values = (pick: (sample: Sample) => number): number => median(run.samples.map(pick))
  const reading = (name: string, value: number, kind: Reading['kind'], unit: string): Reading => ({
    name,
    kind,
    unit,
    value,
  })
  return {
    readings: [
      reading(
        'wall ms of creating a new session to its first model request',
        values(s => s.wallMs),
        'time',
        'ms',
      ),
      reading(
        'reads of creating a new session to its first model request',
        values(s => s.reads),
        'clocked',
        'reads',
      ),
      reading(
        'commits of creating a new session to its first model request',
        values(s => s.commits),
        'clocked',
        'commits',
      ),
      reading(
        'commit bytes of creating a new session to its first model request',
        values(s => s.commitBytes),
        'clocked',
        'bytes',
      ),
      ...firstSessionOf(run),
      ...timesOf(run),
    ],
    gates: [],
    controls: [],
    digests: [],
  }
}

export const NEW_SESSION: Suite = {
  id: 'new-session',
  title: 'a new session is created and steps to its first model request',
  tiers: Object.keys(TIERS),
  paths: [
    'packages/session',
    'packages/model',
    'packages/assets',
    'packages/storage',
    'apps/harness-server/src',
    'benchmarks/src',
  ],
  limits: [
    'The session is created through the command line client, as a person or a tool opens one; the first round is one listing call.',
    'The model is a script on this machine: nothing here says what a provider costs.',
    'Times are those of one run on one machine and gate nothing: a change is judged only by comparing runs.',
  ],
  plan: name => {
    const tier = tierOf(name)
    return {
      workload: {
        suite: 'new-session',
        generator: GENERATOR,
        tier: name,
        sessions: tier.sessions,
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
  measure: async (name, place) => measuredOf(await runNewSession(place, tierOf(name))),
  sample: async (name, place) => {
    const run = await runNewSession(place, tierOf(name))
    const first = run.samples[0]
    if (first === undefined) throw new Error('new-session created no session')
    return {
      digests: [],
      measures: {
        'wall ms': run.wallMs,
        'wall ms of a new session': median(run.samples.map(sample => sample.wallMs)),
        'wall ms of the first new session': first.wallMs,
        'wall ms of starting the server': median(run.startupMs),
      },
    }
  },
}
