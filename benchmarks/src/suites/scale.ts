import {
  judgeBudget,
  judgeScale,
  median,
  type Acceptance,
  type BudgetVerdict,
  type Control,
  type Gate,
  type Measured,
  type Reading,
  type ScaleVerdict,
} from '@omne-harness/perf-harness'
import type { Step, Trajectory } from '../trajectory.ts'

export const READ_ALLOWANCE = 0.02
export const BYTE_ALLOWANCE = 0.001
export const RESTART_READ_ALLOWANCE = 0.04

export type Span = Readonly<{
  reads: number
  commits: number
  commitBytes: number
  requestBytes: number
  homeBytes: number
  wallMs?: number
  gatewayMs?: number
  syncs?: number
  byHandler?: Readonly<Record<string, number>>
  byParticipant?: Readonly<Record<string, number>>
}>

export type Rung<T extends Span = Step> = Readonly<{ scale: number; steps: readonly T[] }>

export const rungsOf = <T extends Span>(
  spans: readonly T[],
  scales: readonly number[],
  placeOf: (span: T) => number,
): Rung<T>[] =>
  scales.map(scale => ({
    scale,
    steps: spans.filter(span => placeOf(span) > scale / 2 && placeOf(span) <= scale),
  }))

export type Quantity = Readonly<{
  what: string
  kind: Reading['kind']
  unit: string
  allowance: number
  of: (span: Span) => number
}>

export const COMMITS: Quantity = {
  what: 'commits',
  kind: 'count',
  unit: 'commits',
  allowance: 0,
  of: span => span.commits,
}
export const COMMIT_BYTES: Quantity = {
  what: 'commit bytes',
  kind: 'clocked',
  unit: 'bytes',
  allowance: BYTE_ALLOWANCE,
  of: span => span.commitBytes,
}
export const READS: Quantity = {
  what: 'reads',
  kind: 'clocked',
  unit: 'reads',
  allowance: READ_ALLOWANCE,
  of: span => span.reads,
}
export const OWN_BYTES: Quantity = {
  what: 'commit bytes beyond the request',
  kind: 'clocked',
  unit: 'bytes',
  allowance: BYTE_ALLOWANCE,
  of: span => span.commitBytes - span.requestBytes,
}
export const WALL: Quantity = {
  what: 'wall time',
  kind: 'time',
  unit: 'ms',
  allowance: 0,
  of: span => span.wallMs ?? Number.NaN,
}
export const GATEWAY: Quantity = {
  what: 'time of the scripted gateway',
  kind: 'time',
  unit: 'ms',
  allowance: 0,
  of: span => span.gatewayMs ?? Number.NaN,
}
export const OWN_TIME: Quantity = {
  what: 'wall time beyond the scripted gateway',
  kind: 'time',
  unit: 'ms',
  allowance: 0,
  of: span => (span.wallMs ?? Number.NaN) - (span.gatewayMs ?? Number.NaN),
}
export const SYNCS: Quantity = {
  what: 'syncs',
  kind: 'clocked',
  unit: 'syncs',
  allowance: 0,
  of: span => span.syncs ?? Number.NaN,
}
export const QUANTITIES = [COMMITS, COMMIT_BYTES, OWN_BYTES, READS] as const
const GATED = [COMMITS, OWN_BYTES, READS] as const

export const READ_BUDGET = 350
export const VIEWED_BUDGET = 10
const VIEWED = ['identity.standing', 'session.work-version']
const RECOGNITION = ['identity.login-by-proof', 'identity.governance']
const LEDGER_SWEEP = ['tool.due.read', 'tool.ledger.read']

const readsBy = (span: Span, handlers: readonly string[]): number =>
  Object.entries(span.byHandler ?? {}).reduce(
    (sum, [name, reads]) =>
      handlers.some(handler => name.endsWith(`/${handler}`)) ? sum + reads : sum,
    0,
  )

const viewedReads = (span: Span): number => readsBy(span, VIEWED)

