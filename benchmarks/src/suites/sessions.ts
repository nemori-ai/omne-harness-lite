import {
  judgeCount,
  median,
  type Acceptance,
  type Measured,
  type Plan,
  type Suite,
} from '@omne-harness/perf-harness'
import { coverageGate } from '../coverage.ts'
import { BACKGROUND, LIST, readOf, type RoundShape } from '../script.ts'
import {
  runRounds,
  type Opening,
  type Setup,
  type Step,
  type Trajectory,
  type Watching,
} from '../trajectory.ts'
import {
  CHANGES,
  clocked,
  COMMIT_BYTES,
  COMMITS,
  floorOf,
  gatesOf,
  OWN_BYTES,
  OWN_READS,
  QUANTITIES,
  UNSWEPT_READS,
  READS,
  readingsOf,
  sampleOf,
  timesOf,
  VIEWED_BUDGET,
  WALL,
  SYNCS,
  type Axis,
  type Budget,
  type UnitBudget,
} from './scale.ts'
import { SERIES_ROUNDS, seriesGatesOf, seriesReadingsOf } from './series.ts'

const GENERATOR = 2

const ASSEMBLY = {
  server: 'harness-server-lab',
  definition: 'coding',
  model: 'scripted gateway',
  storage: { backend: 'sqlite', journalMode: 'wal', synchronous: 'before-effects' },
} as const

const SETTINGS = { journalMode: 'wal', synchronous: 'full' } as const

const PATHS = [
  'packages/session',
  'packages/agent',
  'packages/context',
  'packages/model',
  'packages/tool',
  'packages/storage',
  'packages/identity',
  'apps/harness-server/src',
  'benchmarks/src',
]

const LIMITS = [
  'The model is a script on this machine: nothing here says what a provider costs.',
  'The script reports what it read and wrote, as an upstream does. An upstream that reports nothing is not covered: the meter then has no call to start from, and every request reads again each earlier call its history cites.',
  'Counts are those of the storage port: SQL statements, pages and system calls under a read or a commit are not counted.',
  'Times are those of one run on one machine and gate nothing.',
  'The wall time of a step runs from one model request reaching the script to the next, taken where the driver receives the line the lab writes for each: it holds the answer of the script, the run of the tool and what the lab does to write that line.',
]

export type Tier = Readonly<{
  rounds: readonly RoundShape[]
  scales: readonly number[]
  setup?: Setup
  known?: Readonly<Record<string, Acceptance>>
}>

export type Judged = Omit<Measured, 'digests'>

export type Definition = Readonly<{
  id: string
  title: string
  limits: readonly string[]
  tiers: Readonly<Record<string, Tier>>
  judge: (trajectory: Trajectory, tier: Tier) => Judged
}>

const planOf = (definition: Definition, name: string, tier: Tier): Plan => ({
  workload: {
    suite: definition.id,
    generator: GENERATOR,
    tier: name,
    rounds: tier.rounds.map(round => ({
      steps: round.steps.map(calls => calls.map(call => JSON.stringify(call))),
      inputBytes: round.inputBytes ?? null,
      attachBytes: round.attachBytes ?? null,
      ...(round.said === undefined
        ? {}
        : { said: round.said.map(one => [one.textBytes, one.reasoningBytes]) }),
    })),
    scales: [...tier.scales],
    files: tier.setup?.files ?? null,
    restartBefore: [...(tier.setup?.restartBefore ?? [])],
    watchAfter: [...(tier.setup?.watchAfter ?? [])],
    ...(tier.setup?.follow === true
      ? { follow: true, rules: (tier.setup.rules ?? []).map(rule => JSON.stringify(rule)) }
      : {}),
  },
  assembly: { ...ASSEMBLY, compactionTrigger: tier.setup?.compactionTrigger ?? 'release' },
  settings: SETTINGS,
  release: true,
})

