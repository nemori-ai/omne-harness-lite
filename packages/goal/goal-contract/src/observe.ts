import {
  awaitedReading,
  cancelled,
  handed,
  pendingOf,
  received,
  stillTells,
  type Batch,
  type BatchKey,
  type Examination,
  type Handed,
} from './awaited.ts'
import type { CriterionId, GoalBody } from './body.ts'
import { gapTable, renderGap, type Reading, type Readings } from './gap.ts'
import { goingOnAgain, type Interrupted } from './going-on.ts'
import type { GoalLimits } from './limits.ts'
import type { Packed } from './judge/pack.ts'
import type { GoalRecord, Observed, Wake } from './record.ts'
import { arrive, transition, type Transition } from './transition.ts'
import { awaited, verificationOf } from './verification.ts'
import { rule, type CriterionReading, type Findings } from './verdict.ts'

/** The goal, revision and round an observation began on, and where the last write of a file stood then. */
export type ObservedAt = Readonly<{
  generation: number
  revision: number
  rounds: number
  written: string
}>

const read = <V>(value: V, source: Reading<V>['source']): Reading<V> => ({
  value,
  source,
  ref: null,
})

/** The readings of one section with what was found written over them; an entry nothing was found of stays as it was. */
function readOver<K extends string, V>(
  before: Partial<Record<K, Reading<V>>>,
  found: Partial<Record<K, V>>,
  sourceOf: (id: K) => Reading<V>['source'],
): Partial<Record<K, Reading<V>>> {
  const fresh = (Object.entries(found) as [K, V | undefined][])
    .filter((entry): entry is [K, V] => entry[1] !== undefined)
    .map(([id, value]) => [id, read(value, sourceOf(id))] as const)
  return { ...before, ...Object.fromEntries(fresh) }
}

/** The readings after an observation: what the system settled is the system's, what was asked is the judge's, the rest stays. */
export function observedReadings(
  before: Readings,
  decided: Packed['decided'],
  findings: Findings,
): Readings {
  return {
    criteria: readOver(before.criteria, findings.criteria, id =>
      id in decided ? 'system' : 'judge',
    ),
    metrics: readOver(before.metrics, findings.metrics, () => 'system'),
    rules: readOver(before.rules, findings.rules, () => 'judge'),
  }
}

const waitingOf = (body: GoalBody): readonly GoalBody['criteria'][number][] =>
  body.criteria.filter(criterion => awaited(verificationOf(criterion)))

export function withAwaited(
  body: GoalBody,
  examination: Examination,
  written: string,
  findings: Findings,
): Findings {
  const waits = waitingOf(body)
  if (waits.length === 0) return findings
  const read = waits.map(
    entry => [entry.id, awaitedReading(entry.id, examination, written)] as const,
  )
  return {
    ...findings,
    criteria: { ...findings.criteria, ...Object.fromEntries(read) },
    pending: pendingOf(examination, written),
  }
}

const TAKEN_BY = { rerun: 'system', person: 'person' } as const
const takerOf = (kind: string): Reading<CriterionReading>['source'] =>
  TAKEN_BY[kind as keyof typeof TAKEN_BY] ?? 'examiner'

function awaitedOver(
  body: GoalBody,
  readings: Readings,
  examination: Examination,
  written: string,
): Readings {
  const over = waitingOf(body).map(entry => {
    const kept = examination.read[entry.id] ?? examination.attested[entry.id]
    const value: CriterionReading = awaitedReading(entry.id, examination, written)
    const mine = kept !== undefined && stillTells(kept.key, written)
    const source = takerOf(entry.evidence.kind)
    const reading = { value, source, ref: null, note: mine ? kept.note : null } as const
    return [entry.id, reading] as const
  })
  return { ...readings, criteria: { ...readings.criteria, ...Object.fromEntries(over) } }
}

export function keptFindings(readings: Readings): Findings {
  const values = <V>(section: Readonly<Record<string, Reading<V> | undefined>>) =>
    Object.fromEntries(Object.entries(section).map(([id, entry]) => [id, entry?.value]))
  return {
    judge: 'answered',
    criteria: values(readings.criteria),
    metrics: values(readings.metrics),
    rules: values(readings.rules),
    exits: [],
    unattainable: false,
  } as Findings
}

