import type { GuardCommand } from './ports.ts'
import { invalid, rejected } from './decision-support.ts'
import {
  INTAKE_BUDGET_REQUIRED,
  INTAKE_GUARD_OWNER,
  intakeTermsOf,
  type AdmittedSource,
  type BudgetTerms,
  type IntakeAccessVerdict,
  type SourceTerms,
} from './input-sources.ts'
import {
  judgeRiding,
  judgeSessionIntake,
  pendingIntakeCount,
  type SessionIntakeLimits,
} from './intake.ts'
import type { DecideReads, Decision } from './judgments.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

type JudgedTerms = Exclude<SourceTerms, { kind: 'unavailable' }>

export function sourceTermsOf(
  reads: DecideReads,
): JudgedTerms | Extract<Decision, { kind: 'rejected' }> {
  const terms = reads.intake?.source
  if (terms !== undefined && terms.kind !== 'unavailable') return terms
  const diagnostic = `the terms of this input are not available: ${terms?.reason ?? 'none prepared'}`
  return {
    kind: 'rejected',
    failure: { kind: 'unavailable', owner: INTAKE_GUARD_OWNER, diagnostic },
  }
}

// The values of an input come from the terms Session prepared, never from the request (SE-28).
function admittedSourceOf(
  input: Ordinary,
  reads: DecideReads,
  field: string,
): AdmittedSource | Decision {
  const terms = sourceTermsOf(reads)
  if (terms.kind === 'rejected') return terms
  if (terms.kind === 'refused') return invalid(`${field}.source`, terms.reason)
  const { source } = terms
  if (source.name !== input.source)
    return invalid(`${field}.source`, 'the intake terms are of another source')
  if (source.role !== input.message.role)
    return invalid(`${field}.message.role`, `this source authors ${source.role} messages only`)
  return source
}

/** The most bytes of JSON what a producer said of an input may take. */
export const MAX_INPUT_SAID_BYTES = 1_048_576

const isData = (value: unknown): boolean =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (Array.isArray(value)
    ? value.every(isData)
    : typeof value === 'object' &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.values(value).every(isData))

function saidRefusal(said: unknown): string | null {
  if (said === undefined) return null
  if (!isData(said)) return 'not JSON data'
  return Buffer.byteLength(JSON.stringify(said)) > MAX_INPUT_SAID_BYTES
    ? `more than ${MAX_INPUT_SAID_BYTES} bytes of JSON`
    : null
}

type Admitted = Readonly<{ source: AdmittedSource }>
type Intake = Readonly<{ reads: DecideReads; limits: SessionIntakeLimits }>

export function admitInput(
  input: Ordinary,
  previous: Pick<WorkSnapshot, 'pending' | 'handed' | 'uncountedInputs' | 'ridingInputs'> | null,
  intake: Intake,
  field: string,
): Admitted | Decision {
  const source = admittedSourceOf(input, intake.reads, field)
  if ('kind' in source) return source
  const said = saidRefusal(input.said)
  if (said !== null) return invalid(`${field}.said`, said)
  if (input.frame !== undefined && source.entry !== 'trusted')
    return invalid(`${field}.frame`, 'a frame of a call comes from a part of the system')
  const crowded = source.rides === true && previous !== null ? judgeRiding(previous) : null
  if (crowded !== null) return rejected(crowded)
  const heard = saidRefusal(input.othersChanged)
  if (heard !== null) return invalid(`${field}.othersChanged`, heard)
  if (!source.countsTowardCapacity) return { source }
  const pending = previous === null ? 0 : pendingIntakeCount(previous)
  const limits = budgetLimits(intake.reads.intake?.budget, pending, intake.limits)
  if (typeof limits === 'string')
    return rejected({ kind: 'unavailable', owner: INTAKE_GUARD_OWNER, diagnostic: limits })
  const limited = judgeSessionIntake(pending, input, limits)
  return limited === null ? { source } : rejected(limited)
}

const BUDGET_UNAVAILABLE = 'the intake budget of this tenant is not available'

// While no input waits, every limit a tenant can set (at least one) admits the next one, so the
// answer does not depend on the budget: only the size is judged, on the limit of the writer.
function budgetLimits(
  budget: BudgetTerms | undefined,
  pending: number,
  own: SessionIntakeLimits,
): SessionIntakeLimits | string {
  if (budget === undefined) return own
  if (budget.kind === 'given') return budget.limits
  if (pending === 0) return { maxInputBytes: own.maxInputBytes, maxPendingInputs: 1 }
  return budget.kind === 'deferred' ? INTAKE_BUDGET_REQUIRED : BUDGET_UNAVAILABLE
}

export const INTAKE_ACCESS_VERDICT_ABSENT = 'the access verdict of this intake was not prepared'

// An intake or a create commits with the verdict that let it through, or not at all (SE-58).
export function intakeAccessVerdictOf(reads: DecideReads): IntakeAccessVerdict | Decision {
  return (
    reads.intake?.verdict ??
    rejected({
      kind: 'unavailable',
      owner: INTAKE_GUARD_OWNER,
      diagnostic: INTAKE_ACCESS_VERDICT_ABSENT,
    })
  )
}

// The writer's terms ride with the guards of the commit; every decider reads them as `reads.intake`.
export function readsWithTerms(reads: DecideReads, guards: readonly GuardCommand[]): DecideReads {
  const terms = intakeTermsOf(guards)
  return terms === null ? reads : { ...reads, intake: terms }
}
