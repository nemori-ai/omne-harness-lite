import type { ContentBlock } from '@omne-harness/content-block'
import {
  answersAtOnce,
  decodePassageId,
  isLoopDetachAction,
  foldLoopRecord,
  loopOpenTail,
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
  type LoopAttendance,
  type LoopDefinition,
  type LoopDefinitions,
  type LoopGraphs,
  type LoopPointDeclaration,
  type LoopPointPosition,
  type LoopCall,
  type LoopFailure,
  type LoopHumanWait,
  type LoopIssueTarget,
  type LoopJournalCommit,
  type LoopOutcome,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
  type AgentPoint,
  type Subject,
  type Waiting,
  type CompactionProviderBinding,
  loopPointPosition,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentConfiguration, AgentDependencies } from '../construction.ts'
import { agentEvidence } from '../identities.ts'
import { loserWithdrawal } from '../call-interrupts.ts'
import { controlOperation } from '../control.ts'
import { actsOf } from './model-call.ts'
import { factsOf, toolResultCandidate } from '../tool-messages.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import { allowedRequest, releaseLoopCall } from './admission-steps.ts'
import { BatchSteps } from './batch-steps.ts'
import { CardSteps, plainData } from './card-steps.ts'
import type { AgentMeasurer } from '../measure.ts'
import { Answers } from './answers.ts'
import { Writes, type Committed } from './writes.ts'
import { ChangeWait } from './change-wait.ts'
import { CallLife, openActions, outcomeOf, outsideOwed, type Stance } from './call-life.ts'
import { PassRun } from './pass-run.ts'
import { CompactSteps } from './compact-steps.ts'
import { isSaid, MessageSteps } from './message-steps.ts'
import { graphDecider, type GraphDecider } from './graph-decider.ts'
import {
  isAsking,
  routeRequest,
  type AskedCall,
  type AskingRequest,
  type LoopRequest,
} from './loop-request.ts'
import {
  chainOf,
  concludeMember,
  passKey,
  conclusionsOf,
  effectOf,
  ended,
  chainMembers,
  type PassAt,
} from './passes.ts'
import { ControlSteps } from './control-steps.ts'
import { causeRecord, diagnosticOf, EndSteps, nodeFailure } from './end-steps.ts'
import { NamedSteps } from './named-steps.ts'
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
import { WarmthSteps } from './warmth-steps.ts'
import { PointSteps } from './point-steps.ts'
import {
  asideOf,
  handedOff,
  isAskedEnd,
  owedReminder,
  owedTruncationReminder,
  type Aside,
  type OwedReminder,
} from './reading.ts'
import { loopAction, loopDetached, loopToolCall, minted } from './requests.ts'
import { LiveSteps } from './live-steps.ts'
import { loopToolBlock } from './tool-scope.ts'
import { ReadSteps } from './read-steps.ts'
import { TakeSteps } from './take-steps.ts'
import type { PassEffect } from '../extension-chain.ts'

export type LoopEnginePorts<P> = Readonly<{
  journal: AgentLoopJournal<P>
  definitions: LoopDefinitions<P>
  graphs: LoopGraphs<P>
  runs: RunCancels<P>
}>

type HeldPoint = LoopPointDeclaration & Readonly<{ position: LoopPointPosition }>

export type DrivenLoop = Readonly<{ graph: LoopData; points: readonly HeldPoint[] }>

export const drivenLoop = ({ name, graph, points }: LoopDefinition): DrivenLoop => ({
  graph,
  points: points.map(point => ({ ...point, position: loopPointPosition(name, point.name) })),
})

export type LoopEngineDependencies<P, B extends ContentBlock> = Omit<
  AgentDependencies<P, B>,
  'reads' | 'registration'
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
type AskedTool = AskedEntry & Readonly<{ target: ToolTarget }>
type Blockable = Readonly<{ call: number; target: LoopIssueTarget }>
type IssuedTool = Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: ToolTarget }>
export type DriveFor<P> = Readonly<{
  access: Access<P>
  execution: AgentExecutionId
  authority: Authority
  scope: DurableEvidence
  definition: Adoption
  jointCommits: AgentConfiguration['jointCommits']
  loop: DrivenLoop
  attendance: LoopAttendance
  closes: boolean
  backoffMs: number
  brokenReplyDelaysMs: readonly number[]
  callLimit: number
  transitionLimit: number
  compactionProvider: CompactionProviderBinding
  delaysMs: readonly number[]
  toolConcurrency: number
  nested: () => readonly NestedRequest[]
  endedFailed: (failure: LoopFailure) => void
  waiting: (failure: Unavailable, calls: number) => void
  stood: () => void
  measurer: AgentMeasurer
}>

