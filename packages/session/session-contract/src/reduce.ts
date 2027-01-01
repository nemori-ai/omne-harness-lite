import { beginAdoption } from './segment.ts'
import { compactionInputId } from './compaction-input.ts'
import { spokenTitle } from './title.ts'
import type { HeldMention } from './mentions.ts'
import { shownFilesAfter } from './touched-files.ts'
import { applyTodo } from './reduce-todos.ts'
import { judgeMessage, type Message } from '@omne-harness/message'
import { projectWorkEntries, requiredWorkEntries, unsettled } from './work-entry-state.ts'
import type { SessionHistoryReads } from './history-values.ts'
import { validateReplayHistory, validateInterpretationEntry } from './frontier-state.ts'
import {
  SessionValidationFailure,
  decimal,
  nonempty,
  unique,
  invalidAt,
} from './session-validation.ts'
import { CallConflict } from './call-state.ts'
import type { Adoption, DurableEvidence, InputId } from './identity.ts'
import type { RecoveryTask, RunExecution, RunTerminal, WorkSnapshot } from './values.ts'
import { pendingAfterTerminal } from './input-leases.ts'
import { tailAfter } from './intake.ts'
import {
  SESSION_INTERPRETER,
  readsSessionInterpreter,
  decodeEntries,
  type SessionEntry,
} from './entries.ts'
import type { CommittedBatch, ReduceResult } from './judgments.ts'
import { advanceEntriesProgress, applyExtended, applyOpened } from './reduce-extended.ts'
import { pruneInputLists } from './background-outcome.ts'
import { foldsInto } from './live-fold.ts'
import { hasUnansweredCalls, trackCalls } from './run-closure.ts'
import { scopeBinding } from './decide-management.ts'
import { batchEvidence } from './batch-evidence.ts'
import { digestOf } from './operations.ts'
import { loopSelection } from './loop-selection.ts'
import { EMPTY_AUTHORIZATIONS, retireOnce } from './authorizations.ts'
import { applyParticipation } from './result-state.ts'
import { initializationProjection, validateInitializationBatch } from './reduce-initialization.ts'
import { sameInitializationValue } from './initialization-plan.ts'
import { adoption, InitializationInvalid } from './initialization-parse.ts'
import {
  callKeysIn,
  callKeysOutside,
  lendCalls,
  settleCalls,
  type CallSettlement,
  type SessionCall,
  type SessionCallKeys,
  type SettledCallLookup,
} from './call-settlement.ts'

const RUN_LAYER_KINDS: ReadonlySet<string> = new Set([
  'run.started',
  'run.attempt-started',
  'run.attempt-released',
  'session.adoption',
])

type Draft = {
  -readonly [K in keyof WorkSnapshot]: WorkSnapshot[K]
}

function quarantined(diagnostic: string): ReduceResult {
  return { kind: 'quarantined', diagnostic }
}

function lifecycleOf(draft: Draft): WorkSnapshot['lifecycle'] {
  if (draft.lifecycle === 'archived') return 'archived'
  if (draft.tasks.some(task => task.kind === 'initialization')) return 'initializing'
  if (draft.run.kind === 'active') return 'active'
  if (draft.frozen !== null) return 'frozen'
  return 'dormant'
}

function without(list: readonly InputId[], removed: readonly InputId[]): readonly InputId[] {
  const gone = new Set(removed)
  return list.filter(input => !gone.has(input))
}

function settleLeases(
  draft: Draft,
  outcome: RunTerminal['outcome'],
  { initial, carried }: Readonly<Record<'initial' | 'carried', readonly InputId[]>>,
): string | null {
  const returned = draft.unanswered ?? []
  delete draft.unanswered
  if (outcome === 'cancelled') draft.pending = pendingAfterTerminal(draft, initial, outcome)
  if (outcome !== 'failed') return null
  if (draft.attendance === 'unattended') {
    draft.pending = without(draft.pending, without(carried, draft.ridingInputs ?? []))
    return null
  }
  if (returned.some(input => draft.pending.includes(input)))
    return 'a returned input is already pending'
  draft.pending = pendingAfterTerminal({ ...draft, unanswered: returned }, initial, outcome)
  draft.awaitingPerson = true
  return null
}

