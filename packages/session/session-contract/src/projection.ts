import { tenantEquals } from '@omne-harness/legal-identity'
import type { SessionCallRegistration, SessionCallWait } from './call-values.ts'
import { unansweredCalls } from './call-settlement.ts'
import type { SessionAttemptRecord, SessionHistoryReads } from './history-values.ts'
import { decideControlConsequences, type SessionControlEvidence } from './control-normalization.ts'
import type {
  DurableEvidence,
  RunId,
  SessionAccess,
  ConsumptionId,
  SessionOperationId,
} from './identity.ts'
import type {
  CallBinding,
  ControlProgress,
  InputBatch,
  RunCallRecord,
  RunEnd,
  RunTerminal,
  Waiting,
  WorkSnapshot,
  ProducedResult,
} from './values.ts'
import type { Decision, EncodedEntry } from './judgments.ts'
import type { HistoryEntry } from './faces.ts'
import { validateReplayedConsequences } from './replay-validation.ts'
import { validateObservation } from './observation-validation.ts'
import { applyExtended } from './reduce-extended.ts'
import {
  CallConflict,
  associated,
  legacyRegistration,
  validateBinding,
  validateRegistration,
  validateResult,
} from './call-state.ts'
import { validateControlProgress } from './control-state.ts'
import {
  callRecordFields,
  equalValue,
  evidenceFields,
  inconsistent,
  invalidAt,
  missingAt,
  nonempty,
  SessionValidationFailure,
  unavailableAt,
} from './session-validation.ts'
import { releasedControls } from './control-release.ts'
import { encodeEntry, type SessionEntry } from './entries.ts'
import { endRun, entries, invalid, originOf, rejected, withChangeover } from './decision-support.ts'
import { NO_CHANGEOVER, NO_SOURCE, type Changeover } from './changeover.ts'
import type { IntakeTerms } from './input-sources.ts'

export type SessionLogConsequence =
  | Readonly<{
      kind: 'call-registration'
      consumption: ConsumptionId
      registration: SessionCallRegistration
    }>
  | Readonly<{
      kind: 'call-association'
      consumption: ConsumptionId
      binding: CallBinding
      source: DurableEvidence
    }>
  | Readonly<{
      kind: 'registered-waiting'
      calls: readonly SessionCallWait[]
      other: readonly Exclude<Waiting, { kind: 'producer' }>[]
    }>
  | Readonly<{ kind: 'input-taken'; batch: InputBatch }>
  | Readonly<{ kind: 'call'; consumption: ConsumptionId; binding: CallBinding }>
  | Readonly<{ kind: 'call-voided'; consumption: ConsumptionId; basis: DurableEvidence }>
  | Readonly<{ kind: 'call-unassociated'; consumption: ConsumptionId; basis: DurableEvidence }>
  | Readonly<{
      kind: 'producer'
      consumption: ConsumptionId
      binding: CallBinding
      result: ProducedResult | null
    }>
  | Readonly<{ kind: 'waiting'; waiting: readonly Waiting[] }>
  | Readonly<{ kind: 'control'; progress: ControlProgress }>
  | Readonly<{
      kind: 'ended'
      outcome: RunTerminal['outcome']
      cause: DurableEvidence | null
      disposition: DurableEvidence
      end: RunEnd | null
    }>
  | Readonly<{ kind: 'call-recorded'; record: RunCallRecord }>
  | Readonly<{ kind: 'observed' }>
export type SessionLogObservation = Omit<SessionAccess<never>, 'principal'> &
  Readonly<{
    run: RunId
    execution: string
    sequence: string | null
    revision: string
    executionEvidence?: DurableEvidence
    operation?: SessionOperationId
    source: DurableEvidence
    consequences: readonly SessionLogConsequence[]
    control?: SessionControlEvidence
  }>

// The two answers that a callee never took a call: it is no longer out, or it is out again unbound.
const CALL_ENDS = {
  'call-voided': ['call.voided', 'voided.basis'],
  'call-unassociated': ['call.unassociated', 'unassociated.basis'],
} as const

export function projectSessionLog(
  snapshot: WorkSnapshot,
  observation: SessionLogObservation,
  reads?: SessionHistoryReads,
  terms?: IntakeTerms['derived'],
): Decision {
  if (
    !tenantEquals(snapshot.tenant, observation.tenant) ||
    snapshot.session !== observation.session
  )
    return rejected({ kind: 'denied', action: 'projectSessionLog' })
  try {
    if ('operation' in observation) nonempty(observation.operation, 'operation')
    return projectObservation(snapshot, observation, reads, terms)
  } catch (error) {
    if (error instanceof SessionValidationFailure) return rejected(error.failure)
    if (error instanceof CallConflict)
      return observation.operation === undefined
        ? rejected({
            kind: 'unavailable',
            owner: '@omne-harness/session-contract',
            diagnostic: 'missing current interpretation operation',
          })
        : rejected({ kind: 'conflict', operation: observation.operation })
    if (error instanceof TypeError || error instanceof RangeError)
      return invalid('observation', error.message)
    throw error
  }
}