type Batches = Readonly<{ handed: Batch | null; cancelled: Batch | null }>
export type ObservationStep =
  | Readonly<{ kind: 'next'; record: GoalRecord; answer: Observed['answer'] } & Batches>
  | Readonly<{ kind: 'pass' }>
  | Readonly<{ kind: 'reobserve' }>

const ANSWERS = [
  ['continue', 'continue'],
  ['tell-person', 'tell'],
  ['pass', 'pass'],
] as const

function answerOf(step: Extract<Transition, { kind: 'changed' }>): Observed['answer'] {
  const found = ANSWERS.find(([effect]) => step.effects.includes(effect))
  if (found === undefined) throw new Error('an observation that changed the goal has no answer')
  return found[1]
}

/** The identity of the reminder a round owes: the goal, the revision and the round it sends the agent on to. */
export function continueRequest(at: Omit<ObservedAt, 'written'>): string {
  return `continue/${String(at.generation)}/${String(at.revision)}/${String(at.rounds)}`
}

type Moved = Readonly<{ examination: Examination } & Batches>

function moved(
  examination: Examination,
  now: BatchKey,
  hand: readonly CriterionId[],
  settled: boolean,
): Moved {
  if (settled) {
    const back = cancelled(examination)
    return { examination: back.examination, handed: null, cancelled: back.cancelled }
  }
  if (hand.length === 0) return { examination, handed: null, cancelled: null }
  const out = handed(examination, now, hand)
  return { examination: out.examination, handed: out.examination.batch, cancelled: out.replaced }
}

const continuing = (state: GoalRecord['state']): Wake => ({
  kind: 'continue',
  request: continueRequest(state),
})

/** What one observation comes to: the verdict table over the findings, then the transition on the round it began on. `written`: where the last write stands now. */
export function observe(
  record: GoalRecord,
  input: Readonly<{
    call: string
    at: ObservedAt
    written: string
    decided: Packed['decided']
    findings: Findings
    sight?: string
    kept?: boolean
  }> &
    Interrupted,
): ObservationStep {
  const { state, body } = record
  if (state.status !== 'active') return { kind: 'pass' }
  const now: BatchKey = { revision: state.revision, written: input.written }
  const findings = withAwaited(body, record.examination, input.written, input.findings)
  const progress = { ...state, examinations: record.examination.used }
  const verdict = rule(body, progress, findings, input.limits, input.sight)
  const event = { kind: 'observe', at: input.at, written: input.written, verdict } as const
  const step = transition(state, event)
  if (step.kind !== 'changed') return { kind: 'reobserve' }
  const answer = answerOf(step)
  const hand = verdict.row === 2 ? verdict.hand : []
  const batches = moved(record.examination, now, hand, step.next.status === 'settled')
  const again = step.effects.includes('again') ? goingOnAgain(record, 'judge-silent', input) : null
  const read =
    input.kept === true
      ? record.readings
      : observedReadings(record.readings, input.decided, findings)
  return {
    kind: 'next',
    answer,
    handed: batches.handed,
    cancelled: batches.cancelled,
    record: {
      ...record,
      version: record.version + 1,
      state: step.next,
      readings: awaitedOver(body, read, batches.examination, input.written),
      examination: { ...batches.examination, arrived: false },
      wake: answer === 'continue' ? continuing(step.next) : again,
      observed: { call: input.call, answer },
    },
  }
}

export type EvidenceStep =
  | Readonly<{ kind: 'dropped' }>
  | Readonly<{ kind: 'next'; record: GoalRecord; told: 'continue' | 'tell' | null }>

const TOLD = [
  ['continue', 'continue'],
  ['tell-person', 'tell'],
] as const

export type Ruled = Readonly<{ record: GoalRecord; told: 'continue' | 'tell' | null }>
type Live = Extract<GoalRecord['state'], { status: 'active' | 'paused' }>

export function ruledOn(
  record: GoalRecord,
  state: Live,
  examination: Examination,
  how: Readonly<{ written: string; current: boolean; running: boolean; limits: GoalLimits }>,
): Ruled {
  const { body } = record
  const now: BatchKey = { revision: state.revision, written: how.written }
  const findings = withAwaited(body, examination, how.written, keptFindings(record.readings))
  const verdict = rule(body, { ...state, examinations: examination.used }, findings, how.limits)
  const { current, running } = how
  const step = arrive(state, { kind: 'evidence', current, running, verdict })
  const next = step.kind === 'changed' ? step.next : state
  const told = TOLD.find(([effect]) => step.effects.includes(effect))?.[1] ?? null
  const hand = step.effects.includes('hand') && verdict.row === 2 ? verdict.hand : []
  const batches = moved(examination, now, hand, false)
  const arrived = current && running && state.status === 'active'
  return {
    told,
    record: {
      ...record,
      version: record.version + 1,
      state: next,
      readings: awaitedOver(body, record.readings, batches.examination, how.written),
      examination: { ...batches.examination, arrived },
      wake: told === 'continue' ? continuing(next) : next.status === 'active' ? record.wake : null,
    },
  }
}