function applyInitializationItem(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'session.initialization-item' }>,
): string | null {
  const { item, owner, result } = entry.result
  const index = draft.tasks.findIndex(
    task => task.kind === 'initialization' && task.item === item && task.owner === owner,
  )
  if (index === -1) return `initialization item ${owner}/${item} is not pending`
  const task = draft.tasks[index] as Extract<RecoveryTask, { kind: 'initialization' }>
  const rest = draft.tasks.filter((_, at) => at !== index)
  draft.tasks =
    result.kind === 'ready'
      ? rest
      : [...rest, { ...task, state: 'failed', diagnostic: result.diagnostic }]
  return null
}

function applyAdoption(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'session.adoption' }>,
): string | null {
  draft.definition = { name: draft.definition.name, adopted: entry.adopted }
  if (draft.run.kind === 'active') draft.run = { ...draft.run, adoption: entry.adopted }
  beginAdoption(draft)
  if (entry.residentKeys !== undefined) draft.residentKeys = entry.residentKeys
  return null
}

function applyMessage(
  draft: Draft,
  entry: Extract<
    SessionEntry,
    {
      kind:
        | 'message.user'
        | 'message.assistant'
        | 'message.tool'
        | 'message.tool_internal'
        | 'message.system_reminder'
        | 'message.compaction'
        | 'message.delivered'
    }
  >,
): string | null {
  if (entry.kind === 'message.compaction') {
    const judged = judgeMessage(entry.message)
    if (!('ok' in judged) || judged.ok.role !== 'compaction') return 'malformed compaction message'
    delete draft.compactionRequest
  }
  trackCalls(draft, entry.message)
  if (entry.kind === 'message.user') {
    trackSpokenTitle(draft, entry.message)
    trackShownFiles(draft, entry.mentions ?? [])
  }
  if (entry.kind === 'message.assistant' && draft.run.kind === 'active') delete draft.unanswered
  trackDeliveredTail(draft, entry)
  return entry.participation === null ? null : applyParticipation(draft, entry.participation)
}

function trackShownFiles(draft: Draft, mentions: readonly HeldMention[]): void {
  const shown = mentions.flatMap(({ version, shownFile }) =>
    shownFile === undefined ? [] : [{ ...shownFile, version }],
  )
  if (shown.length > 0) draft.touchedFiles = shownFilesAfter(draft.touchedFiles ?? [], shown)
}

function trackSpokenTitle(draft: Draft, message: Message): void {
  if (draft.spokenTitle !== undefined) return
  const title = spokenTitle(message)
  if (title !== null) draft.spokenTitle = title
}

// The inputs delivered since the last reply of the model: a reply ends the tail.
function trackDeliveredTail(draft: Draft, entry: SessionEntry): void {
  const tail = tailAfter(draft.deliveredTail ?? [], entry)
  if (tail.length === 0) delete draft.deliveredTail
  else draft.deliveredTail = tail
  if (entry.kind === 'message.delivered' && draft.liveFrames !== undefined)
    draft.liveFrames = draft.liveFrames.filter(item => item.input !== entry.input)
}

type RoutedInput = Exclude<Extract<SessionEntry, { kind: 'intake.routed' }>, { task: unknown }>

// Beside the pending inputs: one that does not count toward capacity, one held for after a run, a frame of a live call.
function noteInput(draft: Draft, entry: RoutedInput): void {
  if (!entry.source.countsTowardCapacity)
    draft.uncountedInputs = [...(draft.uncountedInputs ?? []), entry.input]
  if (entry.source.rides === true) draft.ridingInputs = [...(draft.ridingInputs ?? []), entry.input]
  if (entry.after === true)
    draft.deferredInputs = [...(draft.deferredInputs ?? []), { input: entry.input, run: entry.run }]
  if (entry.frame !== undefined && foldsInto(entry.frame))
    draft.liveFrames = [...(draft.liveFrames ?? []), { input: entry.input, frame: entry.frame }]
}

function applyIntakeRouted(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'intake.routed' }>,
): string | null {
  if ('task' in entry) {
    draft.tasks = [...draft.tasks, entry.task]
    return null
  }
  if (draft.pending.includes(entry.input)) return `input ${entry.input} accepted twice`
  draft.pending = [...draft.pending, entry.input]
  noteInput(draft, entry)
  if (!entry.source.wakes) {
    draft.quietInputs = [...(draft.quietInputs ?? []), entry.input]
    return null
  }
  draft.idle = null
  if (entry.input !== draft.goingOn?.input) delete draft.awaitingPerson
  return null
}

