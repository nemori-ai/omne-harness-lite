import type { ContentBlock } from '@omne-harness/content-block'
import {
  compactionDisposition,
  type CompactionEnding,
  type CompactionOutcome,
  type CompactionResultIdentity,
  type CompactionSource,
  type CompactionState,
  type CompactionTaskRef,
  type Failure,
  type LoopCompaction,
  type LoopFailureCause,
  type LoopIssueTarget,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PreparedCompactionCommit,
  type ProducedResult,
  type UnadoptedCompaction,
} from '@omne-harness/agent-contract'
import type { Message } from '@omne-harness/message'
import { canonical } from '../canonical.ts'
import {
  beginCompaction,
  cancelCompaction,
  withdrawCompaction,
  invalidCompaction,
  receiveCompaction,
} from '../compaction-task.ts'
import { agentEvidence } from '../identities.ts'
import type { AskedEntry, Commit, LoopDrive, Step } from './drive.ts'
import { isSaid } from './message-steps.ts'

// compact(): one task for the preparation the model call before it saved. Its result is taken back, judged for the
// request, and adopted through message admission in the commit that answers the call; else the call fails.

type Compact = AskedEntry & Readonly<{ target: Extract<LoopIssueTarget, { kind: 'compact' }> }>

export class CompactSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  /** The task this drive waits for, and the one whose end it asked to be told of. */
  private awaited: CompactionTaskRef | null = null
  private told: string | null = null

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async issue(read: LoopRecordRead, view: LoopRecordView, asked: Compact): Promise<Step> {
    const { call, target } = asked
    const needed = view.compactions.at(-1)
    if (
      needed === undefined ||
      needed.compact !== null ||
      lastAnswered(view, call) !== needed.call
    ) {
      const text = 'there is no request that needs compaction'
      return this.host.commit(read, call, 'refused', {
        append: [
          { kind: 'blocked', call, target, by: 'preparation', reason: text },
          {
            kind: 'fed',
            call,
            answer: { kind: 'inline', value: { ok: false, blocked: 'preparation', text } },
          },
        ],
      })
    }
    // The input is frozen and the task named before the call goes out: its result is received under that task.
    const { task, consumption, consumer } = this.state(needed)
    return this.host.commit(read, call, 'issue', {
      append: [
        { kind: 'issued', call, target },
        { kind: 'compacting', call, task: { task, consumption, consumer } },
      ],
    })
  }

  async settle(read: LoopRecordRead, view: LoopRecordView, call: number): Promise<Step> {
    const compaction = compactionOf(view, call)
    const task = this.state(compaction)
    const { deps } = this.host
    this.awaited = null
    // The message of a transition already judged is on its way into the history: it is not judged again.
    const open = read.handoff?.source
    if (open?.kind === 'context-transition' && open.transition.task.task === task.task.task) {
      const { transition } = open
      return this.adopt(
        read,
        call,
        transition,
        transition.message,
        compaction.preparation.calledFor,
      )
    }
    const received = await receiveCompaction(deps, {
      ...this.host.at(),
      state: task,
      preparation: compaction.preparation.id,
    })
    if ('failure' in received) return this.host.unless(received.failure)
    if (received.ok.kind === 'pending') return this.awaits(task)
    if (received.ok.kind === 'away') return this.away(compaction, task, received.ok.failure)
    // Taking the result over moved the record: what follows is judged against what it says now.
    if (received.ok.fresh) return 'progress'
    const consumed = { result: produced(task, received.ok.result), consumption: task.consumption }
    const { outcome } = received.ok
    const { calledFor } = compaction.preparation
    if (outcome.kind === 'handoff-advised')
      return this.handOff(read, call, compaction, consumed, outcome)
    if (outcome.kind !== 'completed')
      return this.ended(read, call, consumed, {
        calledFor,
        ending: endingOf(outcome, calledFor),
        cause: unfinished(outcome),
        diagnostic: `the compaction ${outcome.kind}: ${causeOf(outcome)}`,
      })
    const assessed = await deps.requests.assessCompaction({
      ...this.host.access,
      advance: this.host.authority,
      original: compaction.preparation,
      task: task.task,
      consumption: task.consumption,
      result: received.ok.result,
      received: received.ok.received,
      message: outcome.message,
    })
    if ('failure' in assessed) return this.host.unless(assessed.failure)
    if (assessed.ok.kind === 'cannot-fit') {
      const reason = `cannot fit (after-compaction): ${assessed.ok.diagnostic}`
      const caller = this.processed(call, consumed, { ending: 'cannot-fit', calledFor, reason })
      const cause = { kind: 'cannot-fit', reason: 'after-compaction' } as const
      return this.failed(read, call, consumed, cause, reason, { caller })
    }
    return this.adopt(read, call, assessed.ok.value, outcome.message, calledFor)
  }

  /** Cancels the task in flight and keeps its result: the call is then handed over. */
  async cancel(view: LoopRecordView, call: number): Promise<Step | null> {
    const compaction = compactionOf(view, call)
    const state = this.state(compaction)
    const cancelled = await cancelCompaction(this.host.deps, {
      ...this.host.at(),
      state,
      preparation: compaction.preparation.id,
      completion: agentEvidence(this.recordOf(call), state.consumption),
    })
    return 'failure' in cancelled ? this.host.unless(cancelled.failure) : null
  }

  /** Waits for the service to say that the task may have ended; the check of a quiet wait stands behind it. */
  private awaits({ task }: CompactionState): Step {
    const ref = { ...task, tenant: this.host.access.tenant }
    this.awaited = ref
    if (this.told !== task.task) {
      this.told = task.task
      const wake = this.host.deps.compaction.settled({ ...this.host.access, ref })
      this.host.wakesOn(wake.finally(() => (this.told = null)))
    }
    return 'idle'
  }

  /** Whether the service still works on the task this drive waits for; null where it waits for none. */
  async holds(): Promise<boolean | null> {
    const ref = this.awaited
    if (ref === null) return null
    const found = await this.host.deps.compaction.inspect({ ...this.host.access, ref })
    return 'ok' in found && found.ok.kind === 'found' && found.ok.state.phase === 'pending'
  }

  private state(compaction: LoopCompaction): CompactionState {
    return beginCompaction({
      ...this.host.access,
      preparation: compaction.preparation,
      provider: this.host.compactionProvider,
    })
  }

  private async adopt(
    read: LoopRecordRead,
    call: number,
    transition: PreparedCompactionCommit,
    message: Message,
    calledFor: CompactionSource,
  ): Promise<Step> {
    if (!this.host.writes.joins('context-transition'))
      return this.host.unless(invalidCompaction('atomic context adoption is unavailable'))
    const consumed = {
      result: produced(transition, transition.result),
      consumption: transition.consumption,
    }
    const source = { kind: 'context-transition' as const, transition }
    const said = await this.host.messages.say(read, { call, slot: 'compaction', source }, message)
    if (!isSaid(said)) return said
    const { handoff } = said.parts
    const refused = { calledFor, ending: 'adoption-refused', cause: INVALID_OUTPUT } as const
    if (said.rejected !== null || handoff?.kind !== 'resolve')
      return this.ended(
        read,
        call,
        consumed,
        { ...refused, diagnostic: `the compaction message was rejected: ${said.rejected}` },
        said.parts,
      )
    const admitted = handoff.outcome.decision
    if (admitted.kind === 'prepared' && canonical(admitted.message) !== canonical(message))
      return this.ended(
        read,
        call,
        consumed,
        { ...refused, diagnostic: 'message admission rewrote the compaction message' },
        { handoff, events: [] },
      )
    return this.host.commit(read, call, 'compacted', {
      append: [
        { kind: 'compacted', call, transition: handoff.outcome.record },
        { kind: 'fed', call, answer: { kind: 'inline', value: { ok: true } } },
      ],
      ...said.parts,
    })
  }

  private async handOff(
    read: LoopRecordRead,
    call: number,
    compaction: LoopCompaction,
    consumed: Consumed,
    outcome: Extract<CompactionOutcome, { kind: 'handoff-advised' }>,
  ): Promise<Step> {
    const { calledFor } = compaction.preparation
    const frozen = await this.host.deps.compactionInputs.read({
      ...this.host.access,
      reference: compaction.preparation.input,
    })
    if ('failure' in frozen) return this.host.unless(frozen.failure)
    const { history } = frozen.ok
    if (
      !handoffAdmitted(history) ||
      compactionDisposition(calledFor, 'handoff-advised').next !== 'end-handed-off'
    )
      return this.ended(read, call, consumed, {
        calledFor,
        ending: 'failed',
        cause: INVALID_OUTPUT,
        diagnostic: 'the compaction advised a handoff its frozen input does not admit',
      })
    const reason = outcome.diagnostic
    const caller = this.processed(call, consumed, {
      ending: 'handoff-advised',
      calledFor,
      reason,
      baton: outcome.baton,
    })
    const fed: LoopRecordEntry = {
      kind: 'fed',
      call,
      answer: { kind: 'handed-off', consumption: consumed.consumption, diagnostic: reason },
    }
    return this.host.commit(read, call, 'handed-off', { caller, append: [fed] })
  }

  private ended(
    read: LoopRecordRead,
    call: number,
    consumed: Consumed,
    how: Ended,
    parts: Commit = {},
  ): Promise<Step> {
    const { calledFor, diagnostic: reason } = how
    const ending = UNADOPTED.find(known => known === how.ending) ?? 'failed'
    const caller = this.processed(call, consumed, { ending, calledFor, reason })
    const { next } = compactionDisposition(how.calledFor, how.ending)
    if (!GOES_ON.includes(next))
      return this.failed(read, call, consumed, how.cause, how.diagnostic, { ...parts, caller })
    const value = { ok: false, ended: how.ending, calledFor: how.calledFor, text: how.diagnostic }
    const fed: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'inline', value } }
    return this.host.commit(read, call, 'not-compacted', { ...parts, caller, append: [fed] })
  }

  private async away(
    compaction: LoopCompaction,
    state: CompactionState,
    failure: Failure,
  ): Promise<Step> {
    const { calledFor } = compaction.preparation
    if (compactionDisposition(calledFor, 'unavailable').next !== 'cancel-then-go-on')
      return this.host.unless(failure)
    const at = { ...this.host.at(), state, preparation: compaction.preparation.id }
    const withdrawn = await withdrawCompaction(this.host.deps, at)
    return 'failure' in withdrawn ? this.host.unless(withdrawn.failure) : 'idle'
  }

  // The call fails the execution: its result is processed in the same commit, so nothing stays open at the end.
  private failed(
    read: LoopRecordRead,
    call: number,
    consumed: Consumed,
    cause: LoopFailureCause,
    diagnostic: string,
    parts: Commit,
  ): Promise<Step> {
    const fed: LoopRecordEntry = {
      kind: 'fed',
      call,
      answer: { kind: 'failed', consumption: consumed.consumption, cause, diagnostic },
    }
    return this.host.commit(read, call, 'failed', { ...parts, append: [fed] })
  }

  private processed(
    call: number,
    { result, consumption }: Consumed,
    compaction: UnadoptedCompaction,
  ): NonNullable<Commit['caller']> {
    return {
      kind: 'processed',
      result,
      consumption,
      completion: agentEvidence(this.recordOf(call), consumption),
      compaction,
    }
  }

  private recordOf(call: number): string {
    return `${this.host.execution}/loop/call-${call}/compaction`
  }
}

