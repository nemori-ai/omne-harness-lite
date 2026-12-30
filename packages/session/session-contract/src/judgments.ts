import type { SessionPermissionChangeBasis } from './permission-values.ts'
import { heldBack, runStartInputs, wakingInputs, type SessionIntakeLimits } from './intake.ts'
import type { IntakeTerms } from './input-sources.ts'
import type { TakeBackFacts } from './take-back.ts'
import { originalAttempt } from './history-validation.ts'
import { handsOff, workOf } from './segment.ts'
import { waitKey } from './call-state.ts'
import { backgroundCalls } from './call-control.ts'
import { isOthersChangedInput } from './others-changed-input.ts'
import { digestOf } from './operations.ts'
import { deriveSessionOperation } from './operations.ts'
import type { CompactionContext, Message } from '@omne-harness/message'
import type {
  AdvanceRef,
  InitialBatch,
  InputId,
  RunId,
  SessionId,
  SessionOperationId,
  SessionRevision,
} from './identity.ts'
import type {
  AutoArchivePolicy,
  BoundedClose,
  Control,
  ControlIntent,
  IdleCoverage,
  IdleObservation,
  Participation,
  ProducerRef,
  RecoveryTask,
  RoutedInput,
  RunTerminal,
  SessionWaiting,
  Waiting,
  WorkSnapshot,
} from './values.ts'
import type { CommitReceipt, EntryClass, HistoryEntry, SessionFailure } from './faces.ts'
import type { GuardCommand, MutationName, SessionCommand } from './ports.ts'
import type { ConsumptionId, DurableEvidence } from './identity.ts'
import type { SessionHistoryReads } from './history-values.ts'
import type { SessionCallRegistration, SessionCallWait } from './call-values.ts'
import { producerOut, type SessionCall, type SessionLateCallFact } from './call-settlement.ts'
import type {
  SessionCallLookup,
  SessionCallTerminal,
  SessionControlAnswer,
  SessionRunLookup,
} from './control-values.ts'
import type { SessionEntriesChannel } from './interpretation-values.ts'

export type AdvanceJudgment =
  | Readonly<{ kind: 'ok' }>
  | Readonly<{ kind: 'stale-advance'; current: AdvanceRef | null }>
  | Readonly<{ kind: 'changed'; revision: SessionRevision }>
  | Readonly<{ kind: 'terminal'; terminal: RunTerminal }>
  | Readonly<{ kind: 'archived' }>
export type AdvanceClaim =
  | Readonly<{ kind: 'attempt'; advance: AdvanceRef; expected: SessionRevision }>
  | Readonly<{ kind: 'bounded'; run: RunId; expected: SessionRevision; basis: BoundedClose }>
  | Readonly<{ kind: 'participation'; execution: string; joint: Participation['joint'] }>
export type RouteJudgment =
  | Readonly<{ kind: 'queue'; destination: 'current-run' | 'next-run' }>
  | Readonly<{ kind: 'card'; destination: DurableEvidence }>
  | Readonly<{ kind: 'business'; owner: string }>
  | Readonly<{ kind: 'rejected'; reason: 'archived' | 'frozen' | 'invalid' }>
export type RunStartJudgment =
  | Readonly<{ kind: 'eligible'; initial: InitialBatch }>
  | Readonly<{
      kind:
        | 'not-ready'
        | 'archived'
        | 'frozen'
        | 'run-active'
        | 'awaiting-person'
        | 'no-input'
        | 'login-required'
    }>
export type OpenWork = Readonly<{
  unassociatedWaiting?: readonly SessionCallWait[]
  unsettledControls?: readonly SessionOperationId[]
  pending: readonly InputId[]
  handed: readonly InputId[]
  taken: readonly InputId[]
  waiting: readonly Waiting[]
  backgroundPlaceholders: readonly ConsumptionId[]
  unresolved: readonly SessionOperationId[]
  unreadEvents: readonly Readonly<{ execution: string; after: string }>[]
}>
export type CompletionJudgment =
  | Readonly<{ kind: 'allowed' }>
  | Readonly<{ kind: 'blocked'; pendingInputs: readonly InputId[] }>
  | Readonly<{ kind: 'cancelled'; terminal: RunTerminal }>
  | Readonly<{ kind: 'terminal'; terminal: RunTerminal }>