function applyHandedOver(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'intake.handed-over' }>,
): string | null {
  if (!draft.pending.includes(entry.input)) return `hand-over of an input that is not pending`
  if (entry.result.kind === 'accepted') {
    if (!draft.handed.includes(entry.input)) draft.handed = [...draft.handed, entry.input]
  } else {
    draft.pending = without(draft.pending, [entry.input])
    draft.handed = without(draft.handed, [entry.input])
  }
  return null
}

const goesOnWith = ({ goingOn }: Draft, initial: readonly InputId[]) =>
  goingOn !== undefined && initial.includes(goingOn.input) ? goingOn.loop : undefined

function applyRunStarted(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'run.started' }>,
  revision: WorkSnapshot['revision'],
): string | null {
  if (draft.tasks.some(task => task.kind === 'initialization'))
    return 'a Run started before every initialization item was ready'
  if (draft.run.kind === 'active') return 'a second Run started while one is unfinished'
  if (entry.initial.some(input => !draft.pending.includes(input)))
    return 'an initial input of the Run is not pending'
  if (draft.deferredInputs?.some(held => entry.initial.includes(held.input)))
    return 'an initial input of the Run is held back until a Run ends'
  if (draft.deferredInputs !== undefined)
    draft.deferredInputs = draft.deferredInputs.map(held =>
      held.run === null ? { ...held, run: entry.run } : held,
    )
  draft.run = {
    kind: 'active',
    run: entry.run,
    adoption: entry.adoption,
    initial: entry.initial,
    advance: null,
    ordinal: '0',
    execution: { execution: entry.execution, revision: null, evidence: null, readThrough: '0' },
    revision,
    loop: goesOnWith(draft, entry.initial) ?? loopSelection(draft),
  }
  draft.executions = [
    ...(draft.executions ?? []),
    { run: entry.run, execution: draft.run.execution, terminal: null },
  ]
  draft.idle = null
  delete draft.awaitingPerson
  delete draft.unanswered
  return null
}

function applyAttemptStarted(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'run.attempt-started' }>,
): string | null {
  if (draft.run.kind !== 'active' || draft.run.run !== entry.run)
    return 'an attempt started outside the active Run'
  if (draft.run.advance !== null) return 'an attempt started while one holds the advance'
  if (
    decimal(entry.ordinal, 'attempt.ordinal') !==
    decimal(draft.run.ordinal, 'attempt.ordinal') + 1n
  )
    return `attempt ordinal ${entry.ordinal} does not follow ${draft.run.ordinal}`
  draft.run = {
    ...draft.run,
    ordinal: entry.ordinal,
    advance: { run: entry.run, attempt: entry.attempt, instance: entry.instance },
  }
  return null
}

function applyAttemptReleased(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'run.attempt-released' }>,
): string | null {
  if (draft.run.kind !== 'active' || draft.run.run !== entry.run)
    return 'an attempt released outside the active Run'
  if (draft.run.advance === null || draft.run.advance.attempt !== entry.attempt)
    return 'the released attempt does not hold the advance'
  draft.run = { ...draft.run, advance: null }
  return null
}

function closedBy(
  entry: Extract<SessionEntry, { kind: 'run.terminal' }>,
): Pick<RunExecution, 'terminal' | 'uninterpretable'> {
  return entry.bounded?.kind === 'uninterpretable'
    ? { terminal: entry.terminal, uninterpretable: true }
    : { terminal: entry.terminal }
}

function consumesRequest(draft: Draft, carried: readonly string[], outcome: string): boolean {
  const asked = draft.compactionRequest
  const own = asked === undefined ? null : compactionInputId(draft.session, asked)
  return outcome === 'cancelled' || carried.every(input => input === own)
}

