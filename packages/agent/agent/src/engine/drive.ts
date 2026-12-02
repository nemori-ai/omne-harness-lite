import type { ContentBlock } from '@omne-harness/content-block'
import { resolveToolInvocationRef } from '@omne-harness/tool-contract'
import {
  decodePassageId,
  toolActionOf,
  foldLoopRecord,
  loopHumanWaits,
  loopObligations,
  type Access,
  type ActionId,
  type Adoption,
  type AgentExecutionId,
  type AgentLoopJournal,
  type RunCancels,
  type Action,
  type Authority,
  type DurableEvidence,
  type EffectIntent,
  type Failure,
  type LoopData,
  type LoopDefinition,
  type LoopDefinitions,
  type LoopCall,
  type LoopFailure,
  type LoopHumanWait,
  type LoopIssueTarget,
  type LoopJournalCommit,
  type LoopOutcome,
  type LoopPrograms,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
  type AgentPoint,
  type Subject,
  type ReceivedEntry,
  type Waiting,
  type CompactionProviderBinding,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentConfiguration, AgentDependencies } from '../construction.ts'
import { agentEvidence, stepOf } from '../identities.ts'
import { attemptOf } from './model-call.ts'
import { placeholderCandidate, toolResultCandidate } from '../tool-messages.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import {
  admissionDown,
  admissionPlace,
  admitAsking,
  allowedRequest,
  sourceHalt,
} from './admission-steps.ts'
import { BatchSteps } from './batch-steps.ts'
import { CardSteps, plainData } from './card-steps.ts'
import type { AgentMeasurer } from '../measure.ts'
import { Answers } from './answers.ts'
import { Writes, type Committed } from './writes.ts'
import { ChangeWait } from './change-wait.ts'
import { CallLife, openActions, type Stance } from './call-life.ts'
import { PassRun } from './pass-run.ts'
import { CompactSteps } from './compact-steps.ts'
import { isSaid, MessageSteps } from './message-steps.ts'
import { deciderOf, type Decider } from './graph-decider.ts'
import type { AskedCall } from './replay.ts'
import {
  chainOf,
  concludeMember,
  passKey,
  conclusionsOf,
  effectOf,
  ended,
  chainMembers,
  rewrittenArguments,
  vetoReason,
  type PassAt,
} from './passes.ts'
import { ControlSteps } from './control-steps.ts'
import { causeRecord, disclosedOf, EndSteps } from './end-steps.ts'
import { NestedSteps } from './nested-steps.ts'
import type { NestedRequest } from '../nested.ts'
import {
  Handover,
  type HandoverAnswer,
  type HandoverAsked,
  type HandoverBy,
  type HandoverPending,
} from './handover.ts'
import { ResultSteps, toolResultOf } from './result-steps.ts'
import { ModelSteps } from './model-steps.ts'
import { PointSteps } from './point-steps.ts'
import {
  asideOf,
  isAskedEnd,
  owedReminder,
  textOf,
  type Aside,
  type OwedReminder,
} from './reading.ts'
import { loopAction, loopConsumer, loopToolCall, minted } from './requests.ts'
import type { PassEffect } from '../extension-chain.ts'

export type LoopEnginePorts<P> = Readonly<{
  journal: AgentLoopJournal<P>
  definitions: LoopDefinitions<P>
  programs: LoopPrograms<P>
  runs: RunCancels<P>
}>

export type LoopEngineDependencies<P, B extends ContentBlock> = Pick<
  AgentDependencies<P, B>,
  | 'journal'
  | 'entries'
  | 'materials'
  | 'tools'
  | 'toolRequests'
  | 'admission'
  | 'cards'
  | 'handoff'
  | 'clock'
  | 'conditions'
  | 'selection'
  | 'requests'
  | 'compaction'
  | 'compactionInputs'
  | 'received'
  | 'models'
  | 'adoptions'
  | 'extensions'
  | 'enabledExtensions'
  | 'systemExtensions'
  | 'access'
> &
  Readonly<{ loops: LoopEnginePorts<P> }>

export type Closing = 'cancel' | 'fault' | null

export type Step =
  | 'progress'
  | 'idle'
  | 'ended'
  | 'yielded'
  | Readonly<{ kind: 'lost'; failure: Failure }>
const isLost = (step: Step): boolean => typeof step === 'object'
export type Commit = Partial<
  Pick<
    LoopJournalCommit<unknown>,
    'append' | 'events' | 'effects' | 'caller' | 'handoff' | 'replyAdmission' | 'adopted'
  >
>
export type AskedEntry = Extract<LoopRecordEntry, { kind: 'asked' }>
type ToolTarget = Extract<LoopIssueTarget, { kind: 'tool' }>
type IssuedTool = Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: ToolTarget }>