function projectObservation(
  snapshot: WorkSnapshot,
  observation: SessionLogObservation,
  reads?: SessionHistoryReads,
  terms?: IntakeTerms['derived'],
): Decision {
  const checked = validateObservation(snapshot, observation, reads)
  if (
    observation.consequences.some(
      consequence => consequence.kind === 'ended' && consequence.outcome === 'cancelled',
    )
  )
    requireSessionCancellation(snapshot, observation)
  if (checked.repeated) {
    validateReplayedConsequences(snapshot, observation)
    return entries([])
  }
  const consequences = checked.deferred
    ? deferredConsequences(snapshot, observation, checked.context.index.attempts, reads)
    : observation.consequences
  const draft = { ...snapshot }
  const out: EncodedEntry[] = []
  const origin = { ...originOf(observation.source), owner: 'agent', via: 'same-log' }
  let next: Changeover | typeof NO_SOURCE = NO_CHANGEOVER
  const append = (entry: SessionEntry) => {
    const diagnostic = applyExtended(draft, entry, observation.source)
    if (diagnostic !== null) invalidAt(entry.kind, diagnostic)
    out.push(encodeEntry(entry, origin))
  }
  for (const consequence of consequences) {
    switch (consequence.kind) {
      case 'observed':
        break
      case 'input-taken':
        append({ kind: 'run.batch-taken', run: observation.run, batch: consequence.batch })
        break
      case 'call-registration':
        validateRegistration(draft, consequence.registration, observation.run)
        append({
          kind: 'call.bound',
          consumption: consequence.consumption,
          registration: consequence.registration,
          association: null,
        })
        break
      case 'call-association': {
        validateBinding(draft, consequence.binding, observation.run)
        evidenceFields(consequence.source, 'association.source')
        const original = draft.callRegistrations?.find(
          item => item.consumption === consequence.consumption,
        )
        if (original === undefined) missingAt('association.registration')
        append({
          kind: 'call.bound',
          consumption: consequence.consumption,
          registration: associated(consequence.binding, 'action'),
          association: consequence.source,
        })
        break
      }
      case 'call':
        validateBinding(draft, consequence.binding, observation.run)
        append({
          kind: 'call.bound',
          consumption: consequence.consumption,
          registration: legacyRegistration(draft, consequence.consumption, consequence.binding),
          association: null,
        })
        break
      case 'call-voided':
      case 'call-unassociated': {
        const [kind, field] = CALL_ENDS[consequence.kind]
        evidenceFields(consequence.basis, field)
        append({ kind, consumption: consequence.consumption, basis: consequence.basis })
        break
      }
      case 'producer': {
        validateBinding(draft, consequence.binding, observation.run)
        const registration = legacyRegistration(draft, consequence.consumption, consequence.binding)
        if (consequence.result !== null) validateResult(consequence.binding, consequence.result)
        const prior = draft.consumptions.find(item => item.id === consequence.consumption)
        if (prior === undefined)
          append({
            kind: 'call.bound',
            consumption: consequence.consumption,
            registration,
            association: null,
          })
        const priorResult = prior?.results.find(
          item => item.result.version === consequence.result?.version,
        )
        if (priorResult !== undefined && !equalValue(priorResult.result, consequence.result))
          throw new CallConflict('result')
        append({
          kind: 'call.execution-fact',
          fact: {
            kind: 'execution',
            producer: consequence.binding.producer,
            source: observation.source,
          },
          consumption: consequence.consumption,
          result: consequence.result,
        })
        break
      }
      case 'registered-waiting':
        append({
          kind: 'extension.passage',
          run: observation.run,
          calls: consequence.calls,
          other: consequence.other,
        })
        break
      case 'waiting':
        append({
          kind: 'extension.passage',
          run: observation.run,
          calls: producerWaits(draft, consequence.waiting),
          other: consequence.waiting.filter(wait => wait.kind !== 'producer'),
        })
        break
      case 'call-recorded':
        callRecordFields(consequence.record)
        append({ kind: 'run.call-recorded', run: observation.run, record: consequence.record })
        break
      case 'control':
        validateControlProgress(draft, consequence.progress)
        append({ kind: 'control.progress', progress: consequence.progress, fact: null })
        break
      case 'ended': {
        const ended = endedEntries(draft, observation, consequence, origin, { ...checked, terms })
        out.push(...ended.entries)
        next = ended.next
        break
      }
      default: {
        const exhaustive: never = consequence
        return exhaustive
      }
    }
  }
  if (out.length === 0 && !checked.deferred) return entries([])
  out.push(readThroughEntry(observation, checked, origin))
  // The next session begins after everything the end of this one wrote, and it is Session's own.
  return withChangeover(out, next)
}

