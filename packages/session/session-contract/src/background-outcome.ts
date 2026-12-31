import { intakePlace } from './accepted-ordinary.ts'
import type { Message } from '@omne-harness/message'
import type { BackgroundCallRecord, BackgroundCallStop } from './background-calls.ts'
import type { SessionEntry } from './entries.ts'
import { encodeEntry } from './entries.ts'
import type { HistoryEntry, SessionFailure } from './faces.ts'
import type { ConsumptionId, InputId } from './identity.ts'
import type { SessionEntriesInterpretation } from './interpretation-values.ts'
import { cancelEstablished, type Decision, type EncodedEntry } from './judgments.ts'
import type { LiveFrameFact } from './live-fold.ts'
import type { HeardChange } from './others-changes.ts'
import { digestOf } from './operations.ts'
import type {
  BackgroundDisposition,
  ControlProgress,
  ProducerRef,
  RoutedInput,
  WorkSnapshot,
} from './values.ts'
import { backgroundedControls, settledControls } from './call-control.ts'
import { segmentOf } from './segment.ts'
import { equalValue } from './session-validation.ts'
import { namedText, stopReminderInput, stoppedText } from './stop-reminder.ts'
import { controlSource, originOf } from './decision-support.ts'
import {
  noTerms,
  admitDerivedOf,
  type AdmittedSource,
  type InputSourceName,
  type IntakeTerms,
} from './input-sources.ts'

/** The evidence owner of an outcome's record: where the content came from. It decides nothing. */
export const BACKGROUND_OUTCOME_EVIDENCE_OWNER = 'background-tool-execution'

type Draft = { -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K] }
type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
type Backgrounded = Extract<SessionEntriesInterpretation, { kind: 'backgrounded' }>
type Outcome = Extract<SessionEntriesInterpretation, { kind: 'background-outcome' }>
type EntriesDecided = Extract<Decision, { kind: 'entries' }>

export type BackgroundOutcomeJudgment =
  | Readonly<{ kind: 'refused' }>
  | Readonly<{ kind: 'kept'; reason: Extract<BackgroundDisposition, { kind: 'kept' }>['reason'] }>
  | Readonly<{
      kind: 'input'
      destination: 'current-run' | 'next-run'
      stop: BackgroundCallStop | null
    }>

export type BackgroundStep =
  | Readonly<{
      kind: 'entries'
      entries: readonly EncodedEntry[]
      admitted: readonly Ordinary[]
      placeholders: readonly ConsumptionId[]
      controls: readonly ControlProgress[]
      /** The last short number given, this step's included. */
      ordinal?: number
      calls?: readonly BackgroundCallRecord[]
    }>
  | Readonly<{ kind: 'rejected'; failure: SessionFailure }>

/** One result version of one call becomes at most this one input (SW-I13). */
export function backgroundInputId(producer: ProducerRef, result: string): InputId {
  return `bg_${digestOf({ kind: 'background-outcome', producer, result })}` as InputId
}

export function backgroundRecordOf(
  snapshot: WorkSnapshot,
  consumption: ConsumptionId,
): BackgroundCallRecord | null {
  if (!(snapshot.backgroundPlaceholders ?? []).includes(consumption)) return null
  return (snapshot.backgroundCalls ?? []).find(item => item.consumption === consumption) ?? null
}

export type CameOutcome = Readonly<{ result: string; awaitedBy?: string }>

const NOBODY_WAITS: CameOutcome = { result: '' }

function stillAwaited(snapshot: WorkSnapshot, consumption: ConsumptionId, came: CameOutcome) {
  if (came.awaitedBy === undefined) return false
  const processed = snapshot.consumptions.some(
    item =>
      item.id === consumption &&
      item.results.some(
        result => result.result.version === came.result && result.completion !== null,
      ),
  )
  const { run } = snapshot
  const advancing = run.kind === 'active' && run.execution.execution === came.awaitedBy
  return processed || (advancing && !cancelEstablished(snapshot, run.run))
}

export function judgeBackgroundOutcome(
  snapshot: WorkSnapshot,
  consumption: ConsumptionId,
  came: CameOutcome = NOBODY_WAITS,
): BackgroundOutcomeJudgment {
  const judged = eligibility(snapshot, consumption)
  const awaited = judged.kind !== 'refused' && stillAwaited(snapshot, consumption, came)
  return awaited ? { kind: 'kept', reason: 'awaited' } : judged
}