const readsBeyond = (
  what: string,
  handlers: readonly string[],
  allowance: number = READ_ALLOWANCE,
): Quantity => ({
  what: `reads beyond ${what}`,
  kind: 'clocked',
  unit: 'reads',
  allowance,
  of: span => span.reads - readsBy(span, handlers),
})

export const OWN_READS = readsBeyond('the recognition of the requests', RECOGNITION)
export const UNSWEPT_READS = readsBeyond(
  'the sweep of the tool ledger',
  LEDGER_SWEEP,
  RESTART_READ_ALLOWANCE,
)

export const clocked = (quantity: Quantity): Quantity => ({
  ...quantity,
  kind: 'clocked',
  allowance: READ_ALLOWANCE,
})

const valueOf = <T extends Span>(rung: Rung<T>, of: (span: T) => number): number =>
  rung.steps.length === 0 ? Number.NaN : median(rung.steps.map(of))

const points = <T extends Span>(rungs: readonly Rung<T>[], of: (span: T) => number) =>
  rungs.map(rung => ({ scale: rung.scale, value: valueOf(rung, of) }))

const shown = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(3)

function detailOf<T extends Span>(
  verdict: ScaleVerdict,
  rungs: readonly Rung<T>[],
  of: (span: T) => number,
): string {
  if (verdict.state === 'blocked') return verdict.reason
  const values = rungs.map(rung => shown(valueOf(rung, of))).join(', ')
  const ratios = verdict.ratios.map(ratio => ratio.toFixed(4)).join(', ')
  return `values ${values}; ratios ${ratios}; allowance ${String(verdict.allowance)}; ${verdict.perDoubling.toFixed(1)} more for each doubling`
}

export type Axis<T extends Span = Step> = Readonly<{
  name: string
  from: string
  scales: readonly number[]
  placeOf: (span: T) => number
  known: Readonly<Record<string, Acceptance>>
  span?: string
  gated?: readonly Quantity[]
  read?: readonly Quantity[]
  mustFail?: Readonly<{ what: string; of: (span: T) => number }>
  budget?: Budget
  unit?: UnitBudget
  byTheClock?: boolean
}>

export type Budget = Readonly<{ reads?: number; viewed: number; from: string }>
export type UnitBudget = Readonly<{ commits: number; reads: number; from: string }>

const spanOf = (axis: Readonly<{ span?: string }>): string => axis.span ?? 'a step'

export const nameOf = (quantity: Quantity, axis: Readonly<{ span?: string }>): string =>
  `${quantity.what} of ${spanOf(axis)}`

const GROWING = {
  what: 'the bytes of the request, which grow with the history',
  of: (span: Span) => span.requestBytes,
}

export function gatesOf<T extends Span>(
  spans: readonly T[],
  axis: Axis<T>,
): Pick<Measured, 'gates' | 'controls'> {
  const rungs = rungsOf(spans, axis.scales, axis.placeOf)
  const failing = axis.mustFail ?? GROWING
  const gates: Gate[] = []
  const controls: Control[] = []
  for (const quantity of axis.gated ?? GATED) {
    const name = nameOf(quantity, axis)
    const verdict = judgeScale(points(rungs, quantity.of), quantity.allowance)
    const known = axis.known[name]
    gates.push({
      name,
      from: axis.from,
      state: verdict.state,
      detail: detailOf(verdict, rungs, quantity.of),
      ...(known === undefined ? {} : { known }),
    })
    const grows = judgeScale(points(rungs, failing.of), quantity.allowance)
    const still = judgeScale(
      points(rungs, () => 1),
      quantity.allowance,
    )
    controls.push(
      {
        gate: name,
        expected: 'fail',
        state: grows.state,
        detail: `${failing.what}: ${detailOf(grows, rungs, failing.of)}`,
      },
      {
        gate: name,
        expected: 'pass',
        state: still.state,
        detail: 'a count that is one at any scale',
      },
    )
  }
  const bounded = budgetGatesOf(rungs.at(-1), axis)
  return { gates: [...gates, ...bounded.gates], controls: [...controls, ...bounded.controls] }
}