function applyRunTerminal(
  draft: Draft,
  entry: Extract<SessionEntry, { kind: 'run.terminal' }>,
): string | null {
  if (draft.run.kind !== 'active' || draft.run.run !== entry.terminal.run)
    return 'a terminal outside the active Run'
  if (draft.run.advance !== null) return 'a terminal while an attempt still holds the advance'
  if (hasUnansweredCalls(draft))
    return 'a terminal while a tool call of the Run has no tool message'
  const closed = closedBy(entry)
  draft.executions = (draft.executions ?? []).map(item =>
    item.run === entry.terminal.run ? { ...item, ...closed } : item,
  )
  const { initial } = draft.run
  const carried = [...initial, ...draft.handed]
  draft.run = { kind: 'terminal', terminal: entry.terminal }
  delete draft.takenBack
  if (consumesRequest(draft, carried, entry.terminal.outcome)) delete draft.compactionRequest
  if (draft.deferredInputs !== undefined) {
    const { run, outcome } = entry.terminal
    const waits =
      outcome === 'handed-off' || (outcome === 'failed' && draft.attendance !== 'unattended')
    draft.deferredInputs = draft.deferredInputs.flatMap(held => {
      if (!draft.pending.includes(held.input)) return []
      if (held.run !== run) return [held]
      return waits ? [{ ...held, run: null }] : []
    })
  }
  // No action of an ended Run starts any more: none holds a once authorization.
  draft.authorizations = retireOnce(draft.authorizations)
  draft.handed = []
  draft.taken = []
  draft.waiting = []
  draft.callWaits = []
  const { outcome } = entry.terminal
  const diagnostic = settleLeases(draft, outcome, { initial, carried })
  if (outcome !== 'handed-off' && draft.goingOn && !draft.pending.includes(draft.goingOn.input))
    delete draft.goingOn
  return diagnostic
}

function apply(
  draft: Draft,
  entry: SessionEntry,
  source: DurableEvidence,
  revision: WorkSnapshot['revision'],
): string | null {
  switch (entry.kind) {
    case 'session.todo-added':
    case 'session.todo-completed':
    case 'session.todo-removed':
      return applyTodo(draft, entry, revision)
    case 'session.created':
      return 'session.created after the first entry'
    case 'session.initialization-item':
      return applyInitializationItem(draft, entry)
    case 'session.adoption':
      return applyAdoption(draft, entry)
    case 'session.model-projected':
      return null
    case 'message.user':
    case 'message.assistant':
    case 'message.tool':
    case 'message.tool_internal':
    case 'message.system_reminder':
    case 'message.compaction':
    case 'message.delivered':
      return applyMessage(draft, entry)
    case 'intake.routed':
      return applyIntakeRouted(draft, entry)
    case 'intake.handed-over':
      return applyHandedOver(draft, entry)
    case 'run.started':
      return applyRunStarted(draft, entry, revision)
    case 'run.attempt-started':
      return applyAttemptStarted(draft, entry)
    case 'run.attempt-released':
      return applyAttemptReleased(draft, entry)
    case 'run.terminal':
      return applyRunTerminal(draft, entry)
    default:
      return applyExtended(draft, entry, source)
  }
}

function created(
  entry: Extract<SessionEntry, { kind: 'session.created' }>,
  batch: CommittedBatch,
  origin: DurableEvidence,
  interpreter: Adoption,
): Draft {
  const { creation } = entry
  return {
    session: entry.session,
    tenant: entry.tenant,
    revision: batch.revision,
    interpreter,
    source: batchEvidence(batch, entry.session),
    lifecycle: 'dormant',
    frozen: null,
    residents: [],
    definition: {
      name: entry.creation.definition.name,
      adopted: entry.initialAdoption.adopted,
    },
    execution: entry.creation.execution,
    declarations: origin,
    permissions: { revision: '0', assignments: [] },
    authorizations: EMPTY_AUTHORIZATIONS,
    revisions: { workspace: '0', declarations: '0' },
    run: { kind: 'none' },
    pending: [],
    handed: [],
    waiting: [],
    consumptions: [],
    callRegistrations: [],
    callWaits: [],
    workEntryIndex: { calls: [], controls: [] },
    controls: [],
    unresolved: [],
    creation,
    ...(entry.creation.relation === undefined ? {} : { relation: entry.creation.relation }),
    ...(entry.creation.attendance === undefined ? {} : { attendance: entry.creation.attendance }),
    ...(entry.tree === undefined ? {} : { tree: entry.tree }),
    initialization: {
      protocol: 1,
      createOperation: entry.operation,
      initialAdoption: entry.initialAdoption,
      input: entry.input,
      requirements: entry.requirements,
      plan: entry.plan,
      results: [],
      registrations: [],
    },
    tasks: entry.items.map(item => ({
      kind: 'initialization',
      ...item,
      originalOperation: entry.operation,
      state: 'pending',
      diagnostic: null,
    })),
    idle: null,
    executions: [],
    residentKeys: [],
    autoArchive: { kind: 'disabled' },
    contextScopes: [
      scopeBinding({ tenant: entry.tenant, session: entry.session }, entry.operation),
    ],
  }
}