// Only archiving revokes the outcome, for good (SW-I14); a stopped call's outcome comes back, waking nobody.
function eligibility(
  snapshot: WorkSnapshot,
  consumption: ConsumptionId,
): BackgroundOutcomeJudgment {
  if (!(snapshot.backgroundPlaceholders ?? []).includes(consumption)) return { kind: 'refused' }
  if (snapshot.lifecycle === 'archived' || snapshot.takenInCalls?.includes(consumption) === true)
    return { kind: 'kept', reason: 'archived' }
  if (snapshot.creation.once === true && snapshot.run.kind !== 'active')
    return { kind: 'kept', reason: 'once' }
  const stop = backgroundRecordOf(snapshot, consumption)?.stop ?? null
  if (snapshot.run.kind === 'active') return { kind: 'input', destination: 'current-run', stop }
  if (snapshot.frozen !== null) return { kind: 'kept', reason: 'frozen' }
  return { kind: 'input', destination: 'next-run', stop }
}

const invalid = (field: string, reason: string): BackgroundStep => ({
  kind: 'rejected',
  failure: { kind: 'invalid', field, reason },
})

function consumptionOf(snapshot: WorkSnapshot, producer: ProducerRef): ConsumptionId | null {
  return snapshot.consumptions.find(item => equalValue(item.binding.producer, producer))?.id ?? null
}

function decideBackgrounded(
  snapshot: WorkSnapshot,
  fact: Backgrounded,
  origin: HistoryEntry['origin'],
): BackgroundStep {
  const consumption = consumptionOf(snapshot, fact.producer)
  if (consumption === null) return invalid('producer', 'no original binding')
  const placeholders = snapshot.backgroundPlaceholders ?? []
  if (placeholders.includes(consumption))
    return invalid('producer', 'the call is already backgrounded')
  const ordinal = (snapshot.backgroundOrdinal ?? 0) + 1
  const { producer, label, how: source } = fact
  const bound = snapshot.consumptions.find(item => item.id === consumption)?.binding.producer
  const startedIn = segmentOf(snapshot)
  const record = { consumption, producer: bound ?? producer, ordinal, startedIn, label, source }
  const reconciled = backgroundedControls(snapshot.controls, bound ?? producer)
  return {
    kind: 'entries',
    entries: [
      encodeEntry(
        { kind: 'call.backgrounded', consumption, producer, ordinal, label, source },
        origin,
      ),
      ...reconciled.map(progress =>
        encodeEntry({ kind: 'control.progress', progress, fact: null }, origin),
      ),
    ],
    admitted: [],
    placeholders: [...placeholders, consumption],
    controls: snapshot.controls.map(
      control => reconciled.find(item => item.operation === control.operation) ?? control,
    ),
    ordinal,
    calls: [...(snapshot.backgroundCalls ?? []), record as BackgroundCallRecord],
  }
}

function reminderInput(
  fact: Outcome,
  record: BackgroundCallRecord | null,
  stop: BackgroundCallStop | null,
  name: InputSourceName,
  current: number,
): Ordinary {
  const { producer, result, reminder, source } = fact
  const named =
    record === null
      ? reminder
      : ({
          ...reminder,
          blocks: [namedText(reminder.id, record, current), ...reminder.blocks],
        } as Message)
  const message =
    stop === null
      ? named
      : ({ ...named, blocks: [...named.blocks, stoppedText(reminder.id, stop)] } as Message)
  return {
    kind: 'ordinary',
    input: backgroundInputId(producer, result),
    message,
    source: name,
    origin: {
      owner: BACKGROUND_OUTCOME_EVIDENCE_OWNER,
      record: producer.call,
      revision: result,
      digest: `sha256:${digestOf({ producer, result, source })}`,
    },
  }
}