export function suiteOf(definition: Definition): Suite {
  const tierOf = (tier: string): Tier => {
    const shape = definition.tiers[tier]
    if (shape === undefined) throw new Error(`${definition.id} has no tier ${tier}`)
    return shape
  }
  const run = (tier: Tier, place: Parameters<Suite['measure']>[1]): Promise<Trajectory> =>
    runRounds(place, tier.rounds, tier.setup)
  return {
    id: definition.id,
    title: definition.title,
    tiers: Object.keys(definition.tiers),
    paths: PATHS,
    limits: [...definition.limits, ...LIMITS],
    changes: CHANGES,
    plan: tier => planOf(definition, tier, tierOf(tier)),
    measure: async (name, place) => {
      const tier = tierOf(name)
      const trajectory = await run(tier, place)
      const judged = definition.judge(trajectory, tier)
      return {
        ...judged,
        gates: [
          ...judged.gates,
          coverageGate(trajectory.entryKinds, Object.keys(trajectory.kinds)),
        ],
        digests: trajectory.digests,
      }
    },
    sample: async (name, place) => sampleOf(await run(tierOf(name), place)),
    profile: async (name, place, into) => {
      const tier = tierOf(name)
      if ((tier.setup?.restartBefore ?? []).length > 0)
        return {
          state: 'blocked',
          reason: `${definition.id} restarts the server within a run: one profile does not hold it`,
        }
      const { profiled } = await runRounds(place, tier.rounds, { ...tier.setup, profileTo: into })
      return profiled ?? { state: 'blocked', reason: 'the run left no marks' }
    },
  }
}

export function measuredOf(
  trajectory: Trajectory,
  axis: Axis,
  series?: Readonly<Record<string, Acceptance>>,
): Judged {
  const steps: readonly Step[] = trajectory.steps
  const scale = gatesOf(steps, axis)
  const over =
    series !== undefined && trajectory.rounds.length === SERIES_ROUNDS
      ? seriesGatesOf(trajectory.rounds, series)
      : { gates: [], controls: [] }
  return {
    readings: [
      ...readingsOf(steps, { ...axis, read: [...(axis.read ?? QUANTITIES), WALL, SYNCS] }),
      ...floorOf(steps),
      ...(series === undefined ? [] : seriesReadingsOf(trajectory.rounds)),
      ...timesOf(trajectory),
    ],
    gates: [...scale.gates, ...over.gates],
    controls: [...scale.controls, ...over.controls],
  }
}

const TAKEN = [clocked(COMMITS), COMMIT_BYTES, OWN_BYTES, READS, OWN_READS, UNSWEPT_READS]

export function takenMeasured(
  trajectory: Trajectory,
  openings: readonly Opening[],
  axis: Axis<Opening>,
): Judged {
  const taken = { ...axis, read: TAKEN }
  return {
    readings: [...readingsOf(openings, taken), ...timesOf(trajectory)],
    ...gatesOf(openings, taken),
  }
}

const left = (reason: string): Acceptance => ({ card: '#1758', reason })

const REQUEST_NAMED = left(
  'what a step writes about the request it makes names every message of that request, once each: the request record and the continuation the Agent keeps, the choices of representation, and the reduced request Model keeps. The fourth run took out what was written again and again; storing once what successive requests share is a candidate on #1667',
)

const BUDGET: Budget = {
  viewed: VIEWED_BUDGET,
  from: 'the cost model: what a step reads once the writer answers the standing of the account and the version of the work from its own view',
}

const UNIT: UnitBudget = {
  commits: 8,
  reads: 20,
  from: 'the cost model of a step as one unit of work: what the domains write joins one write set, the process reads from that set what it wrote, and the set is committed once before each effect outside the process',
}

const within = (reason: string): Acceptance => ({ card: '#1811', reason })

const NOT_ONE_UNIT: Readonly<Record<string, Acceptance>> = {
  'commits of a step within the budget of a unit of work': within(
    'a step commits once for every move of its state machines, each commit on its own: the journal of the Agent, Tool, Session and Model, 81 commits when this was accepted. The budget runs B1 to B3 of #1667 join what no effect outside the process stands between',
  ),
  'reads of a step within the budget of a unit of work': within(
    'a step reads back what the process has just written and reduces it again, and reads whole records where it needs one row: 284 reads when this was accepted. The budget runs B1 to B5 of #1667 take these out',
  ),
}