export type DriveFor<P> = Readonly<{
  access: Access<P>
  execution: AgentExecutionId
  authority: Authority
  scope: DurableEvidence
  definition: Adoption
  jointCommits: AgentConfiguration['jointCommits']
  loop: LoopDefinition
  backoffMs: number
  callLimit: number
  transitionLimit: number
  compactionProvider: CompactionProviderBinding
  delaysMs: readonly number[]
  toolConcurrency: number
  nested: () => readonly NestedRequest[]
  endedFailed: (failure: LoopFailure) => void
  waiting: (failure: Unavailable, calls: number) => void
  measurer: AgentMeasurer
}>

type Unavailable = Extract<Failure, { kind: 'unavailable' }>

export class LoopDrive<P, B extends ContentBlock> {
  readonly answers = new Answers<P, B>(this)
  readonly passes = new PassRun<P, B>(this)
  readonly life = new CallLife<P, B>(this)
  readonly models = new ModelSteps<P, B>(this)
  private readonly points = new PointSteps<P, B>(this)
  private readonly controls = new ControlSteps<P, B>(this)
  readonly ends = new EndSteps<P, B>(this)
  readonly batches = new BatchSteps<P, B>(this)
  readonly cards: CardSteps<P, B>
  readonly results = new ResultSteps<P, B>(this)
  readonly messages = new MessageSteps<P, B>(this)
  readonly compacts = new CompactSteps<P, B>(this)
  private readonly nested: NestedSteps<P, B>
  signal: AbortSignal = new AbortController().signal
  readonly deps: LoopEngineDependencies<P, B>
  readonly access: Access<P>
  readonly execution: AgentExecutionId
  readonly authority: Authority
  readonly scope: DurableEvidence
  readonly definition: Adoption
  readonly loop: LoopDefinition
  readonly backoffMs: number
  private readonly callLimit: number
  private readonly decider: Decider<P>
  readonly compactionProvider: CompactionProviderBinding
  readonly toolConcurrency: number
  private readonly endedFailed: (failure: LoopFailure) => void
  private endReported = false
  private readonly waiting: (failure: Unavailable, calls: number) => void
  private reportedWait: string | null = null
  private readonly measurer: AgentMeasurer
  private stopped: LoopFailure | null = null
  private lastRead: LoopRecordRead | null = null
  private readonly held = () => this.life.quiet(this.lastRead)
  dependency = false
  /** A control waits on its callee: the record does not end, and each check steps to follow it. */
  controlsOwed = false
  private revoked = false
  readonly writes: Writes<P, B>
  private readonly news: ChangeWait<P>
  reached = 0
  ending = false
  private readonly handover = new Handover()

  constructor(deps: LoopEngineDependencies<P, B>, of: DriveFor<P>) {
    this.deps = deps
    this.access = of.access
    this.execution = of.execution
    this.authority = of.authority
    this.scope = of.scope
    this.definition = of.definition
    this.writes = new Writes(this, of.jointCommits)
    this.loop = of.loop
    this.backoffMs = of.backoffMs
    this.callLimit = of.callLimit
    this.decider = deciderOf(of.loop, deps.loops.programs, of.transitionLimit)
    this.compactionProvider = of.compactionProvider
    this.toolConcurrency = of.toolConcurrency
    this.endedFailed = of.endedFailed
    this.waiting = of.waiting
    this.measurer = of.measurer
    this.cards = new CardSteps(this)
    this.nested = new NestedSteps(this, of.nested)
    this.news = new ChangeWait(deps, of.access, of.execution, of.delaysMs, this.held)
  }

  poke(): void {
    this.news.poke()
  }

  handExecutionOver(asked: HandoverAsked, by: HandoverBy): Promise<HandoverAnswer> {
    return this.handover.ask(by, asked, () => this.poke())
  }

  async run(signal: AbortSignal): Promise<Failure | null> {
    this.signal = signal
    let answer: Failure = {
      kind: 'unavailable',
      owner: 'loop-engine',
      diagnostic: 'the drive threw',
    }
    try {
      let ended: Step = 'idle'
      while (!signal.aborted && (await this.handed()) === false) {
        ended = await this.measurer.segment('run', this.execution, () => this.advance(), isLost)
        if (ended === 'ended' || ended === 'yielded' || typeof ended === 'object') break
        // A wait the clock cannot time stops the drive; the next stimulus drives the execution again.
        const untimed = ended === 'idle' ? await this.news.until(signal) : null
        if (untimed !== null) {
          ended = { kind: 'lost', failure: untimed }
          break
        }
      }
      const failure = typeof ended === 'object' ? ended.failure : null
      const gone = signal.aborted || ended === 'yielded'
      answer = failure ?? { kind: gone ? 'stale-advance' : 'terminal' }
      return failure
    } finally {
      this.handover.close(fail(answer))
    }
  }