export function handoffAdmitted(
  history: Readonly<{
    canHandoff?: boolean
    protected: readonly unknown[]
    barriers: readonly unknown[]
  }>,
): boolean {
  return (
    history.canHandoff === true && history.protected.length === 0 && history.barriers.length === 0
  )
}

function compactionOf(view: LoopRecordView, call: number): LoopCompaction {
  const found = view.compactions.find(item => item.compact === call)
  if (found === undefined) throw new TypeError(`call ${call} compacts no saved preparation`)
  return found
}

export function lastAnswered(view: LoopRecordView, call: number): number | null {
  const answered = view.calls
    .slice(0, call - 1)
    .filter(
      item =>
        (item.kind === 'issued' || item.kind === 'blocked') &&
        (item.target.kind === 'model' || item.target.kind === 'compact'),
    )
  return answered.at(-1)?.call ?? null
}

type Consumed = Readonly<{ result: ProducedResult; consumption: CompactionState['consumption'] }>
type Ended = Readonly<{
  calledFor: CompactionSource
  ending: CompactionEnding
  cause: LoopFailureCause
  diagnostic: string
}>
const GOES_ON: readonly string[] = ['go-on', 'record-refusal-then-go-on', 'cancel-then-go-on']
const UNADOPTED = ['nothing-to-compact', 'failed', 'cancelled', 'adoption-refused'] as const
const INVALID_OUTPUT = { kind: 'compaction-failed', reason: 'invalid-output' } as const