const SMALL_TOOL =
  'The tool is the listing of a directory with one file: large results, background calls and attachments are in their own suites.'

const steps = (count: number): RoundShape => ({
  steps: Array.from({ length: count }, () => [LIST]),
})
const rounds = (count: number): RoundShape[] => Array.from({ length: count }, () => steps(1))

export const stepsJudged = (trajectory: Trajectory, tier: Tier): Judged =>
  measuredOf(trajectory, {
    name: 'step',
    from: 'multi-step: a step reads and commits the same whichever step of the round it is',
    scales: tier.scales,
    placeOf: step => step.step,
    budget: BUDGET,
    unit: UNIT,
    known: { 'commit bytes beyond the request of a step': REQUEST_NAMED },
  })

export const MULTI_STEP = suiteOf({
  id: 'multi-step',
  title: 'one round of many steps: what a step costs as the round grows longer',
  limits: [SMALL_TOOL],
  tiers: {
    short: { rounds: [steps(32)], scales: [4, 8, 16, 32] },
    full: { rounds: [steps(64)], scales: [8, 16, 32, 64] },
  },
  judge: stepsJudged,
})

export const roundsJudged = (trajectory: Trajectory, tier: Tier): Judged =>
  measuredOf(
    trajectory,
    {
      name: 'round',
      from: 'multi-round: a step reads and commits the same however many rounds came before',
      scales: tier.scales,
      placeOf: step => step.round,
      budget: BUDGET,
      unit: UNIT,
      known: {
        'commit bytes beyond the request of a step': REQUEST_NAMED,
        ...NOT_ONE_UNIT,
        ...tier.known,
      },
    },
    tier.known ?? {},
  )

export const MULTI_ROUND = suiteOf({
  id: 'multi-round',
  title: 'many rounds of one step: what a step costs as the session grows older',
  limits: [SMALL_TOOL],
  tiers: {
    short: { rounds: rounds(16), scales: [2, 4, 8, 16] },
    full: {
      rounds: rounds(SERIES_ROUNDS),
      scales: [25, 50, 100, 200],
      known: {
        'commits of a step': left(
          'past a hundred rounds a step commits two to four times more. The fourth run did not find what adds them: a candidate on #1667',
        ),
        'wall time of a round over the rounds': {
          card: '#1778',
          reason:
            'the late rounds take about 1.25 times as long as the early ones, inside the limit of 1.5; it was about twice before run 4B of #1667. The rise is still a straight line, about 5 ms more for every round, and the growth judgment sees it in most runs. A run whose scatter hides the line passes and asks for this acceptance to be removed: that is the scatter, not the product, so measure three times before removing it. What is left is that every stage passes the whole request through itself for every model request: Request Context measures the whole and the fixed part, Model shapes, stores, reads back and encodes it, and the journal of the Agent digests its whole input at every commit. Taking these passes out needs a message to keep one identity from the session log to Model, with what is derived from it kept once: a mechanism across four domains, a candidate on #1667',
        },
      },
    },
  },
  judge: roundsJudged,
})

const KIB = 1024
const SIZES = [1, 2, 4, 8]
const sized = (cycles: number): RoundShape => ({
  steps: Array.from({ length: cycles * SIZES.length }, (_, index) => [
    readOf(`sized-${String(SIZES[index % SIZES.length])}k.txt`),
  ]),
})
const sizeAt = (step: Step): number => SIZES[(step.step - 1) % SIZES.length] ?? 0

export const TOOL_RESULT = suiteOf({
  id: 'tool-result',
  title: 'results of doubling size: what a step costs as its tool result grows',
  limits: [
    'Results stay under the size the product keeps inline: a result it keeps apart takes another path, with more commits.',
  ],
  tiers: {
    short: {
      rounds: [sized(4)],
      scales: SIZES,
      setup: {
        files: Object.fromEntries(SIZES.map(size => [`sized-${String(size)}k.txt`, size * KIB])),
      },
    },
    full: {
      rounds: [sized(16)],
      scales: SIZES,
      setup: {
        files: Object.fromEntries(SIZES.map(size => [`sized-${String(size)}k.txt`, size * KIB])),
      },
    },
  },
  judge: (trajectory, tier) =>
    measuredOf(trajectory, {
      name: 'result KiB',
      from: 'tool-result: a step reads and commits as often whatever the size of its result',
      scales: tier.scales,
      placeOf: sizeAt,
      gated: [COMMITS, READS],
      mustFail: { what: 'the size of the result, which doubles', of: sizeAt },
      known: {},
    }),
})

