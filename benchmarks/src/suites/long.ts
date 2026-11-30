import {
  judgeBudget,
  median,
  type Acceptance,
  type Control,
  type Gate,
  type Reading,
} from '@omne-harness/perf-harness'
import { playedOf, replayOf, type Replay } from '../replay.ts'
import { SUMMARY_WORDS } from '../script.ts'
import type { Shape } from '../shape.ts'
import { syntheticShape } from '../synthetic.ts'
import type { Step, Trajectory } from '../trajectory.ts'
import {
  clocked,
  COMMIT_BYTES,
  COMMITS,
  gatesOf,
  GATEWAY,
  nameOf,
  OWN_BYTES,
  OWN_TIME,
  READS,
  rungsOf,
  type Axis,
  type Rung,
} from './scale.ts'
import { measuredOf, suiteOf, type Judged, type Tier } from './sessions.ts'

export type Held = Readonly<{ doubling: number; slower: number }>

export const STRICT: Held = { doubling: 0, slower: 1.2 }
export const COARSE: Held = { doubling: 0.15, slower: 1.5 }
export const STRETCHES = [1, 2, 4, 8] as const

export const stretchOf = (step: Step): number => (step.othersBefore ?? 0) + 1

const FROM =
  'long-session: a step costs what it adds, however long the history is and however often it was compacted'

const COUNTED = [clocked(COMMITS), OWN_BYTES, READS]

const axisOf = (
  scales: readonly number[],
  known: Readonly<Record<string, Acceptance>>,
  held: Held,
): Axis => ({
  name: 'stretch',
  from: FROM,
  scales,
  placeOf: stretchOf,
  gated: COUNTED.map(quantity => ({
    ...quantity,
    allowance: Math.max(quantity.allowance, held.doubling),
  })),
  read: [...COUNTED, COMMIT_BYTES, GATEWAY, OWN_TIME],
  byTheClock: true,
  mustFail: {
    what: 'the number of the round, which grows with the history',
    of: step => step.round,
  },
  known,
})

const SLOWED = `${nameOf(OWN_TIME, {})}: the last stretch against the first`

const middleOf = (rung: Rung | undefined, of: (step: Step) => number): number =>
  rung === undefined || rung.steps.length === 0 ? Number.NaN : median(rung.steps.map(of))

export function slowedOf(
  steps: readonly Step[],
  scales: readonly number[],
  known: Readonly<Record<string, Acceptance>>,
  held: Held = STRICT,
): Readonly<{ gates: Gate[]; controls: Control[]; readings: Reading[] }> {
  const rungs = rungsOf(steps, scales, stretchOf)
  const judged = (of: (step: Step) => number) => {
    const first = middleOf(rungs[0], of)
    const last = middleOf(rungs.at(-1), of)
    return {
      first,
      last,
      verdict: Number.isFinite(first)
        ? judgeBudget(last, first * held.slower)
        : ({ state: 'blocked', reason: 'the first stretch has no step' } as const),
    }
  }
  const own = judged(OWN_TIME.of)
  const order = new Map(steps.map((step, index) => [step, index + 1]))
  const later = judged(step => order.get(step) ?? Number.NaN)
  const level = judged(() => 1)
  const accepted = known[SLOWED]
  const detail =
    own.verdict.state === 'blocked'
      ? own.verdict.reason
      : `first ${own.first.toFixed(1)} ms, last ${own.last.toFixed(1)} ms, ratio ${(own.last / own.first).toFixed(3)}, at most ${String(held.slower)}`
  return {
    gates: [
      {
        name: SLOWED,
        from: FROM,
        state: own.verdict.state,
        detail,
        ...(accepted === undefined ? {} : { known: accepted }),
      },
    ],
    controls: [
      {
        gate: SLOWED,
        expected: 'fail',
        state: later.verdict.state,
        detail: 'the place of the step in the trajectory, which grows with the history',
      },
      {
        gate: SLOWED,
        expected: 'pass',
        state: level.verdict.state,
        detail: 'a count that is one in every stretch',
      },
    ],
    readings: [
      {
        name: `${SLOWED}, as a ratio`,
        kind: 'time',
        unit: 'ratio',
        value: own.last / own.first,
      },
    ],
  }
}

export function heldOf(
  steps: readonly Step[],
  scales: readonly number[],
  held: Held,
): Readonly<{ gates: Gate[]; controls: Control[] }> {
  const scaled = gatesOf(steps, axisOf(scales, {}, held))
  const slowed = slowedOf(steps, scales, {}, held)
  return {
    gates: [...scaled.gates, ...slowed.gates],
    controls: [...scaled.controls, ...slowed.controls],
  }
}

export function longJudged(trajectory: Trajectory, tier: Tier, held: Held = COARSE): Judged {
  const known = tier.known ?? {}
  const scaled = measuredOf(trajectory, axisOf(tier.scales, known, held))
  const slowed = slowedOf(trajectory.steps, tier.scales, known, held)
  const compactions = trajectory.steps.reduce((sum, step) => sum + step.otherRequests, 0)
  return {
    readings: [
      ...scaled.readings,
      ...slowed.readings,
      {
        name: 'compactions of the trajectory',
        kind: 'count',
        unit: 'compactions',
        value: compactions,
      },
    ],
    gates: [...scaled.gates, ...slowed.gates],
    controls: [...scaled.controls, ...slowed.controls],
  }
}

export function tierOf(
  shape: Shape,
  scales: readonly number[],
  known: Readonly<Record<string, Acceptance>> = {},
  trigger?: number,
): Tier & Readonly<{ replay: Replay }> {
  const replay = replayOf(shape, trigger)
  const played = playedOf(replay)
  return {
    rounds: played.rounds,
    scales,
    known,
    replay,
    setup: {
      follow: true,
      files: played.files,
      compactionTrigger: String(replay.triggerPercent),
      rules: [{ when: { has: [SUMMARY_WORDS] }, text: { seed: 9, bytes: replay.summaryBytes } }],
    },
  }
}

export const SYNTHETIC = {
  seed: 7,
  stretches: 8,
  window: 301_200,
  start: 20_000,
  floor: 150_000,
  bytesAToken: 0.5,
} as const
const LONGER = { ...SYNTHETIC, stretches: 16 } as const
const DUE = 25
const TWICE = [2, 4, 8, 16] as const

const LIMITS = [
  'The tiers in the repository replay a shape made from a seed after the statistics of three real sessions: steps of a round, calls of a step, kinds of call, sizes. A compaction is due at a quarter of the window and a step adds several times what a real step adds, so that a run of minutes compacts seven times; a real session compacts at hundreds of thousands of tokens, after hundreds of steps.',
  'A real shape is replayed from a file on this machine and is not in the repository: it holds sizes only, and its results are not a baseline.',
  'The tools of the source are not run: a call reads a file of the size of the result, writes a text of the size of the arguments, or runs cat on such a file.',
  'The wall time of a step holds the calls that stand in for the tools. What the scripted gateway spent is read apart and taken out.',
]

export const LONG_SESSION = suiteOf({
  id: 'long-session',
  title:
    'a session replayed after the shape of a real long one: what a step costs as the history grows and is compacted again and again',
  limits: LIMITS,
  tiers: {
    short: tierOf(syntheticShape(SYNTHETIC), STRETCHES, {}, DUE),
    full: tierOf(syntheticShape(LONGER), TWICE, {}, DUE),
  },
  judge: longJudged,
})