function reduceBatch(
  held: WorkSnapshot | null,
  batch: CommittedBatch,
  reads?: SessionHistoryReads,
  lookup?: SettledCallLookup,
): ReduceResult {
  let previous = held
  if (batch.entries.length === 0) return quarantined(`batch ${batch.revision} has no entries`)
  try {
    for (const row of batch.entries) adoption(row.schema)
    if (previous !== null) adoption(previous.interpreter)
  } catch (error) {
    if (error instanceof InitializationInvalid)
      return quarantined('missing interpretation basis: absent or malformed version metadata')
    throw error
  }
  const firstSchema = batch.entries[0]?.schema
  if (batch.entries.some(row => !sameInitializationValue(row.schema, firstSchema)))
    return quarantined('missing interpretation basis: conflicting batch interpreter adoptions')
  const unsupported = batch.entries.find(entry => !readsSessionInterpreter(entry.schema))
  if (unsupported !== undefined)
    return quarantined(`unsupported interpreter adoption: ${JSON.stringify(unsupported.schema)}`)
  if (previous !== null && !readsSessionInterpreter(previous.interpreter))
    return quarantined(
      `unsupported snapshot interpreter adoption: ${JSON.stringify(previous.interpreter)}`,
    )
  if (previous !== null && batch.revision === previous.revision)
    return sameInitializationValue(previous.source, batchEvidence(batch, previous.session))
      ? { kind: 'reduced', snapshot: previous, settled: [], late: [] }
      : quarantined('the repeated batch contradicts the committed snapshot')
  if (
    previous !== null &&
    decimal(batch.revision, 'batch.revision') !==
      decimal(previous.revision, 'snapshot.revision') + 1n
  )
    return quarantined(`batch ${batch.revision} does not follow revision ${previous.revision}`)
  unique(batch.entries, entry => entry.id, 'batch.entries.id')
  const priorReferences =
    previous?.workEntryIndex === undefined
      ? []
      : [
          ...previous.workEntryIndex.calls.flatMap(call => [
            call.registered,
            ...(call.association === null ? [] : [call.association]),
            ...call.waits.map(wait => wait.entry),
          ]),
          ...previous.workEntryIndex.controls.flatMap(control => [
            control.intent,
            ...(control.progress === null ? [] : [control.progress]),
            ...control.selected.flatMap(item => [
              item.registered,
              item.waiting,
              ...(item.association === null ? [] : [item.association]),
            ]),
          ]),
        ]
  for (const row of batch.entries) {
    nonempty(row.id, 'entry.id')
    if (priorReferences.includes(row.id))
      invalidAt('entry.id', 'reused an original Session entry identity')
  }
  if (batch.entries.some(entry => entry.revision !== batch.revision))
    return quarantined(`batch ${batch.revision} holds an entry of another revision`)
  const decodedEntries: SessionEntry[] = []
  for (const decoded of decodeEntries(
    batch.entries,
    previous?.initialization?.initialAdoption ?? null,
  )) {
    if ('unknown' in decoded) return quarantined(`unknown entry kind ${decoded.unknown}`)
    if ('malformed' in decoded) return quarantined(decoded.malformed)
    decodedEntries.push(decoded.ok)
  }
  const lent = lentTo(held, decodedEntries, lookup)
  previous = withLent(previous, lent)
  let draft: Draft | null = previous === null ? null : { ...previous }
  const interpretationRuns =
    previous === null
      ? undefined
      : validateReplayHistory(previous, decodedEntries, batch.entries, reads)
  const initializationDiagnostic = validateInitializationBatch(previous, batch, decodedEntries)
  if (initializationDiagnostic !== null) return quarantined(initializationDiagnostic)
  for (const [index, row] of batch.entries.entries()) {
    const entry = decodedEntries[index]
    if (entry === undefined) return quarantined('missing decoded entry')
    if (draft === null) {
      if (entry.kind !== 'session.created' || index !== 0)
        return quarantined('the first batch does not begin with session.created')
      draft = created(entry, batch, row.origin.source, SESSION_INTERPRETER)
      continue
    }
    const source =
      entry.kind === 'call.bound'
        ? {
            owner: '@omne-harness/session-contract',
            record: row.id,
            revision: row.revision,
            digest: `sha256:${digestOf(row)}`,
          }
        : row.origin.source
    const before = { ...draft }
    validateInterpretationEntry(draft, entry, interpretationRuns?.get(row.id))
    const diagnostic =
      entry.kind === 'session.opened'
        ? applyOpened(draft, entry, row.id)
        : apply(draft, entry, source, batch.revision)
    if (diagnostic !== null) return quarantined(`${row.kind} at ${row.id}: ${diagnostic}`)
    if (RUN_LAYER_KINDS.has(entry.kind) && draft.run.kind === 'active')
      draft.run = { ...draft.run, revision: batch.revision }
    const workEntryIndex = projectWorkEntries(before, draft, entry, row)
    if (workEntryIndex !== undefined) draft.workEntryIndex = workEntryIndex
    requiredWorkEntries(draft)
    const initialization = initializationProjection(draft, entry, row, batch)
    if (initialization !== undefined) draft.initialization = initialization
  }
  if (draft === null) return quarantined('the batch created nothing')
  if (draft.workEntryIndex !== undefined)
    draft.workEntryIndex = {
      ...draft.workEntryIndex,
      controls: draft.workEntryIndex.controls.filter(item =>
        draft.controls.some(control => control.operation === item.operation && unsettled(control)),
      ),
    }
  const { settled, late } = settlementOf(draft, lent, lookup)
  pruneInputLists(draft)
  draft.interpreter = SESSION_INTERPRETER
  draft.revision = batch.revision
  draft.source = batchEvidence(batch, draft.session)
  draft.lifecycle = lifecycleOf(draft)
  const progressRows = decodedEntries.filter(
    (entry): entry is Extract<SessionEntry, { kind: 'entries.interpreted' }> =>
      entry.kind === 'entries.interpreted',
  )
  if (progressRows.length > 0) {
    const progress = advanceEntriesProgress(
      previous?.entriesProgress ?? [],
      progressRows,
      draft.source,
    )
    if (typeof progress === 'string') return quarantined(progress)
    draft.entriesProgress = progress
  }
  return { kind: 'reduced', snapshot: draft, settled, late }
}