const budgetDetail = (verdict: BudgetVerdict): string =>
  verdict.state === 'pass'
    ? `measured ${shown(verdict.measured)}, budget ${String(verdict.budget)}`
    : verdict.reason

type Sample = Readonly<{ detail: string; of: (span: Span) => number }>

type Bound = Readonly<{
  name: string
  from: string
  budget: number
  of: (span: Span) => number
  over: Sample
  under: Sample
}>

const SAME_BYTES: Sample = {
  detail: 'the bytes the same step commits, far above the budget',
  of: COMMIT_BYTES.of,
}
const ONE_REQUEST: Sample = { detail: 'the one model request of the same step', of: () => 1 }

function boundsOf(axis: Pick<Axis, 'span' | 'budget' | 'unit'>): Bound[] {
  const { budget, unit } = axis
  const design: Bound[] =
    budget === undefined
      ? []
      : [
          ...(budget.reads === undefined
            ? []
            : [
                {
                  name: `${nameOf(READS, axis)} within the design budget`,
                  from: budget.from,
                  budget: budget.reads,
                  of: READS.of,
                  over: SAME_BYTES,
                  under: {
                    detail: 'the commits of the same step, under the budget',
                    of: COMMITS.of,
                  },
                },
              ]),
          {
            name: `${nameOf(READS, axis)} that a view of the writer answers`,
            from: budget.from,
            budget: budget.viewed,
            of: viewedReads,
            over: { detail: 'every read of the same step, far above the budget', of: READS.of },
            under: { detail: 'a count that is zero', of: () => 0 },
          },
        ]
  const united: Bound[] =
    unit === undefined
      ? []
      : [
          { quantity: COMMITS, budget: unit.commits },
          { quantity: READS, budget: unit.reads },
        ].map(each => ({
          name: `${nameOf(each.quantity, axis)} within the budget of a unit of work`,
          from: unit.from,
          budget: each.budget,
          of: each.quantity.of,
          over: SAME_BYTES,
          under: ONE_REQUEST,
        }))
  return [...design, ...united]
}

function budgetGatesOf<T extends Span>(
  top: Rung<T> | undefined,
  axis: Axis<T>,
): Pick<Measured, 'gates' | 'controls'> {
  if (top === undefined) return { gates: [], controls: [] }
  const stateOf = (of: (span: Span) => number, budget: number): BudgetVerdict =>
    judgeBudget(valueOf(top, of), budget)
  const gates: Gate[] = []
  const controls: Control[] = []
  for (const bound of boundsOf(axis)) {
    const verdict = stateOf(bound.of, bound.budget)
    const known = axis.known[bound.name]
    gates.push({
      name: bound.name,
      from: bound.from,
      state: verdict.state,
      detail: budgetDetail(verdict),
      ...(known === undefined ? {} : { known }),
    })
    controls.push(
      {
        gate: bound.name,
        expected: 'fail',
        state: stateOf(bound.over.of, bound.budget).state,
        detail: bound.over.detail,
      },
      {
        gate: bound.name,
        expected: 'pass',
        state: stateOf(bound.under.of, bound.budget).state,
        detail: bound.under.detail,
      },
    )
  }
  return { gates, controls }
}

const REQUEST_BYTES: Quantity = {
  what: 'request bytes',
  kind: 'count',
  unit: 'bytes',
  allowance: 0,
  of: span => span.requestBytes - span.homeBytes,
}