export function reminderEntries(
  snapshot: WorkSnapshot,
  input: Ordinary,
  source: AdmittedSource,
  origin: HistoryEntry['origin'],
  carried: Readonly<{
    said?: unknown
    brief?: string
    frame?: LiveFrameFact
    othersChanged?: readonly HeardChange[]
  }> = {},
): readonly EncodedEntry[] {
  const { said, brief, frame, othersChanged } = carried
  const { destination, run } = intakePlace(snapshot, false)
  return [
    encodeEntry(
      {
        kind: 'message.system_reminder',
        provenance: [],
        message: input.message,
        source: input.origin,
        admission: null,
        consumption: null,
        participation: null,
      },
      origin,
    ),
    encodeEntry(
      {
        kind: 'intake.routed',
        input: input.input,
        destination,
        run,
        origin: input.origin,
        source,
        ...(said === undefined ? {} : { said }),
        ...(brief === undefined ? {} : { brief }),
        ...(frame === undefined ? {} : { frame }),
        ...(othersChanged === undefined ? {} : { othersChanged }),
      },
      origin,
    ),
  ]
}

// A person's stop of a call in the background leaves one reminder; it never starts a Run itself.
export function withStopReminder(
  decision: EntriesDecided,
  snapshot: WorkSnapshot,
  record: BackgroundCallRecord,
  stop: BackgroundCallStop,
  terms: IntakeTerms | undefined,
): Decision {
  const source = admitDerivedOf(terms?.derived, 'background-stop', {})
  if (source === null) return { kind: 'rejected', failure: noTerms('a stop reminder') }
  const input = stopReminderInput(record, stop, source.name)
  const origin = originOf(controlSource(stop.operation))
  return {
    ...decision,
    entries: [...decision.entries, ...reminderEntries(snapshot, input, source, origin)],
    admitted: [...(decision.admitted ?? []), input],
  }
}

type BoundOutcome = Readonly<{ consumption: ConsumptionId }>

function outcomeBinding(snapshot: WorkSnapshot, fact: Outcome): BoundOutcome | BackgroundStep {
  const consumption = consumptionOf(snapshot, fact.producer)
  if (consumption === null) return invalid('producer', 'no original binding')
  if (fact.result.length === 0) return invalid('result', 'empty')
  if (fact.reminder.role !== 'system_reminder' || fact.reminder.blocks.length === 0)
    return invalid('reminder', 'not a system reminder with content')
  return { consumption }
}

function decideOutcome(
  snapshot: WorkSnapshot,
  fact: Outcome,
  origin: HistoryEntry['origin'],
  derived: IntakeTerms['derived'],
): BackgroundStep {
  const bound = outcomeBinding(snapshot, fact)
  if ('kind' in bound) return bound
  const { consumption } = bound
  const judged = judgeBackgroundOutcome(snapshot, consumption, fact)
  if (judged.kind === 'refused') return invalid('producer', 'the call is not backgrounded')
  const placeholders = (snapshot.backgroundPlaceholders ?? []).filter(item => item !== consumption)
  const released = settledControls(snapshot.controls, fact.producer)
  const controls = snapshot.controls.map(
    control => released.find(item => item.operation === control.operation) ?? control,
  )
  const settled = (disposition: BackgroundDisposition) => [
    encodeEntry(
      {
        kind: 'call.background-settled',
        consumption,
        result: fact.result,
        ended: fact.ended,
        disposition,
      },
      origin,
    ),
    ...released.map(progress =>
      encodeEntry({ kind: 'control.progress', progress, fact: null }, origin),
    ),
  ]
  if (judged.kind === 'kept')
    return {
      kind: 'entries',
      entries: settled({ kind: 'kept', reason: judged.reason }),
      admitted: [],
      placeholders,
      controls,
    }
  const source = admitDerivedOf(derived, 'background-outcome', { wake: judged.stop === null })
  if (source === null) return { kind: 'rejected', failure: noTerms('a background outcome') }
  const input = reminderInput(
    fact,
    backgroundRecordOf(snapshot, consumption),
    judged.stop,
    source.name,
    segmentOf(snapshot),
  )
  return {
    kind: 'entries',
    entries: [
      ...settled({ kind: 'input', input: input.input }),
      ...reminderEntries(
        snapshot,
        input,
        source,
        origin,
        fact.brief === undefined ? {} : { brief: fact.brief },
      ),
    ],
    admitted: [input],
    placeholders,
    controls,
  }
}

export function decideBackground(
  snapshot: WorkSnapshot,
  fact: Backgrounded | Outcome,
  origin: HistoryEntry['origin'],
  derived: IntakeTerms['derived'],
): BackgroundStep {
  return fact.kind === 'backgrounded'
    ? decideBackgrounded(snapshot, fact, origin)
    : decideOutcome(snapshot, fact, origin, derived)
}