function lentTo(
  held: WorkSnapshot | null,
  entries: readonly SessionEntry[],
  lookup: SettledCallLookup | undefined,
): readonly SessionCall[] {
  if (held === null || lookup === undefined) return []
  return lookup(callKeysIn(entries))
}

const withLent = (snapshot: WorkSnapshot | null, lent: readonly SessionCall[]) =>
  snapshot === null ? null : lendCalls(snapshot, lent)

// A call leaves only when someone keeps what left: the store behind `lookup`.
const settlementOf = (
  draft: Draft,
  lent: readonly SessionCall[],
  lookup: SettledCallLookup | undefined,
): CallSettlement => (lookup === undefined ? { settled: [], late: [] } : settleCalls(draft, lent))

/** The calls a batch names that the snapshot does not hold; null when the batch does not decode. */
export function batchCallKeys(
  previous: WorkSnapshot,
  batch: CommittedBatch,
): SessionCallKeys | null {
  const entries: SessionEntry[] = []
  for (const decoded of decodeEntries(
    batch.entries,
    previous.initialization?.initialAdoption ?? null,
  )) {
    if (!('ok' in decoded)) return null
    entries.push(decoded.ok)
  }
  return callKeysOutside(previous, callKeysIn(entries))
}

/** `lookup` answers the calls that left the snapshot. Without it no call leaves: nobody would keep it. */
export function reduce(
  previous: WorkSnapshot | null,
  batch: CommittedBatch,
  reads?: SessionHistoryReads,
  lookup?: SettledCallLookup,
): ReduceResult {
  try {
    return reduceBatch(previous, batch, reads, lookup)
  } catch (error) {
    if (
      error instanceof SessionValidationFailure ||
      error instanceof CallConflict ||
      error instanceof TypeError ||
      error instanceof RangeError
    )
      return quarantined(`malformed or inconsistent Session batch: ${error.message}`)
    throw error
  }
}