export function readingsOf<T extends Span>(spans: readonly T[], axis: Axis<T>): Reading[] {
  const rungs = rungsOf(spans, axis.scales, axis.placeOf)
  const at = (rung: Rung<T>): string => `at ${axis.name} ${String(rung.scale)}`
  const readings: Reading[] = []
  const counted = axis.byTheClock === true ? 'clocked' : 'count'
  for (const quantity of axis.read ?? QUANTITIES)
    for (const rung of rungs)
      readings.push({
        name: `${nameOf(quantity, axis)} ${at(rung)}`,
        kind: quantity.kind,
        unit: quantity.unit,
        value: valueOf(rung, quantity.of),
      })
  for (const rung of rungs)
    readings.push({
      name: `request bytes after ${spanOf(axis)} ${at(rung)}`,
      kind: counted,
      unit: 'bytes',
      value: valueOf(rung, REQUEST_BYTES.of),
    })
  const top = rungs.at(-1)
  if (top === undefined) return readings
  const shares = (pick: (span: T) => Readonly<Record<string, number>> | undefined) =>
    [...new Set(top.steps.flatMap(span => Object.keys(pick(span) ?? {})))]
      .sort()
      .map(name => ({ name, value: valueOf(top, span => pick(span)?.[name] ?? 0) }))
      .filter(share => share.value > 0)
  for (const share of shares(span => span.byParticipant))
    readings.push({
      name: `commits of ${spanOf(axis)} by ${share.name} ${at(top)}`,
      kind: counted,
      unit: 'commits',
      value: share.value,
    })
  for (const share of shares(span => span.byHandler))
    readings.push({
      name: `reads of ${spanOf(axis)} by ${share.name} ${at(top)}`,
      kind: 'clocked',
      unit: 'reads',
      value: share.value,
    })
  return readings
}

export function floorOf(steps: readonly Step[]): Reading[] {
  const first = steps[0]
  if (first === undefined) return []
  return QUANTITIES.map(quantity => ({
    name: `${quantity.what} of a step on an empty session`,
    kind: quantity.kind,
    unit: quantity.unit,
    value: quantity.of(first),
  }))
}

export const timesOf = (
  trajectory: Pick<Trajectory, 'wallMs' | 'processorMs'> &
    Readonly<{ startupMs?: readonly number[] }>,
): Reading[] => [
  {
    name: 'wall time of the trajectory',
    kind: 'time',
    unit: 'ms',
    value: Math.round(trajectory.wallMs),
  },
  ...(trajectory.processorMs === null
    ? []
    : [
        {
          name: 'processor time of the server',
          kind: 'time' as const,
          unit: 'ms',
          value: trajectory.processorMs,
        },
      ]),
  ...(trajectory.startupMs === undefined || trajectory.startupMs.length === 0
    ? []
    : [
        {
          name: 'wall ms of starting the server',
          kind: 'time' as const,
          unit: 'ms',
          value: median(trajectory.startupMs),
        },
      ]),
]

export const sampleOf = (trajectory: Trajectory) => {
  const cold = trajectory.openings.flatMap(opening =>
    opening.cold && opening.wallMs !== undefined ? [opening.wallMs] : [],
  )
  const watched = trajectory.watchings.flatMap(watching =>
    watching.wallMs === undefined ? [] : [watching.wallMs],
  )
  return {
    digests: trajectory.digests,
    measures: {
      'wall ms': trajectory.wallMs,
      ...(trajectory.processorMs === null ? {} : { 'server processor ms': trajectory.processorMs }),
      'wall ms of a step': median(trajectory.steps.map(step => step.wallMs)),
      ...(trajectory.startupMs === undefined || trajectory.startupMs.length === 0
        ? {}
        : { 'wall ms of starting the server': median(trajectory.startupMs) }),
      ...(cold.length === 0
        ? {}
        : { 'wall ms of taking the first input after a restart': median(cold) }),
      ...(watched.length === 0 ? {} : { 'wall ms of opening an observation': median(watched) }),
      'reads of a step': median(trajectory.steps.map(step => step.reads)),
      'commit bytes of a step': median(trajectory.steps.map(step => step.commitBytes)),
    },
  }
}

export const CHANGES: Readonly<Record<string, number>> = {
  'reads of a step': READ_ALLOWANCE,
  'commit bytes of a step': BYTE_ALLOWANCE,
}