type Unfinished = Exclude<CompactionOutcome, { kind: 'completed' | 'handoff-advised' }>

function endingOf(outcome: Unfinished, calledFor: CompactionSource): CompactionEnding {
  if (outcome.kind === 'cancelled') return calledFor === 'budget' ? 'cancelled' : 'unavailable'
  return outcome.kind === 'cannot-fit' && outcome.reason === 'protected-floor'
    ? 'nothing-to-compact'
    : 'failed'
}

function produced(
  { task }: Pick<CompactionState, 'task'>,
  result: CompactionResultIdentity,
): ProducedResult {
  return {
    producer: { kind: 'compaction', task },
    version: result.version,
    delivery: null,
    source: result.evidence,
  }
}

// The service's own answer keeps its reason: cannot fit is not a failed compaction (Agent SPEC 204, 221).
const unfinished = (outcome: Unfinished): LoopFailureCause =>
  outcome.kind === 'cannot-fit'
    ? { kind: 'cannot-fit', reason: outcome.reason }
    : {
        kind: 'compaction-failed',
        reason: outcome.kind === 'failed' ? outcome.reason : 'cancelled',
      }

const causeOf = (outcome: Readonly<{ kind: string; reason?: string; diagnostic?: string }>) =>
  [outcome.reason, outcome.diagnostic].filter(Boolean).join(': ') || 'no reason'