type Unavailable = Extract<Failure, { kind: 'unavailable' }>

const asksToCancel = ({ controls }: LoopRecordRead): boolean =>
  controls.some(control => control.command.kind === 'cancel')

export class LoopDrive<P, B extends ContentBlock> {
  readonly answers = new Answers<P, B>(this)
  readonly passes = new PassRun<P, B>(this)
  readonly life = new CallLife<P, B>(this)
  readonly models = new ModelSteps<P, B>(this)
  readonly named = new NamedSteps<P, B>(this)
  private readonly points = new PointSteps<P, B>(this)
  private readonly controls = new ControlSteps<P, B>(this)
  readonly ends = new EndSteps<P, B>(this)
  readonly warmth = new WarmthSteps<P, B>(this)
  readonly batches = new BatchSteps<P, B>(this)
  readonly cards: CardSteps<P, B>
  readonly results = new ResultSteps<P, B>(this)
  private readonly takes = new TakeSteps<P, B>(this)
  private readonly reads = new ReadSteps<P, B>(this)
  private readonly lives = new LiveSteps<P, B>(this)
  readonly messages = new MessageSteps<P, B>(this)
  readonly compacts = new CompactSteps<P, B>(this)
  readonly nested: NestedSteps<P, B>
  signal: AbortSignal = new AbortController().signal
  readonly deps: LoopEngineDependencies<P, B>
  readonly access: Access<P>
  readonly execution: AgentExecutionId
  readonly authority: Authority
  private readonly closes: boolean
  readonly scope: DurableEvidence
  readonly definition: Adoption
  readonly loop: DrivenLoop
  readonly backoffMs: number
  readonly brokenReplyDelaysMs: readonly number[]
  private readonly callLimit: number
  readonly decider: GraphDecider
  readonly compactionProvider: CompactionProviderBinding
  readonly toolConcurrency: number
  private readonly endedFailed: (failure: LoopFailure) => void
  private endReported = false
  private readonly waiting: (failure: Unavailable, calls: number) => void
  private reportedWait: string | null = null
  private readonly measurer: AgentMeasurer
  private stopped: LoopFailure | null = null
  private lastRead: LoopRecordRead | null = null
  private working: number | null = null
  private readonly held = () => this.life.quiet(this.lastRead)
  dependency = false
  /** A control waits on its callee: the record does not end, and each check steps to follow it. */
  controlsOwed = false
  private revoked = false
  readonly writes: Writes<P, B>
  readonly news: ChangeWait<P>
  reached = 0
  closingOut: boolean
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
    this.closes = of.closes
    this.closingOut = of.closes
    this.backoffMs = of.backoffMs
    this.brokenReplyDelaysMs = of.brokenReplyDelaysMs
    this.callLimit = of.callLimit
    const budget = { transitions: of.transitionLimit }
    this.decider = graphDecider(of.loop.graph, budget, of.attendance, of.stood)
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