const launching = (count: number): RoundShape => ({
  steps: Array.from({ length: count }, () => [BACKGROUND]),
})

const DUE_TIMERS: Acceptance = {
  card: '#1823',
  reason:
    'with calls that really run in the background, the reads of a step rise with the calls that are open: about 295, 326, 390 and 1350 to 1570 at 2, 4, 8 and 16, of which the due timers of the tool ledger (tool.due.read) are 1080 to 1300 at 16, and a step takes 4.3 to 5.2 s there against 0.95 s. Every run of a call instance first reads the due timers of its tenant and wakes the call of the next one (tool-host-local, foreground-timers): a candidate cause, not yet told apart by an experiment. The baseline before this card was taken without the session bus in the environment of the lab: every call handed to the background was then rejected as unavailable at once, and no process ran.',
}

export const backgroundJudged = (trajectory: Trajectory, tier: Tier): Judged =>
  measuredOf(trajectory, {
    name: 'open background calls',
    from: 'background-calls: a step reads and commits the same however many calls are open in the background',
    scales: tier.scales,
    placeOf: step => step.step,
    gated: [READS],
    read: [clocked(COMMITS), clocked(COMMIT_BYTES), READS],
    known: { 'reads of a step': DUE_TIMERS, ...tier.known },
  })

export const BACKGROUND_CALLS = suiteOf({
  id: 'background-calls',
  title: 'commands left running in the background: what a step costs as more of them are open',
  limits: [
    'The commands sleep: none of them ends, writes output or wakes the session while the suite runs.',
    'What a command leaves in the log carries process facts that differ from run to run, so the bytes a step commits move by a fraction of a percent and are read with the clocked readings.',
  ],
  tiers: {
    short: { rounds: [launching(16)], scales: [2, 4, 8, 16] },
    full: { rounds: [launching(32)], scales: [4, 8, 16, 32] },
  },
  judge: backgroundJudged,
})

const ATTACHED_KIB = [64, 128, 256, 512]
const attaching = (cycles: number): RoundShape[] => [
  { steps: [[LIST]] },
  { steps: [[LIST]] },
  ...Array.from({ length: cycles }, (_, cycle) =>
    (cycle % 2 === 0 ? ATTACHED_KIB : ATTACHED_KIB.toReversed()).map(size => ({
      steps: [[LIST]],
      attachBytes: size * KIB,
    })),
  ).flat(),
]
const attachedIn =
  (tier: Tier) =>
  (opening: Opening): number =>
    (tier.rounds[opening.round - 1]?.attachBytes ?? 0) / KIB

export const ATTACHMENTS = suiteOf({
  id: 'attachments',
  title: 'inputs with a file of doubling size: what taking the input costs as the file grows',
  limits: [
    'The file is a document of filler text sent with the input; images, audio and what a tool or a model produces are not in this workload.',
    'A file goes up in parts, each a commit: the commits of taking an input rise by design with the parts and are read, not held.',
    'The second round of a session reads less than the rounds after it, so two rounds come before the first file; each size is sent at least three times, in turning order, and the middle one is read.',
    SMALL_TOOL,
  ],
  tiers: {
    short: { rounds: attaching(3), scales: ATTACHED_KIB },
    full: { rounds: attaching(6), scales: ATTACHED_KIB },
  },
  judge: (trajectory, tier) =>
    takenMeasured(trajectory, trajectory.openings, {
      name: 'attached KiB',
      span: 'taking an input',
      from: 'attachments: beyond the recognition of one more request for each part of the file, taking an input reads as often whatever the size of the file',
      scales: tier.scales,
      placeOf: attachedIn(tier),
      gated: [OWN_READS],
      mustFail: { what: 'the size of the file, which doubles', of: attachedIn(tier) },
      known: {},
    }),
})

