import {
  judgeCount,
  median,
  type CountVerdict,
  type Expectation,
  type Measured,
  type Reading,
  type Suite,
} from '@omne-harness/perf-harness'
import type { Continuation, Done, Driver } from '../objects/object.ts'

const GENERATOR = 1

export const ALIGNED: Continuation = {
  turns: 100,
  callsPerTurn: 8,
  fileBytes: 2048,
  inputBytes: 26,
  answer: { textBytes: 160, reasoningBytes: 240 },
}

const TIERS: Readonly<Record<string, Continuation>> = { short: ALIGNED, full: ALIGNED }

const SETTINGS = { journalMode: 'wal', synchronous: 'full' } as const

export const TURN = 'wall time of a turn'
const REQUESTS = 'requests of the turns'
const CALLS = 'tool calls of the turns'

const LIMITS = [
  'The question is the one dsh asks in benchmarks/agent-continuation, profile-continuation, at commit 841f76d3c: 100 turns from an empty session; in each turn one request is answered with 8 calls that read one file of 2,048 bytes, then one request is answered with 240 bytes of reasoning and 160 of text. Objects are aligned on turns and content bytes, not on events or records.',
  'What an object does to keep a turn is its own and is not aligned: omne commits each step to SQLite and syncs before every effect outside the process; dsh keeps the session in JSONL files compressed with zstd. A ratio of two objects is the time of this work on this machine with what each promises, not of one promise.',
  'Both models are scripts on this machine and both tools read the same file: nothing here says what a provider, a large file or a long history costs.',
  'Times are those of one run on one machine and gate nothing: two objects are judged only by perf versus, in rounds within one run.',
]

const detailOf = (verdict: CountVerdict): string =>
  verdict.state === 'pass'
    ? `measured ${String(verdict.measured)}, expected ${String(verdict.expected)}`
    : verdict.reason

const asked = (value: number, from: string): Expectation => ({ value, budget: value, from })

function gatesOf(work: Continuation, done: Done): Pick<Measured, 'gates' | 'controls'> {
  const held = [
    {
      name: REQUESTS,
      measured: done.requests,
      expected: asked(
        work.turns * 2,
        'continuation: a turn asks the model twice, once to call the tools and once to answer',
      ),
      fails: { value: done.calls, what: 'the tool calls of the same run' },
      passes: { value: work.turns * 2, what: 'two for every turn of the workload' },
    },
    {
      name: CALLS,
      measured: done.calls,
      expected: asked(
        work.turns * work.callsPerTurn,
        `continuation: a turn reads the file ${String(work.callsPerTurn)} times`,
      ),
      fails: { value: done.requests, what: 'the requests of the same run' },
      passes: {
        value: work.turns * work.callsPerTurn,
        what: `${String(work.callsPerTurn)} for every turn of the workload`,
      },
    },
  ]
  return {
    gates: held.map(one => {
      const verdict = judgeCount(one.measured, one.expected)
      return {
        name: one.name,
        from: one.expected.from,
        state: verdict.state,
        detail: detailOf(verdict),
      }
    }),
    controls: held.flatMap(one => [
      {
        gate: one.name,
        expected: 'fail' as const,
        state: judgeCount(one.fails.value, one.expected).state,
        detail: one.fails.what,
      },
      {
        gate: one.name,
        expected: 'pass' as const,
        state: judgeCount(one.passes.value, one.expected).state,
        detail: one.passes.what,
      },
    ]),
  }
}

export const digestsOf = (done: Done): string[] => [
  `turns ${String(done.turns)}`,
  `requests ${String(done.requests)}`,
  `tool calls ${String(done.calls)}`,
]

const time = (name: string, value: number): Reading => ({ name, kind: 'time', unit: 'ms', value })

function endsOf(each: readonly number[]): Reading[] {
  const tenth = Math.max(1, Math.floor(each.length / 10))
  if (each.length < 2 * tenth) return []
  const span = (from: number): string => `turns ${String(from + 1)} to ${String(from + tenth)}`
  const last = each.length - tenth
  return [
    time(`${TURN}, ${span(0)}`, median(each.slice(0, tenth))),
    time(`${TURN}, ${span(last)}`, median(each.slice(last))),
  ]
}

export const measuredOf = (work: Continuation, done: Done): Measured => ({
  readings: [
    { name: 'turns ended', kind: 'count', unit: 'turns', value: done.turns },
    { name: REQUESTS, kind: 'count', unit: 'requests', value: done.requests },
    { name: CALLS, kind: 'count', unit: 'calls', value: done.calls },
    time('wall time of the turns', done.turnsMs),
    time(TURN, done.turnsMs / work.turns),
    ...(done.eachTurnMs === null ? [] : endsOf(done.eachTurnMs)),
    ...(done.startMs === null ? [] : [time('start of the object', done.startMs)]),
    ...(done.processorMs === null ? [] : [time('processor time of the object', done.processorMs)]),
  ],
  ...gatesOf(work, done),
  digests: digestsOf(done),
})

export function continuationOf(driver: Driver): Suite {
  const id = driver.id === 'omne' ? 'continuation' : `continuation-${driver.id}`
  const workOf = (tier: string): Continuation => {
    const work = TIERS[tier]
    if (work === undefined) throw new Error(`${id} has no tier ${tier}`)
    return work
  }
  return {
    id,
    title: `${driver.title}: the turns of the agent-continuation benchmark of dsh, aligned on turns and content bytes`,
    tiers: Object.keys(TIERS),
    paths: driver.paths,
    limits: [...LIMITS, ...driver.limits],
    plan: tier => ({
      workload: { suite: 'continuation', generator: GENERATOR, tier, ...workOf(tier) },
      assembly: driver.assembly,
      settings: SETTINGS,
      release: true,
    }),
    measure: async (tier, place) => {
      const work = workOf(tier)
      return measuredOf(work, await driver.run(work, place))
    },
    sample: async (tier, place) => {
      const work = workOf(tier)
      const done = await driver.run(work, place)
      return { digests: digestsOf(done), measures: { [TURN]: done.turnsMs / work.turns } }
    },
  }
}