export function applyBackgrounded(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'call.backgrounded' }>,
): string | null {
  const bound = draft.consumptions.find(item => item.id === entry.consumption)
  if (bound === undefined || !equalValue(bound.binding.producer, entry.producer))
    return 'a placeholder of a call that is not bound to the consumption'
  const placeholders = draft.backgroundPlaceholders ?? []
  if (placeholders.includes(entry.consumption)) return 'a call backgrounded twice'
  if (bound.binding.producer.kind !== 'tool') return 'a placeholder of a call that is not a tool'
  draft.backgroundPlaceholders = [...placeholders, entry.consumption]
  const { consumption, ordinal, label, source } = entry
  const startedIn = segmentOf(draft)
  const { producer } = bound.binding
  const record = { consumption, producer, ordinal, startedIn, label, source }
  draft.backgroundCalls = [...(draft.backgroundCalls ?? []), record]
  draft.backgroundOrdinal = Math.max(draft.backgroundOrdinal ?? 0, ordinal)
  return null
}

/** The snapshot holds the calls that have not ended; the placeholder of one may still come. */
export function takeInCalls(draft: Draft): void {
  const open = draft.consumptions.filter(({ binding }) => binding.producer.kind === 'tool')
  if (open.length === 0) delete draft.takenInCalls
  else draft.takenInCalls = open.map(({ id }) => id)
}

export function applyBackgroundStop(draft: Draft, progress: ControlProgress): void {
  const { intent } = progress
  if (intent.kind !== 'control' || intent.value.kind !== 'stop-call') return
  const { producer, initiator, reason } = intent.value
  draft.backgroundCalls = (draft.backgroundCalls ?? []).map(item =>
    item.stop === undefined && equalValue(item.producer, producer)
      ? {
          ...item,
          stop: {
            initiator: initiator ?? 'user',
            reason: reason ?? null,
            operation: progress.operation,
          },
        }
      : item,
  )
}

export function applyBackgroundSettled(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'call.background-settled' }>,
): string | null {
  const placeholders = draft.backgroundPlaceholders ?? []
  if (!placeholders.includes(entry.consumption)) return 'a settlement of a call not in background'
  draft.backgroundPlaceholders = placeholders.filter(item => item !== entry.consumption)
  if (draft.takenInCalls !== undefined)
    draft.takenInCalls = draft.takenInCalls.filter(item => item !== entry.consumption)
  if (draft.workspaceBackgroundVisits !== undefined)
    draft.workspaceBackgroundVisits = draft.workspaceBackgroundVisits.flatMap(item =>
      item.consumption !== entry.consumption
        ? [item]
        : entry.disposition.kind === 'input'
          ? [{ ...item, input: entry.disposition.input }]
          : [],
    )
  const { disposition } = entry
  const settled = disposition.kind
  const input = disposition.kind === 'input' ? { input: disposition.input } : {}
  const ended = entry.ended === undefined ? {} : { ended: entry.ended }
  draft.backgroundCalls = (draft.backgroundCalls ?? []).map(item =>
    item.consumption === entry.consumption ? { ...item, settled, ...input, ...ended } : item,
  )
  return null
}

/** An input keeps what it was accepted as while it is pending or its bracket is open. */
export function pruneInputLists(draft: Draft): void {
  const alive = new Set([...draft.pending, ...(draft.unanswered ?? [])])
  if (draft.workspaceBackgroundVisits?.length) {
    const awaitingOutcome = new Set(draft.backgroundPlaceholders)
    draft.workspaceBackgroundVisits = draft.workspaceBackgroundVisits.filter(item =>
      item.input === undefined ? awaitingOutcome.has(item.consumption) : alive.has(item.input),
    )
  }
  if (draft.uncountedInputs !== undefined)
    draft.uncountedInputs = draft.uncountedInputs.filter(input => alive.has(input))
  if (draft.quietInputs !== undefined)
    draft.quietInputs = draft.quietInputs.filter(input => alive.has(input))
  if (draft.ridingInputs !== undefined)
    draft.ridingInputs = draft.ridingInputs.filter(input => alive.has(input))
  if (draft.liveFrames !== undefined)
    draft.liveFrames = draft.liveFrames.filter(item => alive.has(item.input))
}
