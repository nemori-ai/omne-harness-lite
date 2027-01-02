import { grownBy, lastingCopy } from '@omne-harness/canonical-json/record'
import {
  decodeLoopRecordEntry,
  extendLoopRecord,
  foldLoopRecord,
  LOOP_RECORD_SCHEMA,
  loopConclusion,
  type Access,
  type AgentConclusion,
  type AgentEventBody,
  type AgentExecutionId,
  type AgentLoopJournal,
  type Authority,
  type CommandReceipt,
  type DurableEvidence,
  type EffectIntent,
  type ExecutionMutation,
  type ExecutionState,
  type Failure,
  type InputBatch,
  type LoopJournalCommit,
  type LoopJournalOpen,
  type LoopRecordEntry,
  type LoopRecordView,
  type PendingCall,
  type StepId,
  type LoopFinalStanding,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { RunFailure } from '@omne-harness/session-contract'
import {
  refOf,
  unassociatedEvent,
  voidedEvent,
  type FactBody,
  type FactOf,
} from '../journal/facts.ts'
import { blobOf } from '../journal/decide.ts'
import { canonical } from './canonical.ts'
import type { ExecutionView } from '../journal/view.ts'
import { eventFacts, intendedFacts } from './commit-steps.ts'
import { loopStep } from './execution-progress.ts'
import { copy, invalid } from './journal-handoff-checks.ts'
import type { NewBindings } from './binding-targets.ts'
import { storedLoopEntry } from '../journal/loop-entries.ts'
import { openedBlobs, openedFacts } from './journal-open.ts'
import { openLoopKey, revisionOf, semanticKey } from './journal-values.ts'
import { checkedHandoff, pendingHandoff, type Landing } from './journal-loop-handoff.ts'
import { compactionClose, type CompactionClose } from './journal-loop-compaction.ts'
import type { Stored } from './material-table.ts'
import { receiptIn } from './operation-answers.ts'
import type { AdmissionScope } from './reply-admissions.ts'
import type {
  Attempt,
  JointCommitKind,
  JournalRead,
  JournalWrite,
  LoopExecution,
  MemoryExecution,
} from './journal.ts'
import type { LoopProgress } from './execution-progress.ts'

type Opened = Readonly<{ receipt: CommandReceipt; authority: Authority }>

export type LoopHooks<P> = Readonly<{
  write<R>(
    method: JournalWrite,
    input: ExecutionMutation<P>,
    key: string,
    prepare: () => Attempt<R>,
    beforeRecognition?: () => Failure | undefined,
  ): Promise<Outcome<R, Failure>>
  admit(
    input: LoopJournalOpen<P>,
    key: string,
  ): Readonly<{ answer: Attempt<Opened> }> | Readonly<{ authority: Authority }>
  derive: Extract<Attempt<Opened>, { kind: 'batch' }>['derive']
  store(
    input: LoopJournalOpen<P>,
    authority: Authority,
    revision: number,
    serial: number,
    loop: LoopProgress,
  ): MemoryExecution
  owned(
    input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
    action: string,
  ): Outcome<LoopExecution, Failure>
  recognized<R>(input: ExecutionMutation<P>, key: string): Outcome<R, Failure> | undefined
  holds(execution: MemoryExecution, authority: Authority): boolean
  readFault(method: JournalRead): Outcome<never, Failure> | undefined
  ownEvidence(execution: AgentExecutionId, key: string, revision: number): DurableEvidence
  plannedReceipt(
    execution: MemoryExecution,
    operation: ExecutionMutation<P>['operation'],
    key: string,
  ): CommandReceipt
  appendEvents(
    execution: MemoryExecution,
    events: readonly AgentEventBody[],
    cause: DurableEvidence,
  ): void
  watermarkOf(execution: MemoryExecution): DurableEvidence
  admissionScope(execution: MemoryExecution): AdmissionScope
  standingOf(execution: MemoryExecution): Readonly<{
    history: DurableEvidence
    executionAttachment: Authority | null
  }>
  participation(kind: JointCommitKind): Attempt<CommandReceipt> | undefined
  participates(kind: JointCommitKind): boolean
  receiving: Readonly<{
    newBindings(execution: LoopExecution, instance: Authority['instance']): NewBindings
    applyBindings(execution: MemoryExecution, bound: NewBindings): void
  }>
  retained(received: DurableEvidence): Stored | undefined
  viewOf(execution: AgentExecutionId): ExecutionView
  damaged(diagnostic: string): Failure
}>

type Take = Readonly<{ step: StepId; batch: InputBatch }>

// Entries come from Agent: each is read by the rules the record keeps them by, or none is written.
function parsedEntries(append: readonly unknown[]): Outcome<readonly LoopRecordEntry[], Failure> {
  const entries: LoopRecordEntry[] = []
  for (const [at, value] of append.entries()) {
    const read = decodeLoopRecordEntry(value)
    if (!('ok' in read)) return fail(invalid('append', `entry ${at}: ${read.failure}`))
    entries.push(lastingCopy(read.ok))
  }
  return succeed(entries)
}

// Every batch a loop takes comes with its input-taken event: Session delivers by the event.
function takesOf(input: LoopJournalCommit<unknown>): Outcome<readonly Take[], Failure> {
  const events = input.events.flatMap(body => (body.kind === 'input-taken' ? [body.batch] : []))
  const takes = input.append.flatMap(entry => (entry.kind === 'taken' ? [entry] : []))
  if (events.length !== takes.length)
    return fail(invalid('events', 'each taken entry needs its input-taken event'))
  const paired: Take[] = []
  for (const entry of takes) {
    const batch = events.find(item => item.id === entry.batch)
    if (batch === undefined)
      return fail(invalid('events', `no input-taken event for the batch of call ${entry.call}`))
    paired.push({ step: loopStep(entry.call), batch })
  }
  return succeed(paired)
}

// A call to the outside or an action of a batch goes out with its effect in one commit (AG-35); a compaction has none.
function unpairedEffect(
  input: LoopJournalCommit<unknown>,
  added: readonly EffectIntent[],
): Failure | undefined {
  const issued = input.append.flatMap(entry => {
    if (entry.kind === 'sent') return [entry.action]
    const outside =
      entry.kind === 'issued' && entry.target.kind !== 'finish' && entry.target.kind !== 'compact'
    return outside ? [entry.target.action] : []
  })
  const intended = added.map(effect => effect.action)
  return issued.length === intended.length && issued.every(action => intended.includes(action))
    ? undefined
    : invalid('effects', 'each issued call to the outside comes with its effect, and only it')
}

type Effects = Readonly<{
  added: readonly EffectIntent[]
  accepted: readonly EffectIntent[]
  released: readonly EffectIntent[]
  unbound: readonly FactOf<'target.unbound'>[]
}>

const unassociated = (pending: PendingCall): PendingCall => {
  if (pending.kind !== 'tool' || pending.association !== 'associated') return pending
  const { reference: _reference, acceptance: _acceptance, ...rest } = pending
  return { ...rest, association: 'intent' }
}

// The reference Tool answered it never took, when the effect is the known one with that association taken back.
function takenBack(known: EffectIntent, effect: EffectIntent): string | null {
  const { pending } = known
  if (pending.kind !== 'tool' || pending.association !== 'associated') return null
  const intent = { ...known, pending: unassociated(pending) }
  return semanticKey('effect', effect) === semanticKey('effect', intent)
    ? String(pending.reference)
    : null
}

// An effect is new, one the execution knows, one it knows that Tool has now accepted, or one whose association is taken back.
function effectsOf(
  execution: LoopExecution,
  effects: readonly EffectIntent[],
  operation: LoopJournalCommit<unknown>['operation'],
  basis: DurableEvidence,
): Outcome<Effects, Failure> {
  const added: EffectIntent[] = []
  const accepted: EffectIntent[] = []
  const released: EffectIntent[] = []
  const unbound: FactOf<'target.unbound'>[] = []
  for (const effect of effects) {
    const known = execution.effects.find(existing => existing.action === effect.action)
    if (known === undefined) added.push(effect)
    else if (semanticKey('effect', known) === semanticKey('effect', effect)) continue
    else if (
      known.pending.kind === 'tool' &&
      known.pending.association === 'intent' &&
      semanticKey('effect', known) ===
        semanticKey('effect', { ...effect, pending: unassociated(effect.pending) })
    )
      accepted.push(effect)
    else {
      const reference = takenBack(known, effect)
      if (reference === null) return fail({ kind: 'conflict', operation })
      const { consumption } = known.pending
      released.push(effect)
      unbound.push({ kind: 'target.unbound', reference, consumption, basis })
    }
  }
  return succeed({ added, accepted, released, unbound })
}

type Judged = Readonly<{
  execution: LoopExecution
  landing: Landing
  closing: CompactionClose | null
  entries: readonly LoopRecordEntry[]
  extended: LoopRecordView
  takes: readonly Take[]
  added: readonly EffectIntent[]
  accepted: readonly EffectIntent[]
  released: readonly EffectIntent[]
  unbound: readonly FactOf<'target.unbound'>[]
}>

const refusal = (failure: Failure): Attempt<CommandReceipt> => ({
  kind: 'answer',
  value: fail(failure),
})

function recognised(execution: LoopExecution, effect: EffectIntent): boolean {
  const known = execution.effects.find(existing => existing.action === effect.action)
  if (known !== undefined && takenBack(known, effect) !== null) return true
  return (
    known?.pending.kind === 'tool' &&
    known.pending.association === 'intent' &&
    effect.pending.kind === 'tool' &&
    effect.pending.association === 'associated' &&
    semanticKey('effect', known) ===
      semanticKey('effect', { ...effect, pending: unassociated(effect.pending) })
  )
}

type Settling = Readonly<{
  cancels: ReadonlySet<string>
  calls: LoopExecution['loop']['view']['calls']
}>
type Settles = {
  readonly [K in LoopRecordEntry['kind']]:
    | false
    | ((entry: Extract<LoopRecordEntry, { kind: K }>, at: Settling) => boolean)
}

// Once a cancel stands, a drive without the attachment lands only the facts that settle it; every kind answers here.
const SETTLES_CANCEL: Settles = {
  cancelled: (entry, { cancels }) => cancels.has(entry.control),
  custody: entry => entry.why === 'cancel',
  'card-closed': entry => entry.why === 'cancelled',
  finished: entry => entry.outcome.kind === 'cancelled',
  slot: entry => entry.slot.kind === 'refused',
  fed: (entry, { calls }) => {
    const call = calls[entry.call - 1]
    const outside = call?.kind === 'issued' && call.target.kind !== 'finish'
    return entry.answer.kind === 'inline' && outside
  },
  voided: entry => entry.again === null,
  'live-ended': () => true,
  stopping: () => true,
  adopted: false,
  taken: false,
  asked: false,
  issued: false,
  blocked: false,
  'pass-opened': false,
  member: false,
  withdrawing: false,
  'agent-pass': false,
  'agent-member': false,
  'agent-passed': false,
  reminded: false,
  'truncation-reminded': false,
  'again-reminded': false,
  judged: false,
  'nested-asked': false,
  'nested-judged': false,
  'member-asked': false,
  sent: false,
  said: false,
  'card-opened': false,
  'card-presented': false,
  'card-answered': false,
  'compaction-needed': false,
  compacting: false,
  compacted: false,
}

const SETTLING_EVENTS: {
  readonly [K in AgentEventBody['kind']]:
    | false
    | ((body: Extract<AgentEventBody, { kind: K }>, told: ReadonlySet<number>) => boolean)
} = {
  waiting: () => true,
  'call-recorded': (body, told) => told.has(body.call),
  'input-taken': false,
  message: false,
  producer: false,
  entry: false,
  control: false,
  ended: false,
  voided: false,
  unassociated: false,
}

export function settlingEvents(
  input: Pick<LoopJournalCommit<unknown>, 'append' | 'events'>,
): boolean {
  const told = new Set(
    input.append.flatMap(entry =>
      entry.kind === 'fed' || entry.kind === 'stopping' ? [entry.call] : [],
    ),
  )
  return input.events.every(body => {
    const settles = SETTLING_EVENTS[body.kind] as
      | false
      | ((body: AgentEventBody, told: ReadonlySet<number>) => boolean)
    return settles !== false && settles(body, told)
  })
}

function closesCancel<P>(execution: LoopExecution, input: LoopJournalCommit<P>): boolean {
  const cancels = new Set(
    execution.controls.flatMap(control =>
      control.command.kind === 'cancel' ? [control.operation] : [],
    ),
  )
  if (cancels.size === 0 || input.caller.kind !== 'none') return false
  if (!settlingEvents(input)) return false
  if (!input.effects.every(effect => recognised(execution, effect))) return false
  if (input.append.length === 0) return input.effects.length > 0
  const at: Settling = { cancels, calls: execution.loop.view.calls }
  return input.append.every(entry => {
    const settles = SETTLES_CANCEL[entry.kind] as
      | false
      | ((entry: LoopRecordEntry, at: Settling) => boolean)
    return settles !== false && settles(entry, at)
  })
}

function observesEnd<P>(input: LoopJournalCommit<P>): boolean {
  if (input.append.length === 0 || input.events.length > 0 || input.effects.length > 0) return false
  return (
    input.caller.kind === 'none' &&
    input.append.every(
      entry =>
        (entry.kind === 'agent-member' || entry.kind === 'agent-passed') &&
        entry.point === 'after_terminal',
    )
  )
}

const observationId = (call: number): string =>
  canonical(['terminal-observation', `${call}/after_terminal`])

// Whether the commit stands: its own events, its authority or else only what closes a cancel out (Agent SPEC「取消与责任」), its revision.
function standing<P>(
  hooks: LoopHooks<P>,
  input: LoopJournalCommit<P>,
  key: string,
  execution: LoopExecution,
): Attempt<CommandReceipt> | undefined {
  const allocated = input.events.find(body =>
    ['entry', 'ended', 'voided', 'unassociated'].includes(body.kind),
  )
  if (allocated !== undefined)
    return refusal(invalid('events', `the Journal allocates the ${allocated.kind} event body`))
  const original = hooks.recognized<CommandReceipt>(input, key)
  if (original !== undefined) return { kind: 'answer', value: original }
  const observes = observesEnd(input)
  if (!hooks.holds(execution, input.authority) && !closesCancel(execution, input) && !observes)
    return refusal({ kind: 'stale-advance' })
  if (execution.state.kind === 'ended' && !observes) return refusal({ kind: 'terminal' })
  return observes || input.expected === revisionOf(execution.revision)
    ? undefined
    : refusal({ kind: 'changed' })
}

function strayRelease(execution: LoopExecution, entry: LoopRecordEntry): boolean {
  if (entry.kind !== 'card-closed' || entry.why !== 'released') return false
  return !execution.handoffs.some(
    ({ handoff }) =>
      handoff.kind === 'input' &&
      handoff.entry === entry.control &&
      execution.inputs.some(each => each.id === handoff.input && each.priority === 'urgent'),
  )
}

function appendedOf<P>(
  execution: LoopExecution,
  input: LoopJournalCommit<P>,
  basis: DurableEvidence,
): Outcome<
  Pick<Judged, 'entries' | 'extended' | 'takes' | 'added' | 'accepted' | 'released' | 'unbound'>,
  Failure
> {
  const entries = parsedEntries(input.append)
  if (!('ok' in entries)) return entries
  const extended = extendLoopRecord(execution.loop.view, entries.ok)
  if (!('ok' in extended))
    return fail(invalid('append', `entry ${extended.failure.at} breaks ${extended.failure.rule}`))
  if (entries.ok.some(entry => strayRelease(execution, entry)))
    return fail(invalid('append', 'a card is released only for an urgent input of the execution'))
  const takes = takesOf(input)
  if (!('ok' in takes)) return takes
  const effects = effectsOf(execution, input.effects, input.operation, basis)
  if (!('ok' in effects)) return effects
  const unpaired = unpairedEffect(input, effects.ok.added)
  if (unpaired !== undefined) return fail(unpaired)
  const completes = input.caller.kind === 'processed'
  const prepares = input.handoff?.kind === 'prepare'
  const { accepted, unbound } = effects.ok
  if (entries.ok.length === 0 && accepted.length + unbound.length === 0 && !completes && !prepares)
    return fail(
      invalid(
        'append',
        'a commit appends entries, records that Tool accepted or never took a call, processes a result or prepares a handoff',
      ),
    )
  return succeed({ entries: entries.ok, extended: extended.ok, takes: takes.ok, ...effects.ok })
}

function judged<P>(
  hooks: LoopHooks<P>,
  input: LoopJournalCommit<P>,
  key: string,
): Judged | Attempt<CommandReceipt> {
  const found = hooks.owned(input, 'appendLoop')
  if ('failure' in found) return { kind: 'answer', value: found }
  const execution = found.ok
  const stands = standing(hooks, input, key, execution)
  if (stands !== undefined) return stands
  const basis = hooks.ownEvidence(execution.id, key, execution.revision + 1)
  const appended = appendedOf(execution, input, basis)
  if (!('ok' in appended)) return { kind: 'answer', value: appended }
  const landing = checkedHandoff(execution, input)
  if (!('ok' in landing)) return { kind: 'answer', value: landing }
  const closing = compactionClose(execution, input, appended.ok.extended, hooks.retained)
  if (!('ok' in closing)) return { kind: 'answer', value: closing }
  const refused = input.caller.kind === 'none' ? undefined : hooks.participation(input.caller.kind)
  return refused ?? { execution, landing: landing.ok, closing: closing.ok, ...appended.ok }
}

function voidsOf(
  execution: LoopExecution,
  entries: readonly LoopRecordEntry[],
  step: StepId,
): FactOf<'intent.voided'>[] {
  return entries.flatMap((entry): FactOf<'intent.voided'>[] => {
    if (entry.kind !== 'voided') return []
    const effect = execution.effects.find(item => item.action === entry.action)
    if (effect === undefined) throw new TypeError(`the voided call ${entry.call} has no effect`)
    const { action, cause } = entry
    const basis = copy(entry.basis)
    const { consumption } = effect.pending
    if (effect.pending.kind === 'tool') {
      if (cause !== 'not-accepted') throw new TypeError(`a tool intent is not voided as ${cause}`)
      return [{ kind: 'intent.voided', intent: 'tool', step, action, consumption, cause, basis }]
    }
    const { reference } = effect.pending
    const attempt = execution.loop.view.voided.filter(
      item => item.call === entry.call && item.cause === 'not-accepted',
    ).length
    const voided = { step, attempt, action, reference, consumption, cause, basis }
    return [{ kind: 'intent.voided', intent: 'model', ...voided }]
  })
}

function adoptedOf<P>(
  execution: LoopExecution,
  input: LoopJournalCommit<P>,
  step: StepId,
): Readonly<{ facts: FactBody[]; blobs: ReturnType<typeof blobOf>[] }> {
  const { adopted } = input
  const issued = input.append.find(
    entry => entry.kind === 'issued' && entry.target.kind === 'model',
  )
  if (adopted === undefined || issued?.kind !== 'issued') return { facts: [], blobs: [] }
  const { request } = adopted
  const attempt = execution.loop.view.voided.filter(
    item => item.call === issued.call && item.cause === 'not-accepted',
  ).length
  const fact: FactBody = {
    kind: 'request.adopted',
    step,
    attempt,
    reference: request.reference,
    fixed: copy(request.fixed),
    schema: copy(request.schema),
    record: refOf(request.record),
    coverage: adopted.coverage === null ? null : copy(adopted.coverage),
  }
  return { facts: [fact], blobs: [blobOf(request.record)] }
}

function batched<P>(
  hooks: LoopHooks<P>,
  input: LoopJournalCommit<P>,
  key: string,
  judge: Judged,
): Attempt<CommandReceipt> {
  const { execution } = judge
  const revision = execution.revision + 1
  const evidence = hooks.ownEvidence(execution.id, key, revision)
  const step = judge.takes.at(-1)?.step ?? execution.loop.step
  const handed = judge.landing(revision, evidence, hooks.admissionScope(execution))
  const { closing } = judge
  const completion = closing?.completion ?? evidence
  const brought = eventFacts(execution, input.events, {
    step,
    evidence,
    taken: taken => judge.takes.find(item => item.batch.id === taken.id)?.step ?? step,
    publishes: handed.publishes,
  })
  const from = execution.loop.entries.length
  const stored = judge.entries.map(storedLoopEntry)
  const adopted = adoptedOf(execution, input, step)
  const voids = voidsOf(execution, judge.entries, step)
  const facts: FactBody[] = [
    ...brought.facts,
    ...handed.facts,
    ...(closing?.facts(completion) ?? []),
    ...intendedFacts(judge.added, step),
    ...voids,
    ...judge.unbound,
    ...adopted.facts,
    ...stored.map((item, at): FactBody => ({
      kind: 'loop.entry',
      index: from + at,
      entry: item.entry,
      values: item.values,
    })),
  ]
  for (const entry of judge.entries)
    if (
      (entry.kind === 'agent-pass' || entry.kind === 'agent-passed') &&
      entry.point === 'after_terminal'
    )
      facts.push({
        kind: 'finish.obligation',
        id: observationId(entry.call),
        category: 'terminal-observation',
        item: null,
        settled: entry.kind === 'agent-passed',
      })
  const finished = judge.entries.find(entry => entry.kind === 'finished')?.outcome ?? null
  const disposition = hooks.plannedReceipt(execution, input.operation, key).evidence
  const conclusion = finished === null ? null : loopConclusion(finished, evidence)
  if (conclusion !== null)
    facts.push({ kind: 'finish.ended', candidate: input.operation, conclusion, disposition })
  const bound = hooks.receiving.newBindings(
    { ...execution, effects: [...judge.added, ...judge.accepted] },
    input.authority.instance,
  )
  return {
    kind: 'batch',
    facts: [...facts, ...bound.facts],
    blobs: [
      ...adopted.blobs,
      ...brought.blobs,
      ...handed.blobs,
      ...bound.blobs,
      ...stored.flatMap(item => item.blobs),
    ],
    kinds: input.caller.kind === 'none' ? [] : (closing?.kinds ?? [input.caller.kind]),
    derive: receiptIn,
    project: (_batch, folded) => {
      if (folded.revision !== revision)
        throw new TypeError('the loop batch reached another revision than it judged')
      const last = judge.takes.at(-1)
      execution.loop = {
        ...execution.loop,
        entries: grownBy(execution.loop.entries, judge.entries),
        revisions: [...execution.loop.revisions, ...judge.entries.map(() => revision)],
        view: judge.extended,
        ...(last === undefined ? {} : { step: last.step, inputBatch: copy(last.batch) }),
      }
      const released = judge.unbound.map(item => item.reference)
      hooks.receiving.applyBindings(execution, { ...bound, released })
      for (const entry of judge.entries) {
        if (entry.kind !== 'voided') continue
        execution.effects = execution.effects.filter(effect => effect.action !== entry.action)
        execution.effectOperations.delete(entry.action)
      }
      for (const effect of judge.added) {
        execution.effects.push(copy(effect))
        execution.effectOperations.set(effect.action, input.operation)
      }
      for (const effect of [...judge.accepted, ...judge.released]) {
        const at = execution.effects.findIndex(existing => existing.action === effect.action)
        execution.effects[at] = copy(effect)
      }
      handed.apply(revision)
      closing?.apply(revision, completion)
      execution.revision = revision
      const allocated = [...voids.map(voidedEvent), ...judge.unbound.map(unassociatedEvent)]
      hooks.appendEvents(execution, [...input.events, ...allocated], evidence)
      if (conclusion !== null) endExecution(hooks.appendEvents, execution, conclusion, disposition)
    },
  }
}

export function endExecution<P>(
  appendEvents: LoopHooks<P>['appendEvents'],
  execution: MemoryExecution,
  conclusion: AgentConclusion,
  disposition: DurableEvidence,
): void {
  execution.state = { kind: 'ended', conclusion: copy(conclusion), disposition }
  for (const record of execution.handoffs)
    if (record.history.kind === 'pending') record.history = { kind: 'retained', disposition }
  appendEvents(
    execution,
    [{ kind: 'ended', conclusion: copy(conclusion), disposition }],
    disposition,
  )
}

const failureOf = (loop: LoopExecution['loop']) => {
  const finished = loop.view.state
  return finished.kind === 'finished' && finished.outcome.kind === 'fail'
    ? finished.outcome.failure
    : null
}

const adoptedLoop = (pin: LoopExecution['loop']['view']['adoption']) =>
  'digest' in pin ? pin.digest : pin.name

export function loopStandingOf(loop: LoopExecution['loop']): LoopFinalStanding | null {
  const { state } = loop.view
  return state.kind === 'finished' ? state.standing : null
}

export function loopRunFailureOf(loop: LoopExecution['loop']): RunFailure | null {
  const failure = failureOf(loop)
  if (failure === null) return null
  switch (failure.kind) {
    case 'node-failed':
      return {
        kind: failure.kind,
        node: failure.node ?? `loop:${adoptedLoop(loop.view.adoption)}`,
        category: failure.category,
        failureKind: failure.failureKind,
        ...(failure.diagnostic === '' ? {} : { diagnostic: failure.diagnostic }),
      }
    case 'no-reply': {
      const { fault } = failure
      return {
        kind: failure.kind,
        cause: fault?.cause ?? null,
        upstreamStatus: fault?.upstreamStatus ?? null,
        diagnostic: fault?.diagnostic ?? null,
        ...(fault?.throttled === true ? { throttled: true as const } : {}),
      }
    }
    case 'request-rejected':
      return {
        kind: failure.kind,
        field: failure.field,
        reason: failure.reason,
        diagnostic: failure.diagnostic,
      }
    case 'cannot-fit':
      return { kind: failure.kind, reason: failure.reason }
    case 'model-refused':
      return { kind: failure.kind, failure: failure.failure }
    default:
      return { kind: failure.kind }
  }
}

const stateOf = (execution: LoopExecution): ExecutionState => copy(execution.state)

export function createLoopJournal<P>(hooks: LoopHooks<P>) {
  const port: AgentLoopJournal<P> = {
    openLoop(input) {
      const key = openLoopKey(input)
      const { originals, runtime } = input
      return hooks.write('openLoop', input, key, () => {
        const admitted = hooks.admit(input, key)
        if ('answer' in admitted) return admitted.answer
        const { authority } = admitted
        const read = decodeLoopRecordEntry({ kind: 'adopted', adoption: input.adoption })
        if (!('ok' in read))
          return { kind: 'answer', value: fail(invalid('adoption', read.failure)) }
        const adopted = read.ok
        const folded = foldLoopRecord([adopted])
        if (!('ok' in folded))
          return { kind: 'answer', value: fail(invalid('adoption', folded.failure.rule)) }
        const loop: Omit<LoopProgress, 'revisions'> = {
          entries: [lastingCopy(adopted)],
          view: folded.ok,
          definition: copy(runtime.definition),
          step: loopStep(0),
          inputBatch: null,
        }
        return {
          kind: 'batch',
          facts: [
            {
              kind: 'exec.opened',
              definition: runtime.definition,
              schema: LOOP_RECORD_SCHEMA,
              instance: runtime.instance,
              scope: runtime.scope,
              coordination: 'coordinated',
            },
            { kind: 'exec.attached', authority, grant: runtime.grant, basis: { kind: 'open' } },
            ...openedFacts(originals),
            { kind: 'loop.entry', index: 0, entry: adopted, values: null },
          ],
          blobs: openedBlobs(originals),
          kinds: [],
          derive: hooks.derive,
          project: (batch, view) => {
            const kept = { ...loop, revisions: [view.revision] }
            hooks.store(input, authority, view.revision, batch.pub, kept)
          },
        }
      })
    },

    appendLoop(input) {
      const key = semanticKey('appendLoop', input)
      const prepare = (): Attempt<CommandReceipt> => {
        const judge = judged(hooks, input, key)
        return 'kind' in judge ? judge : batched(hooks, input, key, judge)
      }
      const beforeRecognition = (): Failure | undefined =>
        input.caller.kind !== 'none' && !hooks.participates(input.caller.kind)
          ? { kind: 'unsupported' }
          : undefined
      return hooks.write('appendLoop', input, key, prepare, beforeRecognition)
    },

    async loadLoop(input) {
      const fault = hooks.readFault('loadLoop')
      if (fault !== undefined) return fault
      const found = hooks.owned(input, 'loadLoop')
      if ('failure' in found) return found
      const execution = found.ok
      return succeed({
        revision: revisionOf(execution.revision),
        entries: Object.freeze(execution.loop.entries),
        inputWatermark: hooks.watermarkOf(execution),
        effects: copy(execution.effects),
        ...hooks.standingOf(execution),
        lastAttachment: execution.attachments.at(-1)!.authority,
        state: stateOf(execution),
        definition: copy(execution.loop.definition),
        inputBatch: copy(execution.loop.inputBatch),
        controls: copy(execution.controls),
        handoff: pendingHandoff(execution),
      })
    },
  }

  return { port }
}