const LONG_INPUT = 100_000
const TRIGGER = '20'
const longRounds = (count: number): RoundShape[] =>
  Array.from({ length: count }, () => ({ steps: [[LIST]], inputBytes: LONG_INPUT }))

export function compactionsOf(trajectory: Pick<Trajectory, 'openings'>): Opening[] {
  let ordinal = 0
  return trajectory.openings
    .filter(opening => opening.compactions > 0)
    .map(opening => ({ ...opening, round: (ordinal += 1) }))
}

export const COMPACTION = suiteOf({
  id: 'compaction',
  title: 'a session that compacts again and again: what a compaction costs as more came before it',
  limits: [
    'A compaction is due at a fifth of the window of the model, not at the four fifths of the release, so that a run of minutes reaches several.',
    'The summary is generated text of a fixed size: what a model would write is not measured.',
    SMALL_TOOL,
  ],
  tiers: {
    short: {
      rounds: longRounds(14),
      scales: [1, 2, 4],
      setup: { compactionTrigger: TRIGGER },
    },
    full: {
      rounds: longRounds(24),
      scales: [1, 2, 4, 8],
      setup: { compactionTrigger: TRIGGER },
    },
  },
  judge: (trajectory, tier) => {
    const compactions = compactionsOf(trajectory)
    const axis: Axis<Opening> = {
      name: 'compaction',
      span: 'taking an input that compacts',
      from: 'compaction: a compaction reads as often however many compactions came before it',
      scales: tier.scales,
      placeOf: opening => opening.round,
      gated: [READS],
      mustFail: {
        what: 'the number of the compaction, which doubles',
        of: opening => opening.round,
      },
      known: {
        'reads of taking an input that compacts': left(
          'the frozen input of a compaction names every original message of the session so far, and each is read three times: with more compactions before it there are more of them. The fourth run took the reads of a compaction from several hundred more each time to some thirty; what the input of a compaction should name belongs to Context, a candidate on #1667',
        ),
      },
    }
    return takenMeasured(trajectory, compactions, axis)
  },
})

const COLD_AFTER = [2, 4, 8, 16]

export const COLD_OPEN = suiteOf({
  id: 'cold-open',
  title:
    'a server started anew on a session: what taking the next input costs as the session is longer',
  limits: [
    'The session is opened by its next input. A client that only reads or watches the session after the restart is the catch-up suite.',
    'No compaction happens in this workload: the whole history is the current view.',
    'After a restart the first preparation of a request reads once each call the request cites, one for every round before. On the short tier that rise stays within the allowance of the reads.',
    'A restart recovers on its own clock. The commits of this span come in steps of five and move by one or two steps from run to run at equal work, so they are read and not held. The sweep of the tool ledger runs on that clock too and reads nothing or some twenty times within the span: the reads are held without it. The span lasts some twenty seconds, and what the product polls on a clock (the calendar, the notifications, the list of assets, the tasks of compaction, the register of goals) falls into it some fifteen times more or fewer from run to run: the reads are held with an allowance of four percent. The bytes beyond the request rise by one to two percent for each doubling of the session, more than that clock moves them (about half a percent): they are held with the allowance of the bytes, and fail by a known cause.',
    SMALL_TOOL,
  ],
  tiers: {
    short: {
      rounds: rounds(17),
      scales: COLD_AFTER,
      setup: { restartBefore: COLD_AFTER.map(after => after + 1) },
    },
    full: {
      rounds: rounds(65),
      scales: [8, 16, 32, 64],
      setup: { restartBefore: [9, 17, 33, 65] },
    },
  },
  judge: (trajectory, tier) => {
    const cold = trajectory.openings.filter(opening => opening.cold)
    const judged = takenMeasured(trajectory, cold, {
      name: 'rounds before the restart',
      span: 'taking the first input after a restart',
      from: 'cold-open: the first input after a restart costs the same however long the session is',
      scales: tier.scales,
      placeOf: opening => opening.round - 1,
      gated: [OWN_BYTES, UNSWEPT_READS],
      known: {
        'commit bytes beyond the request of taking the first input after a restart': REQUEST_NAMED,
      },
    })
    const wallTimes = cold.flatMap(opening =>
      opening.wallMs === undefined ? [] : [opening.wallMs],
    )
    return {
      ...judged,
      readings: [
        ...judged.readings,
        ...(wallTimes.length === 0
          ? []
          : [
              {
                name: 'wall ms of taking the first input after a restart',
                kind: 'time' as const,
                unit: 'ms',
                value: median(wallTimes),
              },
            ]),
      ],
    }
  },
})