export type ControlScope =
  | Readonly<{
      kind: 'scope'
      unassociatedWaiting?: readonly SessionCallWait[]
      producers: readonly ProducerRef[]
      revokes: readonly ('advance' | 'pending' | 'delivery')[]
      cancelsRun: RunId | null
      cascade: readonly RecoveryTask[]
      scopeRelease: boolean
      drops?: InputId
    }>
  | Readonly<{ kind: 'terminal'; terminal: RunTerminal }>
  | Readonly<{ kind: 'invalid'; reason: string }>
export type IdleJudgment =
  | Readonly<{ kind: 'due' | 'not-due' | 'exempt' | 'disabled' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
export type OperationJudgment =
  | Readonly<{ kind: 'new' }>
  | Readonly<{ kind: 'recovered'; receipt: CommitReceipt }>
  | Readonly<{ kind: 'conflict'; operation: SessionOperationId }>
export type OperationRecord = Readonly<{
  operation: SessionOperationId
  digest: string
  receipt: CommitReceipt
}>
export type CommittedBatch = Readonly<{
  revision: SessionRevision
  entries: readonly HistoryEntry[]
}>
export type ReduceResult =
  | Readonly<{
      kind: 'reduced'
      snapshot: WorkSnapshot
      /** The calls that left the snapshot with this batch, as it held them. */
      settled: readonly SessionCall[]
      /** What this batch wrote about calls that had left before. */
      late: readonly SessionLateCallFact[]
    }>
  | Readonly<{ kind: 'quarantined'; diagnostic: string }>
export type EncodedEntry = Omit<HistoryEntry, 'id' | 'revision'>
export type Decision =
  | Readonly<{
      kind: 'entries'
      entries: readonly EncodedEntry[]
      withdrawal?: Pick<IngressFacts, 'admitted'>
      progress?: Readonly<{
        run: RunId
        execution: string
        channel: SessionEntriesChannel
        through: string
      }>
      interpreted?: readonly Readonly<{ ordinal: string; key: string }>[]
      admitted?: readonly Extract<RoutedInput, { kind: 'ordinary' }>[]
    }>
  | Readonly<{
      kind: 'control-answer'
      answer: SessionControlAnswer<RunTerminal | SessionCallTerminal>
      source: DurableEvidence
    }>
  | Readonly<{ kind: 'recovered'; receipt: CommitReceipt }>
  | Readonly<{ kind: 'rejected'; failure: SessionFailure }>
export type IngressFacts = Readonly<{ withdrawn: boolean; admitted: CommitReceipt | null }>
export type DecideReads = Readonly<{
  ingress?: IngressFacts
  takeBack?: TakeBackFacts | null
  permissionChange?: SessionPermissionChangeBasis
  intakeLimits?: SessionIntakeLimits
  history?: SessionHistoryReads
  compaction: CompactionContext | null
  compactionEpoch?: string
  /** The other end of the relation of a create: null when the tenant has no such session. */
  related?: import('./standing.ts').RelatedSession | null
  fork?: import('./fork.ts').ForkFacts
  idleObservation?: IdleObservation
  idleCoverage?: IdleCoverage
  frozenReceipt?: CommitReceipt
  initializationReceipts?: readonly CommitReceipt[]
  calls?: readonly SessionCallLookup[]
  runs?: readonly SessionRunLookup[]
  /** The intake terms Session prepared for this commit, read from its guards. */
  intake?: IntakeTerms
  delivered?: readonly Readonly<{ input: InputId; message: Message }>[]
  /** The tool message the call of a recorded one already has; asked only when the work state does not hold the call open. */
  callAnswer?: import('./answered-call.ts').CallAnswer | null
}>

export const OFF_PATH_DIAGNOSTIC =
  'not on the M2 first tenant path; the judgment lands with #756 (S-1b)'
export const OFF_PATH_FAILURE: Extract<SessionFailure, { kind: 'unavailable' }> = Object.freeze({
  kind: 'unavailable',
  owner: '@omne-harness/session-contract',
  diagnostic: OFF_PATH_DIAGNOSTIC,
})

function terminalOf(snapshot: Pick<WorkSnapshot, 'run'>): RunTerminal | null {
  return snapshot.run.kind === 'terminal' ? snapshot.run.terminal : null
}

const RUN_LAYER_EXPECTED: ReadonlySet<MutationName> = new Set([
  'claim',
  'reload',
  'release',
  'finishRun',
])

export function expectedRevision(
  snapshot: Pick<WorkSnapshot, 'run' | 'revision'>,
  kind: MutationName,
): SessionRevision {
  if (!RUN_LAYER_EXPECTED.has(kind) || snapshot.run.kind !== 'active') return snapshot.revision
  return snapshot.run.revision
}

export function expectedHolds(
  snapshot: Pick<WorkSnapshot, 'run' | 'revision'>,
  kind: MutationName,
  expected: SessionRevision,
): boolean {
  return expected === expectedRevision(snapshot, kind)
}

// Archived, terminal and stale-attempt refusals come before the revision comparison, so a late writer learns the state that replaced it.
export function judgeAdvance(
  snapshot: Pick<WorkSnapshot, 'lifecycle' | 'run' | 'revision'>,
  claim: AdvanceClaim,
): AdvanceJudgment {
  if (snapshot.lifecycle === 'archived') return { kind: 'archived' }
  const terminal = terminalOf(snapshot)
  if (terminal !== null) return { kind: 'terminal', terminal }
  if (snapshot.run.kind !== 'active') return { kind: 'stale-advance', current: null }
  const { run } = snapshot
  switch (claim.kind) {
    case 'attempt': {
      if (claim.advance.run !== run.run) return { kind: 'stale-advance', current: run.advance }
      if (run.advance === null || run.advance.attempt !== claim.advance.attempt)
        return { kind: 'stale-advance', current: run.advance }
      if (!expectedHolds(snapshot, 'release', claim.expected))
        return { kind: 'changed', revision: expectedRevision(snapshot, 'release') }
      return { kind: 'ok' }
    }
    case 'bounded': {
      if (claim.run !== run.run) return { kind: 'stale-advance', current: run.advance }
      if (!expectedHolds(snapshot, 'finishRun', claim.expected))
        return { kind: 'changed', revision: expectedRevision(snapshot, 'finishRun') }
      return { kind: 'ok' }
    }
    case 'participation': {
      if (claim.execution !== run.execution.execution)
        return { kind: 'stale-advance', current: run.advance }
      return { kind: 'ok' }
    }
  }
}

export function routeInput(snapshot: WorkSnapshot, input: RoutedInput): RouteJudgment {
  if (snapshot.lifecycle === 'archived') return { kind: 'rejected', reason: 'archived' }
  switch (input.kind) {
    case 'ordinary': {
      if (input.input.length === 0 || input.message.blocks.length === 0)
        return { kind: 'rejected', reason: 'invalid' }
      if (snapshot.run.kind === 'active' && !handsOff(snapshot))
        return { kind: 'queue', destination: 'current-run' }
      if (snapshot.frozen !== null) return { kind: 'rejected', reason: 'frozen' }
      return { kind: 'queue', destination: 'next-run' }
    }
    case 'card-decision':
      return { kind: 'card', destination: input.destination }
    case 'business':
      return { kind: 'business', owner: input.owner }
  }
}

type RunStartBar = 'archived' | 'frozen' | 'not-ready' | 'run-active' | 'awaiting-person'

export function runStartBar(
  snapshot: Pick<WorkSnapshot, 'lifecycle' | 'frozen' | 'run' | 'awaitingPerson'>,
): RunStartBar | null {
  if (snapshot.lifecycle === 'archived') return 'archived'
  if (snapshot.frozen !== null) return 'frozen'
  if (snapshot.lifecycle === 'initializing') return 'not-ready'
  if (snapshot.run.kind === 'active') return 'run-active'
  return snapshot.awaitingPerson === true ? 'awaiting-person' : null
}

export function judgeRunStart(snapshot: WorkSnapshot, _entry: EntryClass): RunStartJudgment {
  const bar = runStartBar(snapshot)
  if (bar !== null) return { kind: bar }
  const [first, ...rest] = runStartInputs(snapshot)
  if (first === undefined) return { kind: 'no-input' }
  return { kind: 'eligible', initial: [first, ...rest] }
}

export function judgeWaiting(snapshot: WorkSnapshot): SessionWaiting | null {
  if (snapshot.awaitingPerson !== true || snapshot.run.kind !== 'terminal') return null
  const { run } = snapshot.run.terminal
  const execution = snapshot.executions?.find(item => item.run === run)?.execution.execution
  return { run, pending: snapshot.pending.length, execution: execution ?? null }
}

export function judgeRetryRun(
  snapshot: WorkSnapshot,
  run: RunId,
): 'archived' | 'frozen' | 'not-found' | 'nothing-pending' | null {
  if (snapshot.lifecycle === 'archived') return 'archived'
  if (snapshot.frozen !== null) return 'frozen'
  const waiting = judgeWaiting(snapshot)
  if (waiting === null || waiting.run !== run) return 'not-found'
  return wakingInputs(snapshot).length === 0 ? 'nothing-pending' : null
}

export function openWork(snapshot: WorkSnapshot): OpenWork {
  const riding = new Set(snapshot.ridingInputs)
  const counts = (input: InputId): boolean =>
    !riding.has(input) && (snapshot.run.kind === 'active' || !isOthersChangedInput(input))
  const unassociated = (snapshot.callWaits ?? []).filter(wait =>
    snapshot.callRegistrations?.some(
      record =>
        record.consumption === wait.consumption && record.registration.kind === 'tool-intent',
    ),
  )
  return {
    unassociatedWaiting: [
      ...new Map(
        [
          ...unassociated,
          ...snapshot.controls.flatMap(control => control.pendingUnassociatedWaiting ?? []),
        ].map(wait => [waitKey(wait), wait]),
      ).values(),
    ],
    unsettledControls: [
      ...new Set(
        snapshot.controls
          .filter(
            control =>
              control.state !== 'reconciled' ||
              control.pending.length > 0 ||
              (control.pendingUnassociatedWaiting?.length ?? 0) > 0,
          )
          .map(control => control.operation),
      ),
    ],
    pending: snapshot.pending.filter(counts),
    handed: snapshot.handed.filter(counts),
    taken: snapshot.taken ?? [],
    waiting: snapshot.waiting,
    backgroundPlaceholders: snapshot.backgroundPlaceholders ?? [],
    unresolved: snapshot.unresolved,
    unreadEvents:
      snapshot.run.kind === 'active'
        ? [
            {
              execution: snapshot.run.execution.execution,
              after: snapshot.run.execution.readThrough,
            },
          ]
        : [],
  }
}

const endsRegardlessOfInput = (snapshot: WorkSnapshot, conclusion: string | undefined): boolean =>
  conclusion === 'failed' || handsOff(snapshot)

export function judgeCompletion(
  snapshot: WorkSnapshot,
  execution: string,
  conclusion?: 'complete' | 'failed' | 'cancelled',
): CompletionJudgment {
  const terminal =
    snapshot.executions?.find(item => item.execution.execution === execution)?.terminal ??
    (snapshot.executions === undefined ? terminalOf(snapshot) : null)
  if (terminal !== null)
    return terminal.outcome === 'cancelled'
      ? { kind: 'cancelled', terminal }
      : { kind: 'terminal', terminal }
  if (snapshot.run.kind !== 'active' || snapshot.run.execution.execution !== execution)
    return { kind: 'allowed' }
  if (endsRegardlessOfInput(snapshot, conclusion)) return { kind: 'allowed' }
  const waitsForNone = new Set([
    ...snapshot.handed,
    ...heldBack(snapshot),
    ...(snapshot.ridingInputs ?? []),
  ])
  const pendingInputs = snapshot.pending.filter(input => !waitsForNone.has(input))
  return pendingInputs.length === 0 ? { kind: 'allowed' } : { kind: 'blocked', pendingInputs }
}

const waitedOut = (snapshot: WorkSnapshot): readonly ProducerRef[] =>
  distinctProducers(
    snapshot.waiting.flatMap(item =>
      item.kind === 'producer' && producerOut(snapshot, item.binding.producer)
        ? [item.binding.producer]
        : [],
    ),
  )

function distinctProducers(producers: readonly ProducerRef[]): readonly ProducerRef[] {
  return [...new Map(producers.map(producer => [digestOf(producer), producer])).values()]
}

function toolIntentWaits(
  snapshot: WorkSnapshot,
  keep: (registration: Extract<SessionCallRegistration, { kind: 'tool-intent' }>) => boolean,
): readonly SessionCallWait[] {
  return (snapshot.callWaits ?? []).filter(wait => {
    const registration = snapshot.callRegistrations?.find(
      record => record.consumption === wait.consumption,
    )?.registration
    if (registration?.kind !== 'tool-intent') return false
    return keep(registration)
  })
}

function restoreScope(
  snapshot: WorkSnapshot,
  control: Extract<Control, { kind: 'unarchive' | 'retry-run' }>,
): ControlScope {
  const refusal =
    control.kind === 'retry-run'
      ? judgeRetryRun(snapshot, control.run)
      : snapshot.lifecycle === 'archived'
        ? null
        : 'the session is not archived'
  if (refusal !== null) return { kind: 'invalid', reason: refusal }
  return {
    kind: 'scope',
    producers: [],
    revokes: [],
    cancelsRun: null,
    cascade: [],
    scopeRelease: false,
  }
}

function archiveScope(snapshot: WorkSnapshot): ControlScope {
  if (snapshot.lifecycle === 'archived')
    return { kind: 'invalid', reason: 'the session is archived' }
  const producers = distinctProducers(snapshot.consumptions.map(item => item.binding.producer))
  return {
    kind: 'scope',
    unassociatedWaiting: toolIntentWaits(snapshot, () => true),
    producers,
    revokes: ['advance', 'pending', 'delivery'],
    cancelsRun: snapshot.run.kind === 'active' ? snapshot.run.run : null,
    cascade: [],
    scopeRelease: true,
  }
}

const NOT_STARTED = (drops: InputId): ControlScope => ({
  kind: 'scope',
  producers: [],
  revokes: [],
  cancelsRun: null,
  cascade: [],
  scopeRelease: false,
  drops,
})

function runScope(
  snapshot: WorkSnapshot,
  run: RunId,
  kind: 'cancel-run' | 'interrupt',
): ControlScope {
  if (snapshot.lifecycle === 'archived')
    return { kind: 'invalid', reason: 'the session is archived' }
  const reached = workOf(snapshot, run)
  if (reached === 'not-started') return NOT_STARTED(snapshot.goingOn!.input)
  if (reached !== run) return runScope(snapshot, reached, kind)
  const old = snapshot.executions?.find(item => item.run === run)?.terminal
  if (old != null) return { kind: 'terminal', terminal: old }
  if (snapshot.run.kind === 'terminal' && snapshot.run.terminal.run === run)
    return { kind: 'terminal', terminal: snapshot.run.terminal }
  if (snapshot.run.kind !== 'active' || snapshot.run.run !== run)
    return { kind: 'invalid', reason: 'not the current Run' }
  const producers = waitedOut(snapshot)
  return {
    kind: 'scope',
    unassociatedWaiting: toolIntentWaits(
      snapshot,
      registration =>
        registration.initiatingAttempt !== null &&
        originalAttempt(snapshot, registration.initiatingAttempt) === run,
    ),
    producers,
    revokes: kind === 'cancel-run' ? ['advance'] : [],
    cancelsRun: kind === 'cancel-run' ? run : null,
    cascade: [],
    scopeRelease: false,
  }
}

// A background control of a call already in the background has nothing to send: its scope is empty. One of a call
// that is no longer out has nobody to answer it, so it is refused here.
function producerScope(
  snapshot: WorkSnapshot,
  producer: ProducerRef,
  kind: 'stop-call' | 'background-tool',
): ControlScope {
  if (snapshot.lifecycle === 'archived')
    return { kind: 'invalid', reason: 'the session is archived' }
  if (!snapshot.consumptions.some(item => digestOf(item.binding.producer) === digestOf(producer)))
    return { kind: 'invalid', reason: 'the producer is not bound' }
  const held =
    kind === 'background-tool' &&
    backgroundCalls(snapshot).some(item => digestOf(item) === digestOf(producer))
  if (kind === 'background-tool' && !held && !producerOut(snapshot, producer))
    return { kind: 'invalid', reason: 'the call has ended' }
  return {
    kind: 'scope',
    unassociatedWaiting: [],
    producers: held ? [] : [producer],
    revokes: [],
    cancelsRun: null,
    cascade: [],
    scopeRelease: false,
  }
}

export function resolveControlScope(snapshot: WorkSnapshot, intent: ControlIntent): ControlScope {
  if (intent.kind === 'interrupt') return runScope(snapshot, intent.run, 'interrupt')
  if (intent.kind === 'auto-archive') return archiveScope(snapshot)
  const control = intent.value
  switch (control.kind) {
    case 'unarchive':
    case 'retry-run':
      return restoreScope(snapshot, control)
    case 'archive':
      return archiveScope(snapshot)
    case 'cancel-run':
      return runScope(snapshot, control.run, 'cancel-run')
    case 'stop-call':
    case 'background-tool':
      return producerScope(snapshot, control.producer, control.kind)
  }
}

export function resolveCascade(
  snapshot: WorkSnapshot,
  children: readonly SessionId[],
): readonly RecoveryTask[] {
  return [...new Set(children)]
    .filter(child => child !== snapshot.session)
    .map(child => ({
      kind: 'cascade',
      child,
      parentControl: deriveSessionOperation({
        kind: 'auto-archive',
        session: snapshot.session,
        idleEvidence: snapshot.source,
      }),
      childOperation: deriveSessionOperation({
        kind: 'auto-archive',
        session: child,
        idleEvidence: snapshot.source,
      }),
      intent: { kind: 'archive' },
      basis: snapshot.source,
      state: 'pending',
    }))
}

export function judgeIdle(
  snapshot: WorkSnapshot,
  input: Readonly<{
    observation: IdleObservation
    policy: AutoArchivePolicy
    coverage: IdleCoverage
  }>,
): IdleJudgment {
  if (input.policy.kind === 'disabled') return { kind: 'disabled' }
  if (snapshot.resident === true) return { kind: 'exempt' }
  if (snapshot.lifecycle === 'archived' || snapshot.run.kind === 'active')
    return { kind: 'not-due' }
  if (
    snapshot.callRegistrations?.some(record => record.registration.kind === 'tool-intent') &&
    snapshot.callWaits === undefined
  )
    return { kind: 'unavailable', reason: 'original unassociated waiting projection is missing' }
  const work = openWork(snapshot)
  if (
    Object.values(work).some(items => items.length > 0) ||
    snapshot.tasks.length > 0 ||
    snapshot.controls.some(control => control.state !== 'reconciled') ||
    (snapshot.callRegistrations ?? []).length > 0
  )
    return { kind: 'not-due' }
  if (input.observation.kind !== 'interval')
    return { kind: 'unavailable', reason: 'continuous idle interval is not confirmed' }
  if (digestOf(input.coverage) !== digestOf(input.observation.coverage))
    return { kind: 'unavailable', reason: 'idle coverage changed' }
  if (!/^\d+$/u.test(input.observation.elapsedMs) || !/^\d+$/u.test(input.policy.idleMs))
    return { kind: 'unavailable', reason: 'invalid idle duration' }
  return {
    kind: BigInt(input.observation.elapsedMs) >= BigInt(input.policy.idleMs) ? 'due' : 'not-due',
  }
}

export function resolveOperation(
  record: OperationRecord | null,
  operation: SessionOperationId,
  digest: string,
): OperationJudgment {
  if (record === null) return { kind: 'new' }
  if (record.operation === operation && record.digest === digest)
    return { kind: 'recovered', receipt: record.receipt }
  return { kind: 'conflict', operation: record.operation }
}

export type { GuardCommand, SessionCommand }

export const cancelEstablished = (snapshot: Pick<WorkSnapshot, 'controls'>, run: string): boolean =>
  snapshot.controls.some(
    ({ intent }) =>
      intent.kind === 'control' && intent.value.kind === 'cancel-run' && intent.value.run === run,
  )

export function reloadRefusal(
  snapshot: Pick<WorkSnapshot, 'controls' | 'frozen' | 'run' | 'revision'>,
  run: string,
  expected: SessionRevision,
): SessionFailure | null {
  if (snapshot.frozen !== null) return { kind: 'frozen', verdict: snapshot.frozen }
  if (cancelEstablished(snapshot, run)) return { kind: 'cancelled' }
  if (expectedHolds(snapshot, 'reload', expected)) return null
  return { kind: 'changed', revision: expectedRevision(snapshot, 'reload') }
}