function readThroughEntry(
  { run, execution, revision, sequence }: SessionLogObservation,
  { head, boundary }: ReturnType<typeof validateObservation>,
  origin: HistoryEntry['origin'],
): EncodedEntry {
  const read = { evidence: head, readThrough: sequence ?? boundary.readThrough }
  const annotation = { kind: 'history.annotated', run } as const
  return encodeEntry({ ...annotation, execution: { execution, revision, ...read } }, origin)
}

function producerWaits(draft: WorkSnapshot, waiting: readonly Waiting[]) {
  return waiting.flatMap(wait => {
    if (wait.kind !== 'producer') return []
    const record = draft.callRegistrations?.find(
      item =>
        item.registration.kind === 'associated' &&
        equalValue(item.registration.binding, wait.binding),
    )
    if (record === undefined) missingAt('waiting.registration')
    return [{ consumption: record.consumption, position: wait.position }]
  })
}

// A Run's end: its terminal entries while it is the current Run, an annotation on its history once it is not.
function endedEntries(
  draft: WorkSnapshot,
  observation: SessionLogObservation,
  consequence: Extract<SessionLogConsequence, { kind: 'ended' }>,
  origin: HistoryEntry['origin'],
  checked: ReturnType<typeof validateObservation> & Readonly<{ terms: IntakeTerms['derived'] }>,
): Readonly<{ entries: readonly EncodedEntry[]; next: Changeover | typeof NO_SOURCE }> {
  // The end is the last event: no stop of a call of this Run can be recorded after it.
  const released = releasedControls(draft, observation.run, checked.context.index.attempts).map(
    progress => encodeEntry({ kind: 'control.progress', progress, fact: null }, origin),
  )
  evidenceFields(consequence.disposition, 'ended.disposition')
  if (consequence.cause !== null) evidenceFields(consequence.cause, 'ended.cause')
  const voided =
    consequence.end?.abandoned === true
      ? unansweredCalls(draft, observation.execution).map(consumption =>
          encodeEntry({ kind: 'call.voided', consumption, basis: consequence.disposition }, origin),
        )
      : []
  const terminal: RunTerminal = {
    run: observation.run,
    outcome: consequence.outcome,
    evidence: consequence.disposition,
  }
  if (draft.run.kind !== 'active' || draft.run.run !== observation.run) {
    const standing = consequence.end?.standing
    const annotation = { kind: 'history.annotated', run: observation.run, terminal } as const
    const noted = encodeEntry(
      standing === undefined ? annotation : { ...annotation, standing },
      origin,
    )
    return { entries: [noted, ...voided, ...released], next: NO_CHANGEOVER }
  }
  const sequence = observation.sequence
  const { cause, disposition, end } = consequence
  const ended = endRun(
    draft,
    terminal,
    observation.source,
    { sequence, cause, disposition, end },
    checked.terms,
  )
  const closing = ended.entries.map(entry => ({ ...entry, origin }))
  return { entries: [...closing, ...voided, ...released], next: ended.next }
}

function deferredConsequences(
  snapshot: WorkSnapshot,
  observation: SessionLogObservation,
  attempts: readonly SessionAttemptRecord[],
  reads?: SessionHistoryReads,
): readonly SessionLogConsequence[] {
  const evidence = observation.control
  if (evidence === undefined) return unavailableAt('control.evidence')
  if (reads?.controls === undefined) return unavailableAt('history.controls')
  const decided = decideControlConsequences({
    snapshot,
    execution: observation.execution,
    run: observation.run,
    attempts: attempts.filter(item => item.execution === observation.execution),
    origins: reads.controls,
    evidence,
  })
  if ('failure' in decided) throw new SessionValidationFailure(decided.failure)
  return decided.ok
}

function requireSessionCancellation(
  snapshot: WorkSnapshot,
  observation: SessionLogObservation,
): void {
  const historical = snapshot.executions?.find(
    item => item.run === observation.run && item.execution.execution === observation.execution,
  )?.terminal
  const current =
    snapshot.run.kind === 'terminal' && snapshot.run.terminal.run === observation.run
      ? snapshot.run.terminal
      : null
  if (
    historical != null &&
    (historical.run !== observation.run ||
      (current !== null && !equalValue(current, historical)) ||
      (snapshot.run.kind === 'active' && snapshot.run.run === observation.run))
  )
    inconsistent('ended.cancelled: conflicting Session terminal')
  if ((current ?? historical)?.outcome !== 'cancelled')
    invalidAt('outcome', 'Agent cancellation requires committed Session cancellation')
}