const WATCH_AFTER = [2, 4, 8, 16]
const NOTHING_WRITTEN = {
  value: 0,
  from: 'catch-up: opening an observation writes nothing',
  budget: 0,
}

export function writesOf(
  trajectory: Pick<Trajectory, 'watchings' | 'steps'>,
): Pick<Measured, 'gates' | 'controls'> {
  const name = 'commits of opening an observation'
  const middle = (of: (watching: Watching) => number): number =>
    trajectory.watchings.length === 0 ? Number.NaN : median(trajectory.watchings.map(of))
  const held = judgeCount(
    middle(watching => watching.commits),
    NOTHING_WRITTEN,
  )
  const step = judgeCount(trajectory.steps[0]?.commits ?? Number.NaN, NOTHING_WRITTEN)
  const bytes = judgeCount(
    middle(watching => watching.commitBytes),
    NOTHING_WRITTEN,
  )
  const detailOf = (verdict: typeof held): string =>
    verdict.state === 'blocked'
      ? verdict.reason
      : verdict.state === 'fail'
        ? verdict.reason
        : `measured ${String(verdict.measured)}, expected ${String(verdict.expected)}`
  return {
    gates: [{ name, from: NOTHING_WRITTEN.from, state: held.state, detail: detailOf(held) }],
    controls: [
      {
        gate: name,
        expected: 'fail',
        state: step.state,
        detail: `the commits of a step of the same run, which writes: ${detailOf(step)}`,
      },
      {
        gate: name,
        expected: 'pass',
        state: bytes.state,
        detail: 'the bytes committed while the observations opened',
      },
    ],
  }
}

export const CATCH_UP = suiteOf({
  id: 'catch-up',
  title:
    'a client that comes back to a session: what opening an observation costs as the session is longer',
  limits: [
    'The client opens an observation and leaves at its first frame. Reading the history it missed, page by page, is not in this workload.',
    'No round runs while the client comes back: a stream of a reply in progress is not opened.',
    SMALL_TOOL,
  ],
  tiers: {
    short: { rounds: rounds(16), scales: WATCH_AFTER, setup: { watchAfter: WATCH_AFTER } },
    full: {
      rounds: rounds(64),
      scales: [8, 16, 32, 64],
      setup: { watchAfter: [8, 16, 32, 64] },
    },
  },
  judge: (trajectory, tier) => {
    const axis: Axis<Watching> = {
      name: 'rounds before',
      span: 'opening an observation',
      from: 'catch-up: opening an observation reads as often however long the session is',
      scales: tier.scales,
      placeOf: watching => watching.round,
      gated: [READS],
      read: [READS],
      known: {},
    }
    const reads = gatesOf(trajectory.watchings, axis)
    const writes = writesOf(trajectory)
    return {
      readings: [
        ...readingsOf(trajectory.watchings, axis),
        ...(() => {
          const wallTimes = trajectory.watchings.flatMap(watching =>
            watching.wallMs === undefined ? [] : [watching.wallMs],
          )
          return wallTimes.length === 0
            ? []
            : [
                {
                  name: 'wall ms of opening an observation',
                  kind: 'time' as const,
                  unit: 'ms',
                  value: median(wallTimes),
                },
              ]
        })(),
        {
          name: 'commits of opening an observation',
          kind: 'count',
          unit: 'commits',
          value: median(trajectory.watchings.map(watching => watching.commits)),
        },
        ...timesOf(trajectory),
      ],
      gates: [...reads.gates, ...writes.gates],
      controls: [...reads.controls, ...writes.controls],
    }
  },
})