  private async advance(): Promise<Step> {
    for (;;) {
      const step = await this.step().catch((error: unknown) => this.fault(error))
      if (step !== 'progress' || this.signal.aborted || this.handover.pending !== null) return step
    }
  }

  private async handed(): Promise<boolean> {
    for (let asked = this.handover.pending; asked !== null; asked = this.handover.pending) {
      const operation = this.writes.pending
      const detached =
        operation === null
          ? await this.detach(asked)
          : fail({ kind: 'commit-unknown' as const, operation })
      this.handover.answer(asked, detached)
      if ('ok' in detached) return true
    }
    return false
  }

  // Only an ended record is not handed over; a run still closing is refused to a reload alone (Agent SPEC 170, 171).
  private async detach({ operation, reason, by }: HandoverPending): Promise<HandoverAnswer> {
    const read = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in read) return read
    const view = this.folded(read.ok)
    if (view.state.kind === 'finished') this.ending = true
    if (this.ending || this.stopped) return fail({ kind: 'terminal' })
    const cancelling = read.ok.controls.some(control => control.command.kind === 'cancel')
    if (by === 'reload' && (cancelling || view.calls.some(isAskedEnd)))
      return fail({ kind: 'terminal' })
    return this.deps.journal.detach({ ...this.at(), operation, authority: this.authority, reason })
  }

  at = () => ({ ...this.access, execution: this.execution })

  private closing(read: LoopRecordRead, view: LoopRecordView): Closing {
    if (view.state.kind !== 'open') return 'cancel'
    if (read.controls.some(control => control.command.kind === 'cancel')) return 'cancel'
    return this.stopped === null ? null : 'fault'
  }

  private async step(): Promise<Step> {
    this.dependency = false
    const recognised = await this.writes.recognise()
    if (recognised !== null) return recognised
    const read = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in read) return this.unless(read.failure)
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded))
      throw new TypeError(`the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`)
    const view = folded.ok
    this.news.revision = read.ok.revision
    this.lastRead = read.ok
    this.reached = view.calls.length
    this.news.awaitsPerson = view.cards.some(card => card.state === 'presented')
    if (this.revoked) {
      const attached = read.ok.executionAttachment?.executionAttachment
      if (attached !== this.authority.executionAttachment) return 'yielded'
      const cancelling = read.ok.controls.some(control => control.command.kind === 'cancel')
      if (view.state.kind === 'open' && !cancelling) return 'idle'
      this.revoked = false
    }
    if (view.state.kind === 'finished') {
      this.ending = true
      return this.ends.observe(read.ok, view)
    }
    const reprocessed = await this.results.reprocess(read.ok)
    if (reprocessed !== null) return reprocessed
    const forwarded = await this.controls.forward(read.ok)
    if (forwarded !== null) return forwarded
    const closing = this.closing(read.ok, view)
    const nested = await this.nested.next(read.ok, view, closing)
    if (nested !== null) return nested
    const { state } = view
    const cancel = read.ok.controls.find(control =>
      state.kind === 'cancelled'
        ? control.operation === state.control
        : control.command.kind === 'cancel',
    )
    if (cancel !== undefined) {
      const told = await this.controls.cancel(read.ok, view, cancel)
      return told ?? this.ends.close(read.ok, view, { kind: 'cancel', control: cancel.operation })
    }
    if (state.kind === 'cancelled')
      throw new TypeError(`the record is cancelled by ${state.control}, a control it does not hold`)
    const released = await this.controls.release(read.ok, view)
    if (released !== null) return released
    if (this.stopped === null) {
      const aside = asideOf(read.ok.entries)
      if (aside !== null) return this.stop(aside)
      const asked = closing === null ? await this.controls.askStop(read.ok) : null
      if (asked !== null) return asked
    }
    const owed = view.calls.flatMap(call =>
      call.kind === 'issued' && call.target.kind !== 'finish' && !call.fed && !call.held
        ? [{ ...call, target: call.target }]
        : [],
    )
    const out = view.acts.filter(act => act.sent && act.slot === null && !act.held)
    const open = openActions(view)
    const stance: Stance = closing === null ? 'advancing' : 'closing'
    for (const item of owed) {
      const { call, target } = item
      const outside = { call, kind: target.kind, action: target.action }
      const settled = await this.life.readable(read.ok, view, outside, stance, () =>
        target.kind === 'model'
          ? this.models.settle(read.ok, view, outside, stance)
          : target.kind === 'compact'
            ? this.compacts.settle(read.ok, view, call)
            : this.settle(read.ok, view, { ...item, target }, stance),
      )
      if (settled !== 'idle') return settled
    }
    for (const act of out) {
      const outside = { call: act.call, kind: 'act' as const, action: act.action }
      const settled = await this.life.readable(read.ok, view, outside, stance, () =>
        this.batches.settle(read.ok, view, act, outside, stance),
      )
      if (settled !== 'idle') return settled
    }
    const reminder = owedReminder(view, read.ok.entries)
    if (reminder !== null) return this.remind(read.ok, reminder)
    if (this.stopped !== null) {
      const outcome = { kind: 'fail', failure: this.stopped } as const
      return this.ends.close(read.ok, view, { kind: 'fault', outcome })
    }
    const started = await this.started(read.ok, view)
    if (started !== null) return started
    const passing = view.calls.find(call => call.kind === 'pass' && !call.fed && !call.held)
    if (passing?.kind === 'pass') return this.points.next(read.ok, passing)
    const pending = view.calls.flatMap(call => (call.kind === 'asked' && !call.fed ? [call] : []))
    for (const asked of pending) {
      const { target } = asked
      const moved =
        target.kind === 'act'
          ? await this.batches.next(read.ok, view, { ...asked, target })
          : target.kind === 'model'
            ? await this.models.issue(read.ok, { ...asked, target }, open)
            : target.kind === 'tool'
              ? await this.admit(read.ok, { ...asked, target })
              : await this.compacts.issue(read.ok, view, { ...asked, target })
      if (moved !== 'idle') return moved
    }
    if (pending.length > 0) return 'idle'
    const asked = view.calls.find(isAskedEnd)
    if (asked !== undefined)
      return this.ends.close(read.ok, view, { ...asked.target, kind: 'script', call: asked.call })
    const answers = await this.answers.of(read.ok, view)
    if ('failure' in answers) return this.unless(answers.failure)
    const woke = await this.decider({ ...this.at(), view, answers: answers.ok })
    if ('failure' in woke) return this.unless(woke.failure)
    switch (woke.ok.kind) {
      case 'waiting':
        return 'idle'
      case 'exceeded':
        return this.stop({ kind: 'guard', limit: 'transitions', diagnostic: woke.ok.diagnostic })
      case 'diverged': {
        const veto = this.unTakenVeto(view, woke.ok.call)
        return veto === null
          ? this.halt('invariant', `call ${woke.ok.call}: ${woke.ok.reason}`)
          : this.halt('rejected', `call ${woke.ok.call}: the loop did not take the veto: ${veto}`)
      }
      case 'asked':
        return this.perform(read.ok, view, woke.ok.calls[0]!)
    }
  }

  private async perform(
    read: LoopRecordRead,
    view: LoopRecordView,
    asked: AskedCall,
  ): Promise<Step> {
    const { call, request } = asked
    if (call > this.callLimit && request.kind !== 'finish' && request.kind !== 'fail') {
      const diagnostic = `call ${call}: the execution reached its limit of ${this.callLimit} calls`
      return this.stop({ kind: 'guard', limit: 'calls', diagnostic })
    }
    switch (request.kind) {
      case 'take':
        return this.take(read, call, request.wait)
      case 'model':
        return this.ask(read, call, { kind: 'model', action: loopAction(call) }, null)
      case 'act': {
        const named = `act(${request.ids.join(', ')})`
        const proposals = request.ids.map(id => this.proposalOf(view, id))
        const model = proposals[0]?.model
        if (proposals.some(item => item === null || item.model !== model) || model === undefined)
          return this.halt('invariant', `call ${call}: ${named} is not the actions of one reply`)
        const actions = proposals.flatMap(item => (item === null ? [] : [item.action]))
        if (new Set(actions).size !== actions.length)
          return this.halt('invariant', `call ${call}: ${named} names an action twice`)
        if (view.acts.some(act => actions.includes(act.action)))
          return this.halt('invariant', `call ${call}: ${named} acts an action again`)
        const attempt = attemptOf(view, model)
        return this.ask(read, call, { kind: 'act', actions }, { model, attempt, ids: request.ids })
      }
      case 'tool': {
        const target = { kind: 'tool' as const, tool: request.tool, action: loopAction(call) }
        return this.ask(read, call, target, { name: request.tool, arguments: request.arguments })
      }
      case 'compact':
        return this.ask(read, call, { kind: 'compact', action: loopAction(call) }, null)
      case 'extend':
        return this.points.open(read, call, request.point, request.object)
      case 'finish':
        return this.ends.ask(read, view, { kind: 'complete' }, call, request.reply)
      case 'fail': {
        const diagnostic = `call ${call}: ${request.reason}`
        const failure = await this.stamped(
          request.cannotFit
            ? { kind: 'cannot-fit', reason: 'after-compaction', diagnostic, from: call }
            : nodeFailure('exception', request.reason),
        )
        if ('failure' in failure) return { kind: 'lost', failure: failure.failure }
        const ending = { kind: 'fail', failure: failure.ok } as const
        return this.ends.ask(read, view, ending, call, null, request.vetoable)
      }
    }
  }

  async pass(
    read: LoopRecordRead,
    call: number,
    serves: ActionId | null,
    place: PassAt,
    subject: Subject,
    pinned?: readonly string[],
  ): Promise<Readonly<{ effect: PassEffect }> | Step> {
    const point = place.position as AgentPoint
    const passOf = (view: LoopRecordView) =>
      view.passes.find(item => item.call === call && item.point === point && item.action === serves)
    const recorded = passOf(this.folded(read))
    const key = passKey(call, serves, point)
    const phase = serves === null ? point : `${point}-${serves}`
    if (recorded === undefined) {
      const chain =
        pinned === undefined
          ? await chainMembers(this.deps, this.at(), this.definition, place)
          : succeed(pinned)
      if ('failure' in chain) return this.unless(chain.failure)
      const members = chain.ok
      const opened: LoopRecordEntry = {
        kind: 'agent-pass',
        call,
        point,
        action: serves,
        chain: members,
      }
      const passed: LoopRecordEntry = {
        kind: 'agent-passed',
        call,
        point,
        action: serves,
        outcome: 'go',
        effect: null,
      }
      if (members.length > 0) this.passes.opened(key)
      return this.commit(read, call, `${phase}-open`, {
        append: members.length === 0 ? [opened, passed] : [opened],
      })
    }
    const conclusions = conclusionsOf(read.entries, recorded)
    if (recorded.outcome !== null) return { effect: effectOf(subject, conclusions) }
    const chain = chainOf(place, recorded)
    return this.passes.next(
      read,
      {
        key,
        call,
        phase,
        place: ordinal => ({ call, action: serves, point: `${point}/${ordinal}` }),
        conclude: (ordinal, fresh, asked) =>
          concludeMember(
            this.deps,
            this.at(),
            chain,
            ordinal,
            place.action,
            subject,
            conclusions,
            fresh,
            this.signal,
            asked,
          ),
        askOf: concluded =>
          'ok' in concluded && concluded.ok.kind === 'ask'
            ? {
                card: concluded.ok.conclusion.output.card,
                passage: concluded.ok.conclusion.passage,
                ask: plainData(concluded.ok.conclusion),
              }
            : null,
        read: async concluded => {
          if ('failure' in concluded)
            return { kind: 'moved', step: await this.unless(concluded.failure) }
          return concluded.ok.kind === 'final'
            ? { kind: 'concluded', conclusion: concluded.ok.conclusion }
            : { kind: 'pending' }
        },
        ends: all => ended(chain, all),
        entries: (index, conclusion, all, last) => {
          const member: LoopRecordEntry = {
            kind: 'agent-member',
            call,
            point,
            action: serves,
            index,
            conclusion: JSON.parse(JSON.stringify(conclusion)) as LoopData,
          }
          if (!last) return [member]
          const outcome = effectOf(subject, all).route === 'vetoed' ? 'veto' : 'go'
          return [
            member,
            { kind: 'agent-passed', call, point, action: serves, outcome, effect: null },
          ]
        },
        waits: (view, ordinal) => {
          const now = passOf(view)
          return now?.outcome === null && now.members === ordinal
        },
      },
      conclusions,
    )
  }

  folded(read: LoopRecordRead): LoopRecordView {
    const folded = foldLoopRecord(read.entries)
    if (!('ok' in folded)) throw new TypeError(`the loop record breaks ${folded.failure.rule}`)
    return folded.ok
  }

  private ask(read: LoopRecordRead, call: number, target: AskedEntry['target'], request: LoopData) {
    return this.commit(read, call, 'ask', { append: [{ kind: 'asked', call, target, request }] })
  }

  private async take(read: LoopRecordRead, call: number, wait: boolean): Promise<Step> {
    const taken = await this.deps.journal.inputs({ ...this.at(), watermark: read.inputWatermark })
    if ('failure' in taken) return this.unless(taken.failure)
    const advance = this.authority
    const conditions = await this.deps.conditions.read({ ...this.access, advance, previous: null })
    if ('failure' in conditions) return this.unless(conditions.failure)
    const { batch, messages } = taken.ok
    if (wait && batch.ordered.length === 0 && conditions.ok.progression.kind !== 'continue')
      return 'idle'
    const inputs = messages.map((message, at) => ({
      id: String(batch.ordered[at]),
      text: textOf(message),
    }))
    const value = { inputs, progression: conditions.ok.progression.kind }
    return this.commit(read, call, 'take', {
      append: [
        { kind: 'taken', call, batch: batch.id },
        { kind: 'fed', call, answer: { kind: 'inline', value } },
      ],
      events: [{ kind: 'input-taken', batch }],
    })
  }

  // A tool the decider calls for itself: its chain, admission, then out; no message goes into history.
  private async admit(
    read: LoopRecordRead,
    asked: AskedEntry & Readonly<{ target: ToolTarget }>,
  ): Promise<Step> {
    const { call, target } = asked
    const tool = loopToolCall(call, target, asked.request)
    if (tool === null) throw new TypeError(`call ${call} records a request the engine cannot ask`)
    const blocked = (by: string, reason: string) =>
      this.commit(read, call, 'blocked', {
        append: [
          { kind: 'blocked', call, target, by, reason },
          {
            kind: 'fed',
            call,
            answer: { kind: 'inline', value: { ok: false, blocked: by, text: reason } },
          },
        ],
      })
    const requests = this.deps.toolRequests
    if (requests === undefined)
      return blocked('assembly', 'no trusted Tool request source is assembled')
    const { action } = target
    const consumer = loopConsumer(this.execution, action)
    const input = { ...this.at(), action, ...tool, consumer }
    const unjudged = (failure: Failure) => {
      const halt = sourceHalt(failure)
      return halt?.kind === 'undecidable'
        ? blocked('tool-requests', halt.reason)
        : this.unless(failure)
    }
    const described = await requests.describe(input)
    if ('failure' in described) return unjudged(described.failure)
    if (described.ok.kind === 'answered') return blocked('tool-requests', described.ok.text)
    const definition = described.ok.definition.adoption
    const place = { id: `${action}/before_action`, action, position: 'before_action' as const }
    const before = await this.pass(
      read,
      call,
      null,
      { ...place, dimension: null, purpose: null },
      {
        action,
        original: tool.original,
        effectiveArguments: tool.effectiveArguments,
        definition: described.ok.definition,
        batch: [action],
      },
    )
    if (typeof before !== 'object' || !('effect' in before)) return before
    if (before.effect.route === 'vetoed') return blocked('extension', vetoReason(before.effect))
    const judged = await admitAsking(this, read, this.folded(read), admissionPlace(call, null), {
      action,
      original: tool.original,
      effectiveArguments: rewrittenArguments(before.effect) ?? tool.effectiveArguments,
      definition,
    })
    if (judged.kind === 'step') return judged.step
    if (judged.kind === 'refused') return blocked('admission', judged.reason)
    const { decision, effectiveArguments } = judged
    if (decision.kind === 'deny') return blocked('admission', decision.reason)
    if (decision.kind === 'undecidable') return blocked('admission', decision.diagnostic)
    if (decision.kind === 'unavailable') return this.unless(admissionDown(decision.diagnostic))
    const allowed = { action, original: tool.original, effectiveArguments, definition }
    const prepared = await allowedRequest(this, requests, allowed)
    if ('unprepared' in prepared) return unjudged(prepared.unprepared)
    const issued: LoopRecordEntry = { kind: 'issued', call, target }
    return this.life.intend(read, call, 'issue', action, prepared.request, issued)
  }

  private async started(read: LoopRecordRead, view: LoopRecordView): Promise<Step | null> {
    const recorded = view.passes.find(item => item.call === 0 && item.point === 'execution_started')
    if (recorded !== undefined && recorded.outcome !== null) return null
    const advance = this.authority
    const conditions = await this.deps.conditions.read({ ...this.access, advance, previous: null })
    if ('failure' in conditions) return this.unless(conditions.failure)
    const id = `${this.execution}/execution_started`
    const place = { id, action: null, position: 'execution_started', dimension: null } as const
    const subject = { execution: this.execution, conditions: conditions.ok.source }
    const passed = await this.pass(read, 0, null, { ...place, purpose: null }, subject)
    return typeof passed === 'object' && 'effect' in passed ? null : passed
  }

  // The placeholder fills the call's slot: the custodian takes the call, and its later result is Session's alone.
  private async background(
    read: LoopRecordRead,
    issued: IssuedTool,
    pending: Extract<PendingCall, { kind: 'tool'; association: 'associated' }>,
    entry: ReceivedEntry,
  ): Promise<Step> {
    const { call } = issued
    const { material: source, ...expected } = entry
    const material = await this.deps.materials.read({ ...this.access, source })
    if ('failure' in material) return this.unless(material.failure)
    const delivery = readToolDeliveryMaterial(this.access, material.ok, expected)
    if (delivery?.kind !== 'placeholder')
      throw new TypeError(`the placeholder of call ${call} is not readable`)
    const act = await this.actionOf(issued, pending)
    if ('failure' in act) return this.unless(act.failure)
    const tool = minted(resolveToolInvocationRef(pending.reference, this.access.tenant), 'call')
    const notice = placeholderCandidate(this.execution, act.ok, tool.call, delivery.source)
    const text = notice.blocks
      .flatMap(block => (block.kind === 'text' ? [block.text] : []))
      .join('')
    const append: LoopRecordEntry[] = [
      { kind: 'custody', call, action: null, why: 'background' },
      {
        kind: 'fed',
        call,
        answer: { kind: 'inline', value: { ok: true, background: true, text } },
      },
    ]
    return this.commit(read, call, 'background', { append })
  }

  private async remind(read: LoopRecordRead, owed: OwedReminder): Promise<Step> {
    const { call, point, action, index, message } = owed
    const at = action === null ? point : `${point}/${action}`
    const id = `${loopAction(call)}/${at}/${index}`
    const passage = minted(decodePassageId(id), id)
    const slot = `remind-${at}-${index}`
    const said = await this.messages.say(
      read,
      { call, slot, source: { kind: 'reminder', passage } },
      message,
    )
    if (!isSaid(said)) return said
    return this.commit(read, call, slot, {
      append: [{ kind: 'reminded', call, point, action, index }],
      ...said.parts,
    })
  }

  private proposalOf(view: LoopRecordView, id: string) {
    for (const item of [...view.calls].reverse()) {
      if (item.kind !== 'issued' || item.target.kind !== 'model' || !item.fed) continue
      const answer = this.answers.get(item.call) as { actions?: readonly { id: string }[] } | null
      const ordinal = answer?.actions?.findIndex(action => action.id === id) ?? -1
      if (ordinal >= 0)
        return { model: item.call, action: minted(toolActionOf(stepOf(item.call), ordinal), id) }
      return null
    }
    return null
  }

  private async settle(
    read: LoopRecordRead,
    view: LoopRecordView,
    issued: IssuedTool,
    stance: Stance,
  ): Promise<Step> {
    const { call } = issued
    const { action } = issued.target
    const owed = { call, kind: 'tool' as const, action }
    const standing = await this.life.stand(read, view, owed, stance)
    switch (standing.kind) {
      case 'moved':
        return standing.step
      case 'held':
      case 'unknown':
        return 'idle'
      case 'unanswered':
        return this.life.unanswered(read, view, owed, standing)
      case 'placeholder':
      case 'arrived':
        break
    }
    const pending = read.effects.find(item => item.action === action)?.pending
    if (pending?.kind !== 'tool' || pending.association !== 'associated')
      throw new TypeError(`call ${call} has a delivery but no associated tool effect`)
    if (standing.kind === 'placeholder')
      return this.background(read, issued, pending, standing.entry)
    const { material: source, ...expected } = standing.entry
    const material = await this.deps.materials.read({ ...this.access, source })
    if ('failure' in material) return this.unless(material.failure)
    const delivery = readToolDeliveryMaterial(this.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result of call ${call} is not readable`)
    const result = toolResultOf(this.access.tenant, pending.reference, delivery)
    const act = await this.actionOf(issued, pending)
    if ('failure' in act) return this.unless(act.failure)
    const candidate = toolResultCandidate(this.execution, act.ok, {
      content: delivery.value.content,
      terminal: delivery.terminal,
    })
    const { id } = act.ok
    const place = { id: `${id}/after_action`, action: id, position: 'after_action' } as const
    const executed = { kind: 'executed' as const, result, terminal: delivery.terminal }
    const subject = { action: id, candidate, outcome: executed }
    const each = { ...place, dimension: { scope: 'each' as const }, purpose: null }
    const passed = await this.pass(read, call, null, each, subject)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    return this.results.present(read, call, standing.entry.consumption, result, null)
  }

  private async actionOf(
    issued: IssuedTool,
    pending: Extract<PendingCall, { kind: 'tool' }>,
  ): Promise<Outcome<Action, Failure>> {
    const { call, target } = issued
    const tool = loopToolCall(call, target, issued.request ?? null)
    if (tool === null) throw new TypeError(`call ${call} records a request the engine cannot ask`)
    const evidence = agentEvidence(`${this.execution}/loop/call-${call}/issued`)
    return succeed({
      id: target.action,
      original: tool.original,
      effectiveArguments: tool.effectiveArguments,
      judgment: { kind: 'allowed', evidence, request: pending.fixed },
      call: null,
    })
  }

  // What already happened (Tool took a call, a member concluded) is written again as it was when another commit came
  // in between: asking again would mint another fact under the same operation.
  async keep(
    read: LoopRecordRead,
    call: number,
    phase: string,
    change: (current: LoopRecordRead) => Commit | null,
  ): Promise<Step> {
    let current = read
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const commit = change(current)
      if (commit === null) return 'progress'
      const written = await this.write(current, call, phase, commit)
      if (written !== 'changed') return written
      const again = await this.deps.loops.journal.loadLoop(this.at())
      if ('failure' in again) return this.unless(again.failure)
      current = again.ok
    }
    return 'idle'
  }

  waitsOf(
    read: LoopRecordRead,
    open: ReadonlySet<ActionId>,
    changed: EffectIntent | null,
    human: readonly LoopHumanWait[] = loopHumanWaits(this.folded(read)),
  ): readonly Waiting[] {
    const known = changed !== null && read.effects.some(item => item.action === changed.action)
    const effects =
      changed === null
        ? read.effects
        : known
          ? read.effects.map(item => (item.action === changed.action ? changed : item))
          : [...read.effects, changed]
    const producers = effects.flatMap(({ action, pending }): Waiting[] =>
      open.has(action) && (pending.kind === 'model' || pending.association === 'associated')
        ? [{ kind: 'producer', pending }]
        : [],
    )
    const people = human.map(({ passage, cards }): Waiting => ({ kind: 'human', passage, cards }))
    return [...producers, ...people]
  }

  openOf(view: LoopRecordView): ReadonlySet<ActionId> {
    return new Set(loopObligations(view).flatMap(owed => ('action' in owed ? [owed.action] : [])))
  }

  private unTakenVeto(view: LoopRecordView, call: number): string | null {
    const recorded = view.calls[call - 1]
    if (recorded?.kind !== 'issued' || recorded.target.kind !== 'finish' || !recorded.fed)
      return null
    const answer = this.answers.get(call) as Readonly<{ veto?: unknown }> | null | undefined
    return typeof answer?.veto === 'string' ? answer.veto : null
  }

  async commit(read: LoopRecordRead, call: number, phase: string, change: Commit): Promise<Step> {
    const committed = await this.write(read, call, phase, change)
    return committed === 'changed' ? 'idle' : committed
  }

  write(read: LoopRecordRead, call: number, phase: string, change: Commit): Promise<Committed> {
    return this.writes.write(read, call, phase, change)
  }

  // A local exception is a node fault: the first one ends the execution failed, one while ending stops the drive.
  private fault(error: unknown): Promise<Step> {
    if (this.stopped !== null) throw error
    return this.halt('exception', '')
  }

  ended(outcome: LoopOutcome): void {
    if (outcome.kind !== 'fail' || this.endReported) return
    this.endReported = true
    this.endedFailed(outcome.failure)
  }

  waits(failure: Unavailable): void {
    const wait = `${this.reached}|${failure.owner}|${failure.diagnostic}`
    if (wait === this.reportedWait) return
    this.reportedWait = wait
    this.waiting(failure, this.reached)
  }

  // Each kind of failure a port answers has one handling, whichever port it came from.
  unless(failure: Failure): Step | Promise<Step> {
    switch (failure.kind) {
      case 'unavailable':
        this.waits(failure)
        this.dependency = true
        return 'idle'
      case 'not-ready':
      case 'busy':
      case 'commit-unknown':
        this.dependency = true
        return 'idle'
      case 'changed':
        return 'progress'
      case 'stale-advance':
        this.revoked = true
        return 'idle'
      case 'terminal':
        return 'ended'
      // The Agent's own refusal is no node fault: the drive stops and the execution waits for a later attachment.
      case 'denied':
        return { kind: 'lost', failure }
      case 'reclaimed':
        if (this.stopped !== null) return { kind: 'lost', failure }
        return this.halt('invariant', disclosedOf(failure), failure.kind)
      case 'invalid':
      case 'conflict':
      case 'unsupported':
        if (this.stopped !== null) return { kind: 'lost', failure }
        return this.halt('rejected', disclosedOf(failure), failure.kind)
    }
  }

  halt(
    category: NodeCategory,
    diagnostic: string,
    kind: Failure['kind'] = 'invalid',
  ): Promise<Step> {
    if (this.stopped !== null) return Promise.resolve('progress')
    return this.stop({ kind: 'node-failed', category, failureKind: kind, diagnostic })
  }

  private async stop(failure: Unstamped): Promise<Step> {
    const stopped = await this.stamped(failure)
    if ('failure' in stopped) return { kind: 'lost', failure: stopped.failure }
    this.stopped = stopped.ok
    return 'progress'
  }

  private async stamped(failure: Unstamped): Promise<Outcome<LoopFailure, Failure>> {
    const now = await this.deps.clock.now()
    if (!('ok' in now)) return now
    const { from, ...fixed } = 'from' in failure ? failure : { ...failure, from: null }
    const cause = agentEvidence(causeRecord(this.execution, fixed, from), fixed)
    return succeed({ ...fixed, at: now.ok, cause })
  }
}

type NodeFailure = Extract<LoopFailure, { kind: 'node-failed' }>
type NodeCategory = NodeFailure['category']
type Guard = Extract<LoopFailure, { kind: 'guard' }>
type Unstamped = Aside | Omit<NodeFailure, 'at' | 'cause'> | Omit<Guard, 'at' | 'cause'>

const nodeFailure = (category: NodeCategory, diagnostic: string): Unstamped => ({
  kind: 'node-failed',
  category,
  failureKind: 'invalid',
  diagnostic,
})
