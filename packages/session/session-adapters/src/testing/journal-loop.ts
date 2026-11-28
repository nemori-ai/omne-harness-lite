import {
  decodeLoopRecordEntry,
  extendLoopRecord,
  foldLoopRecord,
  LOOP_RECORD_SCHEMA,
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
  type Failure,
  type FailureCandidate,
  type FinishIntent,
  type InputBatch,
  type LoopJournalCommit,
  type LoopJournalOpen,
  type LoopOutcome,
  type LoopRecordEntry,
  type LoopRecordView,
  type StepId,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { FactBody } from '../journal/facts.ts'
import type { ExecutionView } from '../journal/view.ts'
import {
  completeResponsibility,
  eventFacts,
  handledFact,
  intendedFacts,
  newEffectsOf,
  responsibilityOf,
  type Responsibility,
} from './commit-steps.ts'
import { loopStep } from './execution-progress.ts'
import { copy, invalid, sameValue } from './journal-handoff-checks.ts'
import type { NewBindings } from './journal-receiving.ts'
import { openedBlobs, openedFacts } from './journal-open.ts'
import { revisionOf, semanticKey } from './journal-values.ts'
import { receiptIn } from './operation-answers.ts'
import type {
  Attempt,
  JointCommitKind,
  JournalRead,
  JournalWrite,
  LoopExecution,
  LoopProgress,
  MemoryExecution,
} from './journal.ts'

// The writer of a loop execution: it opens with the adoption, appends entries and reads them back.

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
  participation(kind: JointCommitKind): Attempt<CommandReceipt> | undefined
  participates(kind: JointCommitKind): boolean
  newBindings(execution: MemoryExecution, instance: Authority['instance']): NewBindings
  applyBindings(execution: MemoryExecution, bound: NewBindings): void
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
    entries.push(read.ok)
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

// A call to the outside is issued and given its effect in the same commit (AG-35), and only it.
function unpairedEffect(input: LoopJournalCommit<unknown>): Failure | undefined {
  const issued = input.append.flatMap(entry =>
    entry.kind === 'issued' && entry.target.kind !== 'finish' ? [entry.target.action] : [],
  )
  const intended = input.effects.map(effect => effect.action)
  return issued.length === intended.length && issued.every(action => intended.includes(action))
    ? undefined
    : invalid('effects', 'each issued call to the outside comes with its effect, and only it')
}

const conclusionOf = (outcome: LoopOutcome, cause: DurableEvidence): AgentConclusion =>
  outcome.kind === 'complete' ? { kind: 'complete' } : { kind: outcome.kind, cause }

const compacts = (caller: LoopJournalCommit<unknown>['caller']): boolean =>
  caller.kind === 'context-transition' ||
  ((caller.kind === 'custody' || caller.kind === 'processed') &&
    caller.result.producer.kind === 'compaction')

type Judged = Readonly<{
  execution: LoopExecution
  entries: readonly LoopRecordEntry[]
  extended: LoopRecordView
  takes: readonly Take[]
  added: readonly EffectIntent[]
  consumed: Extract<LoopJournalCommit<unknown>['caller'], { kind: 'processed' }> | null
  kept: Responsibility | null
}>

const refusal = (failure: Failure): Attempt<CommandReceipt> => ({
  kind: 'answer',
  value: fail(failure),
})

// Whether the commit stands where the execution is: its own events, its authority, its revision.
function standing<P>(
  hooks: LoopHooks<P>,
  input: LoopJournalCommit<P>,
  key: string,
  execution: LoopExecution,
): Attempt<CommandReceipt> | undefined {
  const allocated = input.events.find(
    body => (body.kind as string) === 'entry' || (body.kind as string) === 'ended',
  )
  if (allocated !== undefined)
    return refusal(invalid('events', `the Journal allocates the ${allocated.kind} event body`))
  const original = hooks.recognized<CommandReceipt>(input, key)
  if (original !== undefined) return { kind: 'answer', value: original }
  if (!hooks.holds(execution, input.authority)) return refusal({ kind: 'stale-advance' })
  if (execution.state.kind === 'ended') return refusal({ kind: 'terminal' })
  return input.expected === revisionOf(execution.revision)
    ? undefined
    : refusal({ kind: 'changed' })
}

function appendedOf<P>(
  execution: LoopExecution,
  input: LoopJournalCommit<P>,
): Outcome<Pick<Judged, 'entries' | 'extended' | 'takes' | 'added'>, Failure> {
  const entries = parsedEntries(input.append)
  if (!('ok' in entries)) return entries
  const extended = extendLoopRecord(execution.loop.view, entries.ok)
  if (!('ok' in extended))
    return fail(invalid('append', `entry ${extended.failure.at} breaks ${extended.failure.rule}`))
  const takes = takesOf(input)
  if (!('ok' in takes)) return takes
  const unpaired = unpairedEffect(input)
  if (unpaired !== undefined) return fail(unpaired)
  if (compacts(input.caller)) return fail(invalid('caller', 'a loop execution does not compact'))
  const added = newEffectsOf(execution, input.effects, input.operation)
  if (!('ok' in added)) return added
  return succeed({ entries: entries.ok, extended: extended.ok, takes: takes.ok, added: added.ok })
}

// The result the commit consumes: its responsibility, completed once; another completion conflicts.
function consumingOf<P>(
  execution: LoopExecution,
  input: LoopJournalCommit<P>,
): Outcome<Pick<Judged, 'consumed' | 'kept'>, Failure> {
  if (input.caller.kind !== 'processed') return succeed({ consumed: null, kept: null })
  const consumed = input.caller
  const held = responsibilityOf(execution, consumed)
  if (!('ok' in held)) return held
  const { completion } = held.ok.held
  return completion !== null && !sameValue(completion, consumed.completion)
    ? fail({ kind: 'conflict', operation: input.operation })
    : succeed({ consumed, kept: held.ok })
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
  const appended = appendedOf(execution, input)
  if (!('ok' in appended)) return { kind: 'answer', value: appended }
  const consuming = consumingOf(execution, input)
  if (!('ok' in consuming)) return { kind: 'answer', value: consuming }
  const refused = input.caller.kind === 'none' ? undefined : hooks.participation(input.caller.kind)
  return refused ?? { execution, ...appended.ok, ...consuming.ok }
}

function batched<P>(
  hooks: LoopHooks<P>,
  input: LoopJournalCommit<P>,
  key: string,
  judge: Judged,
): Attempt<CommandReceipt> {
  const { execution, consumed, kept } = judge
  const revision = execution.revision + 1
  const evidence = hooks.ownEvidence(execution.id, key, revision)
  const step = judge.takes.at(-1)?.step ?? execution.loop.step
  const brought = eventFacts(execution, input.events, {
    step,
    evidence,
    taken: taken => judge.takes.find(item => item.batch.id === taken.id)?.step ?? step,
    publishes: true,
  })
  const from = execution.loop.entries.length
  const facts: FactBody[] = [
    ...(consumed === null ? [] : [handledFact(consumed, consumed.completion, null)]),
    ...brought.facts,
    ...intendedFacts(judge.added, step),
    ...judge.entries.map((entry, at): FactBody => ({
      kind: 'loop.entry',
      index: from + at,
      entry,
    })),
  ]
  const finished = judge.extended.state.kind === 'finished' ? judge.extended.state.outcome : null
  const disposition = hooks.plannedReceipt(execution, input.operation, key).evidence
  const conclusion = finished === null ? null : conclusionOf(finished, evidence)
  if (conclusion !== null)
    facts.push({ kind: 'finish.ended', candidate: input.operation, conclusion, disposition })
  const bound = hooks.newBindings(
    { ...execution, effects: [...judge.added] },
    input.authority.instance,
  )
  return {
    kind: 'batch',
    facts: [...facts, ...bound.facts],
    blobs: [...brought.blobs, ...bound.blobs],
    kinds: input.caller.kind === 'none' ? [] : [input.caller.kind],
    derive: receiptIn,
    project: (_batch, folded) => {
      if (folded.revision !== revision)
        throw new TypeError('the loop batch reached another revision than it judged')
      const last = judge.takes.at(-1)
      execution.loop = {
        ...execution.loop,
        entries: [...execution.loop.entries, ...judge.entries],
        view: judge.extended,
        ...(last === undefined ? {} : { step: last.step, inputBatch: copy(last.batch) }),
      }
      if (consumed !== null && kept !== null)
        completeResponsibility(execution, consumed, kept, consumed.completion, revision)
      hooks.applyBindings(execution, bound)
      for (const effect of judge.added) {
        execution.effects.push(copy(effect))
        execution.finishing.effectOperations.set(effect.action, input.operation)
      }
      execution.revision = revision
      hooks.appendEvents(execution, input.events, evidence)
      if (conclusion !== null) ended(hooks, execution, conclusion, disposition)
    },
  }
}

function ended<P>(
  hooks: LoopHooks<P>,
  execution: MemoryExecution,
  conclusion: AgentConclusion,
  disposition: DurableEvidence,
): void {
  execution.state = { kind: 'ended', conclusion: copy(conclusion), disposition }
  for (const record of execution.handoffs)
    if (record.history.kind === 'pending') record.history = { kind: 'retained', disposition }
  hooks.appendEvents(
    execution,
    [{ kind: 'ended', conclusion: copy(conclusion), disposition }],
    disposition,
  )
}

function intent<P>(
  hooks: LoopHooks<P>,
  execution: LoopExecution,
): Outcome<FinishIntent | null, Failure> {
  const ended = hooks.viewOf(execution.id).finish.ended
  const finished = execution.loop.view.state
  if (ended === null || finished.kind !== 'finished') return succeed(null)
  if (ended.candidate === null) return fail(hooks.damaged('a loop execution ended by no operation'))
  const { outcome } = finished
  const failure: FailureCandidate | null =
    outcome.kind === 'fail'
      ? {
          kind: 'node-failed',
          node: `loop:${execution.loop.view.adoption.name}`,
          category: outcome.failure.category,
          failureKind: outcome.failure.failureKind,
          diagnostic: outcome.failure.diagnostic,
          step: null,
          at: outcome.failure.at,
          source: copy(ended.disposition),
        }
      : null
  return succeed({
    candidate: ended.candidate,
    conclusion: copy(ended.conclusion),
    inputWatermark: hooks.watermarkOf(execution),
    obligations: null,
    beforeTerminal: null,
    failure,
  })
}

export function createLoopJournal<P>(hooks: LoopHooks<P>) {
  const port: AgentLoopJournal<P> = {
    openLoop(input) {
      const key = semanticKey('openLoop', input)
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
        const loop: LoopProgress = {
          entries: [adopted],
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
            { kind: 'loop.entry', index: 0, entry: adopted },
          ],
          blobs: openedBlobs(originals),
          kinds: [],
          derive: hooks.derive,
          project: (batch, view) => {
            hooks.store(input, authority, view.revision, batch.pub, loop)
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
        entries: copy(execution.loop.entries),
        inputWatermark: hooks.watermarkOf(execution),
      })
    },
  }

  return { port, intent: (execution: LoopExecution) => intent(hooks, execution) }
}