  handExecutionOver = (asked: HandoverAsked, by: HandoverBy): Promise<HandoverAnswer> =>
    this.handover.ask(by, asked, () => this.poke())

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
    if (by === 'reload' && (asksToCancel(read.ok) || view.calls.some(isAskedEnd)))
      return fail({ kind: 'terminal' })
    const target = { ...this.at(), operation, authority: this.authority, reason }
    const answer = await this.deps.journal.detach(target)
    // The cancel may have been written since the record was read.
    this.ending = Handover.tookBack(answer) && (await this.isCancelled())
    return this.ending ? fail({ kind: 'terminal' }) : answer
  }

  private async isCancelled(): Promise<boolean> {
    const read = await this.deps.loops.journal.loadLoop(this.at())
    return 'ok' in read && asksToCancel(read.ok)
  }

  at = () => ({ ...this.access, execution: this.execution })

  private closing(read: LoopRecordRead, view: LoopRecordView): Closing {
    if (view.state.kind !== 'open') return 'cancel'
    if (read.controls.some(control => control.command.kind === 'cancel')) return 'cancel'
    return this.stopped === null ? null : 'fault'
  }

  private async step(): Promise<Step> {
    this.dependency = false
    this.news.wakeAt = null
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
    this.reached = this.models.letGo(view)
    this.news.awaitsPerson = view.cards.some(card => card.state === 'presented')
    const cancelling = read.ok.controls.some(control => control.command.kind === 'cancel')
    this.closingOut = this.closes || cancelling || view.state.kind !== 'open'
    if (this.closes && view.state.kind === 'open' && !cancelling) return 'yielded'
    if (this.revoked) {
      const attached = read.ok.executionAttachment?.executionAttachment
      if (attached !== this.authority.executionAttachment) return 'yielded'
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
    const ended = await this.models.liveEnded(read.ok, view)
    if (ended !== null) return ended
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
    const tail = loopOpenTail(view)
    const owed = outsideOwed(tail)
    const out = tail.acts.filter(act => act.sent && act.slot === null && !act.held)
    const open = openActions(view)
    const stance: Stance = closing === null ? 'advancing' : 'closing'
    for (const item of owed) {
      const { call, target } = item
      const outside = { call, kind: target.kind, action: target.action }
      const settled = await this.on(call, () =>
        this.life.readable(read.ok, view, outside, stance, () =>
          target.kind === 'model'
            ? this.models.settle(read.ok, view, outside, stance)
            : target.kind === 'compact'
              ? this.compacts.settle(read.ok, view, call)
              : this.settle(read.ok, view, { ...item, target }, stance),
        ),
      )
      if (settled !== 'idle') return settled
    }
    for (const act of out) {
      const outside = { call: act.call, kind: 'act' as const, action: act.action }
      const settled = await this.on(act.call, () =>
        this.life.readable(read.ok, view, outside, stance, () =>
          this.batches.settle(read.ok, view, act, outside, stance),
        ),
      )
      if (settled !== 'idle') return settled
    }
    const reminder =
      owedReminder(view, read.ok.entries) ?? owedTruncationReminder(view, this.execution)
    if (reminder !== null) return this.remind(read.ok, reminder)
    if (this.stopped !== null) {
      const outcome = { kind: 'fail', failure: this.stopped } as const
      return this.ends.close(read.ok, view, { kind: 'fault', outcome })
    }
    if (handedOff(read.ok.entries)) return this.handedOffEnd(read.ok, view)
    const started = await this.started(read.ok, view)
    if (started !== null) return started
    const passing = tail.calls.find(call => call.kind === 'pass' && !call.fed && !call.held)
    if (passing?.kind === 'pass') return this.points.next(read.ok, passing)
    const withdrawal = tail.calls.find(call => call.kind === 'withdrawal' && !call.fed)
    if (withdrawal?.kind === 'withdrawal')
      return this.withdraw(read.ok, view, withdrawal.call, withdrawal.of)
    const pending = tail.calls.flatMap(call =>
      call.kind === 'asked' && !answersAtOnce(call.target) && !call.fed
        ? [{ ...call, target: call.target }]
        : [],
    )
    for (const asked of pending) {
      const { target } = asked
      const moved = await this.on(asked.call, () =>
        target.kind === 'act'
          ? this.batches.next(read.ok, view, { ...asked, target })
          : target.kind === 'model'
            ? target.named === undefined
              ? this.models.issue(read.ok, { ...asked, target }, open)
              : this.named.issue(read.ok, { ...asked, target }, open)
            : target.kind === 'tool'
              ? this.scoped(read.ok, { ...asked, target })
              : this.compacts.issue(read.ok, view, { ...asked, target }),
      )
      if (moved !== 'idle') return moved
    }
    if (pending.length > 0) return 'idle'
    const asked = tail.calls.find(isAskedEnd)
    if (asked !== undefined)
      return this.ends.close(read.ok, view, { ...asked.target, kind: 'asked', call: asked.call })
    const woken = await this.answers.wake(read.ok, view)
    if ('failure' in woken) return this.unless(woken.failure)
    const woke = woken.ok
    switch (woke.kind) {
      case 'waiting':
        return 'idle'
      case 'exceeded':
        return this.stop({ kind: 'guard', limit: 'transitions', diagnostic: woke.diagnostic })
      case 'diverged':
        return this.halt('invariant', `call ${woke.call}: ${woke.reason}`, 'invalid', woke.call)
      case 'asked':
        return this.on(woke.calls[0]!.call, () => this.perform(read.ok, view, woke.calls[0]!))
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
    if (isAsking(request)) return this.asks(read, view, call, request)
    if (request.kind !== 'fail') return this.does(read, view, call, request)
    const diagnostic = `call ${call}: ${request.reason}`
    const failure = await this.stamped(
      request.cannotFit
        ? { kind: 'cannot-fit', reason: 'after-compaction', diagnostic, from: call }
        : nodeFailure('exception', request.reason, this.decider.nodeOf(call)),
    )
    if ('failure' in failure) return { kind: 'lost', failure: failure.failure }
    const ending = { kind: 'fail', failure: failure.ok } as const
    return this.ends.ask(read, view, ending, call, null, request.vetoable)
  }

  private asks(
    read: LoopRecordRead,
    view: LoopRecordView,
    call: number,
    request: AskingRequest,
  ): Promise<Step> {
    const action = loopAction(call)
    switch (request.kind) {
      case 'model':
        return this.ask(read, call, { kind: 'model', action }, routeRequest(request.route))
      case 'act': {
        const acts = actsOf(view, request.ids, model => this.answers.get(model))
        const named = `call ${call}: act(${request.ids.join(', ')})`
        if (typeof acts === 'string')
          return this.halt('invariant', `${named} ${acts}`, 'invalid', call)
        const { model, attempt, actions } = acts
        return this.ask(read, call, { kind: 'act', actions }, { model, attempt, ids: request.ids })
      }
      case 'tool': {
        const target = {
          kind: 'tool' as const,
          tool: request.tool,
          action: request.detach ? loopDetached(call) : action,
        }
        return this.ask(read, call, target, { name: request.tool, arguments: request.arguments })
      }
      case 'named': {
        const target = { kind: 'model', action, named: request.command } as const
        return request.command === 'live' && request.fields['conversation'] === true
          ? this.named.ask(read, call, target, request.fields)
          : this.ask(read, call, target, request.fields)
      }
      case 'compact':
        return this.ask(read, call, { kind: 'compact', action }, null)
    }
  }

  private does(
    read: LoopRecordRead,
    view: LoopRecordView,
    call: number,
    request: Exclude<LoopRequest, AskingRequest | Readonly<{ kind: 'fail' }>>,
  ): Promise<Step> {
    switch (request.kind) {
      case 'take':
        return this.takes.take(read, call, request, this.signal)
      case 'read':
        return this.reads.read(read, call, request.read)
      case 'live':
        return this.lives.perform(read, call, request.live)
      case 'withdraw':
        return this.commit(read, call, 'withdraw', {
          append: [{ kind: 'withdrawing', call, of: request.of }],
        })
      case 'extend':
        return this.points.open(read, call, request.point, request.object)
      case 'finish':
        return this.ends.ask(read, view, { kind: 'complete' }, call, request.reply)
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

  private async withdraw(read: LoopRecordRead, view: LoopRecordView, call: number, of: number) {
    const waited = view.calls[of - 1]
    const action = waited?.kind === 'issued' && !waited.fed ? actionOf(waited.target) : null
    const pending = read.effects.find(item => action !== null && item.action === action)?.pending
    const operation = controlOperation(this.execution, 'loop', `withdraw/${call}`)
    if (pending !== undefined && !read.controls.some(item => item.operation === operation)) {
      const reason = agentEvidence('loop-withdrawal', [this.execution, call, of])
      const stop = loserWithdrawal(this.access, pending, reason)
      if (stop === null) return 'idle'
      const accepted = await this.deps.journal.control({
        ...this.at(),
        operation,
        command: stop.command,
      })
      return 'failure' in accepted ? this.unless(accepted.failure) : 'progress'
    }
    return this.commit(read, call, 'withdrawn', {
      append: [{ kind: 'fed', call, answer: { kind: 'inline', value: { withdrawn: of } } }],
    })
  }

  block(read: LoopRecordRead, asked: Blockable, by: string, reason: string) {
    const { call, target } = asked
    const value = { ok: false, blocked: by, text: reason }
    return this.commit(read, call, 'blocked', {
      append: [
        { kind: 'blocked', call, target, by, reason },
        { kind: 'fed', call, answer: { kind: 'inline', value } },
      ],
    })
  }

  private async scoped(read: LoopRecordRead, asked: AskedTool): Promise<Step> {
    const { definition, loop } = this
    const at = { ...this.access, definition, graph: loop.graph }
    const blocked = await loopToolBlock(this.deps, at, asked.target.tool, asked.request)
    if ('failure' in blocked) return this.unless(blocked.failure)
    const { ok } = blocked
    return ok === null ? this.admit(read, asked) : this.block(read, asked, ok.by, ok.reason)
  }

  // A tool the decider calls for itself: its chain, admission, then out; no message goes into history.
  private async admit(read: LoopRecordRead, asked: AskedTool): Promise<Step> {
    const { call, target } = asked
    const tool = loopToolCall(call, target, asked.request)
    if (tool === null) throw new TypeError(`call ${call} records a request the engine cannot ask`)
    const blocked = (by: string, reason: string) => this.block(read, asked, by, reason)
    const released = await releaseLoopCall(
      this,
      read,
      { call, action: target.action },
      tool,
      blocked,
    )
    if ('step' in released) return released.step
    const requests = this.deps.toolRequests
    if (requests === undefined) throw new TypeError(`call ${call} was released without its source`)
    const prepared = await allowedRequest(this, requests, released.allowed, released.releaseTarget)
    if ('unprepared' in prepared) return released.unjudged(prepared.unprepared)
    const issued: LoopRecordEntry = { kind: 'issued', call, target }
    return this.life.intend(read, call, 'issue', target.action, prepared.request, issued)
  }

  private handedOffEnd(read: LoopRecordRead, view: LoopRecordView): Promise<Step> {
    const finish = view.calls.find(isAskedEnd)
    if (finish === undefined)
      return this.ends.ask(read, view, { kind: 'complete' }, view.calls.length + 1)
    const outcome = { kind: 'complete' } as const
    return this.ends.close(read, view, { kind: 'handoff', call: finish.call, outcome })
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

  private async remind(read: LoopRecordRead, owed: OwedReminder): Promise<Step> {
    const { call, slot, message, written } = owed
    const id = `${loopAction(call)}/${owed.passage}`
    const passage = minted(decodePassageId(id), id)
    const said = await this.messages.say(
      read,
      { call, slot, source: { kind: 'reminder', passage } },
      message,
    )
    if (!isSaid(said)) return said
    return this.commit(read, call, slot, { append: [written], ...said.parts })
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
        if (isLoopDetachAction(action))
          return this.results.backgrounded(read, call, standing.entry, issued)
        break
      case 'arrived':
        break
    }
    const arrived = outcomeOf(standing)
    if (arrived === null) return 'idle'
    const pending = read.effects.find(item => item.action === action)?.pending
    if (pending?.kind !== 'tool' || pending.association !== 'associated')
      throw new TypeError(`call ${call} has a delivery but no associated tool effect`)
    const { material: source, ...expected } = arrived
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
      ...factsOf(delivery.value),
    })
    const { id } = act.ok
    const place = { id: `${id}/after_action`, action: id, position: 'after_action' } as const
    const executed = { kind: 'executed' as const, result, terminal: delivery.terminal }
    const subject = { action: id, candidate, outcome: executed }
    const each = { ...place, dimension: { scope: 'each' as const }, purpose: null }
    const passed = await this.pass(read, call, null, each, subject)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    return this.results.present(read, call, arrived.consumption, result, null)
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

  // What already happened is written again as it was when another commit came in between: asking again would mint another fact.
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

  /** Asks again as soon as the source of an unavailable answer says it may answer otherwise; the check instant stays. */
  wakesOn(wake: Promise<void> | undefined): void {
    wake?.then(
      () => this.poke(),
      () => undefined,
    )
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
        return this.halt('invariant', diagnosticOf(failure), failure.kind)
      case 'invalid':
      case 'conflict':
      case 'unsupported':
        if (this.stopped !== null) return { kind: 'lost', failure }
        return this.halt('rejected', diagnosticOf(failure), failure.kind)
    }
  }

  halt(
    category: NodeCategory,
    diagnostic: string,
    kind: Failure['kind'] = 'invalid',
    call: number | null = null,
  ): Promise<Step> {
    if (this.stopped !== null) return Promise.resolve('progress')
    const at = call ?? this.working
    const node = at === null ? null : this.decider.nodeOf(at)
    return this.stop(nodeFailure(category, diagnostic, node, kind))
  }

  private on(call: number, work: () => Promise<Step>): Promise<Step> {
    this.working = call
    return work().finally(() => (this.working = null))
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

const actionOf = (target: Extract<LoopCall, { kind: 'issued' }>['target']): string | null =>
  'action' in target ? target.action : null