export function evidence(
  record: GoalRecord,
  input: Readonly<{
    key: BatchKey
    written: string
    running: boolean
    answers: Readonly<Partial<Record<CriterionId, Handed>>> | null
    digest?: string
    unread?: readonly CriterionId[]
    untold?: string
    limits: GoalLimits
  }>,
): EvidenceStep {
  const { state } = record
  const got = received(record.examination, input.key, input.answers, input)
  if (!got.taken || state.status === 'settled') return { kind: 'dropped' }
  const { written, running, digest, limits } = input
  const current = stillTells(input.key, written)
  const taken = current ? got.examination : { ...record.examination, batch: null }
  const submitted = digest === undefined ? taken.submitted : { key: input.key, digest }
  const how = { written, current, running, limits }
  return { kind: 'next', ...ruledOn(record, state, { ...taken, submitted }, how) }
}

/** The verdict owed for readings that arrived while a round was going, given once no round is going. Null: nothing is owed now. */
export function settleArrived(
  record: GoalRecord,
  seen: Readonly<{ written: string; running: boolean; limits: GoalLimits }>,
): Ruled | null {
  const { state, examination } = record
  if (!examination.arrived || state.status !== 'active' || seen.running) return null
  return ruledOn(record, state, examination, { ...seen, current: true })
}

export function openGap(body: GoalBody, readings: Readings, rounds: number): string {
  return renderGap(gapTable(body, readings, rounds).filter(row => row.open))
}

function criteriaClause(rows: ReturnType<typeof gapTable>): string {
  const criteria = rows.filter(row => row.id.startsWith('A'))
  const held = criteria.filter(row => !row.open).map(row => row.id)
  const suffix = held.length === 0 ? '' : ` (${held.join(', ')} — keep holding)`
  return `criteria ${String(held.length)}/${String(criteria.length)} holding${suffix}`
}

function metricsClause(rows: ReturnType<typeof gapTable>): string | null {
  const metrics = rows.filter(row => row.id.startsWith('M'))
  if (metrics.length === 0) return null
  const held = metrics.filter(row => !row.open).length
  return `metrics ${String(held)}/${String(metrics.length)} at target`
}

function openClause(rows: ReturnType<typeof gapTable>, state: GoalRecord['state']): string {
  const openNow = rows.filter(row => row.open).length
  const best = 'gap' in state && state.gap !== null ? state.gap.open : null
  const suffix = best === null ? '' : ` (best so far: ${String(best)})`
  return `open now ${String(openNow)}${suffix}`
}

function roundClause(body: GoalBody, rounds: number): string {
  const limit = body.exits
    .find(exit => exit.kind === 'budget')
    ?.limits.find(entry => entry.unit === 'rounds')?.amount
  return limit === undefined
    ? `round ${String(rounds)}`
    : `round ${String(rounds)}/${String(limit)}`
}

function needsStandaloneCommand(body: GoalBody, readings: Readings): boolean {
  const missingCmd = body.criteria.some(
    entry =>
      entry.evidence.kind === 'command' &&
      (readings.criteria[entry.id] === undefined ||
        readings.criteria[entry.id]?.value === 'no-evidence'),
  )
  const missingMetric = body.metrics.some(entry => readings.metrics[entry.id] === undefined)
  return missingCmd || missingMetric
}

export function progressSummary(
  body: GoalBody,
  readings: Readings,
  state: GoalRecord['state'],
): string {
  const rows = gapTable(body, readings, state.rounds)
  const clauses = [
    criteriaClause(rows),
    metricsClause(rows),
    openClause(rows, state),
    roundClause(body, state.rounds),
  ].filter((part): part is string => part !== null)
  const head = `Progress: ${clauses.join('; ')}.`
  return needsStandaloneCommand(body, readings)
    ? `${head} Run each declared command or metric command standalone (not chained with && or ;) so its output and exit code are recorded.`
    : head
}
