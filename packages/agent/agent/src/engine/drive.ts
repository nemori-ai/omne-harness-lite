import type { ContentBlock } from '@omne-harness/content-block'
import { resolveToolInvocationRef } from '@omne-harness/tool-contract'
import {
  decodeAgentOperationId,
  decodePassageId,
  toolActionOf,
  foldLoopRecord,
  loopHumanWaits,
  loopObligations,
  type Access,
  type ActionId,
  type AgentExecutionId,
  type AgentLoopJournal,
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
import type { AgentDependencies } from '../construction.ts'
import { askTool } from '../loop/contact.ts'
import { agentEvidence, stepOf, toolConsumption } from '../loop/identities.ts'
import {
  fixedRequestOf,
  placeholderCandidate,
  toolRequestMaterial,
  toolResultCandidate,
} from '../loop/tools.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import { admissionPlace, admitAsking } from './admission-steps.ts'
import { BatchSteps } from './batch-steps.ts'
import { CardSteps, plainData } from './card-steps.ts'
import { CompactSteps } from './compact-steps.ts'
import { isSaid, MessageSteps } from './message-steps.ts'
import { wake, type AskedCall } from './replay.ts'
import { modelAnswer, modelResultOf } from './model-call.ts'
import {
  chainOf,
  concludeMember,
  memberKey,
  conclusionsOf,
  effectOf,
  ended,
  chainMembers,
  rewrittenArguments,
  vetoReason,
  type PassAt,
} from './passes.ts'
import { ControlSteps, type Urgent } from './control-steps.ts'
import { EndSteps } from './end-steps.ts'
import { NestedSteps } from './nested-steps.ts'
import type { NestedRequest } from '../loop/nested-steps.ts'
import { Handover, type HandoverAnswer, type HandoverAsked } from './handover.ts'
import { ResultSteps, toolResultOf } from './result-steps.ts'
import { ModelSteps } from './model-steps.ts'
import { PointSteps } from './point-steps.ts'
import {
  asideOf,
  isAskedEnd,
  owedReminder,
  textOf,
  toolAnswer,
  type OwedReminder,
} from './reading.ts'
import { loopAction, loopConsumer, loopToolCall, minted } from './requests.ts'
import type { PassEffect } from '../loop/extension-pass.ts'

export type LoopEnginePorts<P> = Readonly<{
  journal: AgentLoopJournal<P>
  definitions: LoopDefinitions<P>
  programs: LoopPrograms<P>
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
> &
  Readonly<{ loops: LoopEnginePorts<P> }>

export type Step = 'progress' | 'idle' | 'ended' | Readonly<{ kind: 'lost'; failure: Failure }>
type Committed = Step | 'changed'
export type Commit = Partial<
  Pick<
    LoopJournalCommit<unknown>,
    'append' | 'events' | 'effects' | 'caller' | 'handoff' | 'replyAdmission'
  >
>
export type AskedEntry = Extract<LoopRecordEntry, { kind: 'asked' }>
type ToolTarget = Extract<LoopIssueTarget, { kind: 'tool' }>
type IssuedTool = Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: ToolTarget }>
type Invoked =
  | Exclude<Step, 'progress' | 'ended'>
  | Readonly<{ kind: 'rejected'; failure: unknown }>
  | Readonly<{ kind: 'accepted'; accepted: EffectIntent }>

const WAKE_INTERVAL_MS = 5_000

export type DriveFor<P> = Readonly<{
  access: Access<P>
  execution: AgentExecutionId
  authority: Authority
  scope: DurableEvidence
  loop: LoopDefinition
  /** How long the next model call waits after a model reply was rejected. */
  backoffMs: number
  compactionProvider: CompactionProviderBinding
  nested: () => readonly NestedRequest[]
}>

export class LoopDrive<P, B extends ContentBlock> {
  private readonly answers = new Map<number, LoopData>()
  readonly requested = new Set<string>()
  private readonly contacted = new Set<ActionId>()
  private readonly models = new ModelSteps<P, B>(this)
  private readonly points = new PointSteps<P, B>(this)
  private readonly controls = new ControlSteps<P, B>(this)
  private readonly ends = new EndSteps<P, B>(this)
  private readonly batches = new BatchSteps<P, B>(this)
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
  readonly loop: LoopDefinition
  readonly backoffMs: number
  readonly compactionProvider: CompactionProviderBinding
  private stopped: LoopFailure | null = null
  private cursor: string | null = null
  private poked: (() => void) | null = null
  private awaitsPerson = false
  private readonly urgent: Urgent[] = []
  private readonly handover = new Handover()

  constructor(deps: LoopEngineDependencies<P, B>, of: DriveFor<P>) {
    this.deps = deps
    this.access = of.access
    this.execution = of.execution
    this.authority = of.authority
    this.scope = of.scope
    this.loop = of.loop
    this.backoffMs = of.backoffMs
    this.compactionProvider = of.compactionProvider
    this.cards = new CardSteps(this)
    this.nested = new NestedSteps(this, of.nested)
  }

  poke(): void {
    this.poked?.()
  }

  release(urgent: Urgent): void {
    if (!this.urgent.some(held => held.operation === urgent.operation)) this.urgent.push(urgent)
    this.poke()
  }

  handExecutionOver(asked: HandoverAsked): Promise<HandoverAnswer> {
    return this.handover.ask(asked, () => this.poke())
  }

  async run(signal: AbortSignal): Promise<Failure | null> {
    this.signal = signal
    let ended: Step = 'idle'
    while (!signal.aborted && (await this.handed()) === false) {
      ended = await this.step()
      if (ended === 'ended' || typeof ended === 'object') break
      if (ended === 'idle') await this.change(signal)
    }
    const failure = typeof ended === 'object' ? ended.failure : null
    this.handover.answer(fail(failure ?? { kind: signal.aborted ? 'stale-advance' : 'terminal' }))
    return failure
  }

  private async handed(): Promise<boolean> {
    const asked = this.handover.pending
    if (asked === null) return false
    const detached = await this.detach(asked)
    this.handover.answer(detached)
    return 'ok' in detached
  }

  private async detach({ operation, reason }: HandoverAsked): Promise<HandoverAnswer> {
    const read = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in read) return read
    const view = this.folded(read.ok)
    const cancelling = read.ok.controls.some(control => control.command.kind === 'cancel')
    if (view.state.kind !== 'open' || cancelling || view.calls.some(isAskedEnd) || this.stopped)
      return fail({ kind: 'terminal' })
    return this.deps.journal.detach({ ...this.at(), operation, authority: this.authority, reason })
  }

  at = () => ({ ...this.access, execution: this.execution })

  private async step(): Promise<Step> {
    const read = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in read) return { kind: 'lost', failure: read.failure }
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded))
      throw new TypeError(`the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`)
    const view = folded.ok
    this.awaitsPerson = view.cards.some(card => card.state === 'presented')
    if (view.state.kind === 'finished') return this.ends.observe(read.ok, view)
    const reprocessed = await this.results.reprocess(read.ok)
    if (reprocessed !== null) return reprocessed
    const forwarded = await this.controls.forward(read.ok)
    if (forwarded !== null) return forwarded
    const nested = await this.nested.next(read.ok, view)
    if (nested !== null) return nested
    const { state } = view
    const cancel = read.ok.controls.find(control =>
      state.kind === 'cancelled'
        ? control.operation === state.control
        : control.command.kind === 'cancel',
    )
    if (cancel !== undefined) return this.controls.cancel(read.ok, view, cancel)
    if (state.kind === 'cancelled')
      throw new TypeError(`the record is cancelled by ${state.control}, a control it does not hold`)
    const [urgent] = this.urgent
    if (urgent !== undefined) {
      const released = await this.controls.release(read.ok, view, urgent)
      if (released !== null) return released
      this.urgent.shift()
    }
    const owed = view.calls.flatMap(call =>
      call.kind === 'issued' && call.target.kind !== 'finish' && !call.fed && !call.held
        ? [{ ...call, target: call.target }]
        : [],
    )
    const out = view.acts.filter(act => act.sent && act.slot === null && !act.held)
    const open = new Set([...owed.map(item => item.target.action), ...out.map(act => act.action)])
    for (const item of owed) {
      const { call, target } = item
      const settled =
        target.kind === 'model'
          ? await this.models.settle(read.ok, call, target.action)
          : target.kind === 'compact'
            ? await this.compacts.settle(read.ok, view, call)
            : await this.settle(read.ok, { ...item, target }, open)
      if (settled !== 'idle') return settled
    }
    for (const act of out) {
      const settled = await this.batches.settle(read.ok, view, act, open)
      if (settled !== 'idle') return settled
    }
    const reminder = owedReminder(view, read.ok.entries)
    if (reminder !== null) return this.remind(read.ok, reminder)
    if (this.stopped === null) {
      const aside = asideOf(read.ok.entries)
      if (aside !== null) return this.halt(aside.category, aside.reason)
    }
    if (this.stopped !== null)
      return this.ends.end(read.ok, view, { kind: 'fail', failure: this.stopped })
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
    if (asked !== undefined && loopObligations(view).length === 0)
      return this.ends.close(read.ok, asked.call)
    const answers = await this.answersOf(read.ok, view)
    if ('failure' in answers) return { kind: 'lost', failure: answers.failure }
    const woke = await wake(this.deps.loops.programs, {
      ...this.at(),
      source: this.loop.source,
      view,
      answers: answers.ok,
    })
    if ('failure' in woke) return { kind: 'lost', failure: woke.failure }
    switch (woke.ok.kind) {
      case 'waiting':
        return 'idle'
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
    switch (request.kind) {
      case 'take':
        return this.take(read, call)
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
        return this.ask(read, call, { kind: 'act', actions }, { model, ids: request.ids })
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
        return this.ends.end(read, view, { kind: 'complete' }, call, request.reply)
      case 'fail': {
        const failure = await this.failure('exception', request.reason)
        if ('failure' in failure) return { kind: 'lost', failure: failure.failure }
        return this.ends.end(read, view, { kind: 'fail', failure: failure.ok }, call)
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
    const key = (ordinal: number) => memberKey(call, serves, point, ordinal)
    const phase = serves === null ? point : `${point}-${serves}`
    if (recorded === undefined) {
      const chain =
        pinned === undefined
          ? await chainMembers(this.deps, this.at(), read.definition, place)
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
      if (members.length > 0) this.requested.add(key(0))
      return this.commit(read, call, `${phase}-open`, {
        append: members.length === 0 ? [opened, passed] : [opened],
      })
    }
    const conclusions = conclusionsOf(read.entries, recorded)
    if (recorded.outcome !== null) return { effect: effectOf(subject, conclusions) }
    const chain = chainOf(place, recorded)
    const ordinal = conclusions.length
    const fresh = this.requested.has(key(ordinal))
    const moved = await this.cards.member(
      read,
      this.folded(read),
      { call, action: serves, point: `${point}/${ordinal}` },
      asked =>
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
      concluded =>
        'ok' in concluded && concluded.ok.kind === 'ask'
          ? {
              card: concluded.ok.conclusion.output.card,
              passage: concluded.ok.conclusion.passage,
              ask: plainData(concluded.ok.conclusion),
            }
          : null,
    )
    if ('step' in moved) return moved.step
    const concluded = moved.result
    if ('failure' in concluded) return this.unless(concluded.failure)
    if (concluded.ok.kind !== 'final') return 'idle'
    const conclusion = JSON.parse(JSON.stringify(concluded.ok.conclusion)) as LoopData
    const all = [...conclusions, concluded.ok.conclusion]
    const member: LoopRecordEntry = {
      kind: 'agent-member',
      call,
      point,
      action: serves,
      index: ordinal,
      conclusion,
    }
    const done = ended(chain, all)
    const outcome = effectOf(subject, all).route === 'vetoed' ? 'veto' : 'go'
    if (!done) this.requested.add(key(ordinal + 1))
    const append: LoopRecordEntry[] = done
      ? [member, { kind: 'agent-passed', call, point, action: serves, outcome, effect: null }]
      : [member]
    return this.keep(read, call, `${phase}-${ordinal}`, current => {
      const folded = foldLoopRecord(current.entries)
      const now = 'ok' in folded ? passOf(folded.ok) : undefined
      return now?.outcome === null && now.members === ordinal ? { append } : null
    })
  }

  folded(read: LoopRecordRead): LoopRecordView {
    const folded = foldLoopRecord(read.entries)
    if (!('ok' in folded)) throw new TypeError(`the loop record breaks ${folded.failure.rule}`)
    return folded.ok
  }

  private ask(read: LoopRecordRead, call: number, target: AskedEntry['target'], request: LoopData) {
    return this.commit(read, call, 'ask', { append: [{ kind: 'asked', call, target, request }] })
  }

  private async take(read: LoopRecordRead, call: number): Promise<Step> {
    const taken = await this.deps.journal.inputs({ ...this.at(), watermark: read.inputWatermark })
    if ('failure' in taken) return { kind: 'lost', failure: taken.failure }
    const advance = this.authority
    const conditions = await this.deps.conditions.read({ ...this.access, advance, previous: null })
    if ('failure' in conditions) return this.unless(conditions.failure)
    const { batch, messages } = taken.ok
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
    const described = await requests.describe(input)
    if ('failure' in described) return { kind: 'lost', failure: described.failure }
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
    if (decision.kind !== 'allow') return 'idle'
    const prepared = await requests.prepare({ ...input, effectiveArguments, definition })
    if ('failure' in prepared) return { kind: 'lost', failure: prepared.failure }
    const fixed = await this.deps.materials.preserve({
      ...this.at(),
      identity: `${this.execution}/${action}/request`,
      consumer,
      value: toolRequestMaterial(prepared.ok),
      readers: 'until-release',
    })
    if ('failure' in fixed) return this.unless(fixed.failure)
    const pending: PendingCall = {
      kind: 'tool',
      purpose: 'action',
      association: 'intent',
      action,
      consumption: toolConsumption(this.execution, action),
      position: consumer,
      fixed: fixed.ok,
    }
    return this.commit(read, call, 'issue', {
      append: [{ kind: 'issued', call, target }],
      effects: [{ action, pending, authority: this.authority }],
    })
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
    if ('failure' in material) return { kind: 'lost', failure: material.failure }
    const delivery = readToolDeliveryMaterial(this.access, material.ok, expected)
    if (delivery?.kind !== 'placeholder')
      throw new TypeError(`the placeholder of call ${call} is not readable`)
    const act = await this.actionOf(issued, pending)
    if ('failure' in act) return { kind: 'lost', failure: act.failure }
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
    issued: IssuedTool,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    const { call } = issued
    const { action } = issued.target
    const effect = read.effects.find(item => item.action === action)
    if (effect?.pending.kind !== 'tool')
      throw new TypeError(`call ${call} was issued without its tool effect`)
    const pending = effect.pending
    const received = await this.deps.entries.receivedOf({
      ...this.at(),
      consumption: pending.consumption,
    })
    if ('failure' in received) return { kind: 'lost', failure: received.failure }
    const delivered = (kind: 'placeholder' | 'result') =>
      received.ok.find(item => item.delivery.producer === 'tool' && item.delivery.key.kind === kind)
    const placeholder = delivered('placeholder')
    if (placeholder !== undefined && pending.association === 'associated')
      return this.background(read, issued, pending, placeholder)
    const entry = delivered('result')
    if (entry !== undefined && pending.association === 'associated') {
      const { material: source, ...expected } = entry
      const material = await this.deps.materials.read({ ...this.access, source })
      if ('failure' in material) return { kind: 'lost', failure: material.failure }
      const delivery = readToolDeliveryMaterial(this.access, material.ok, expected)
      if (delivery?.kind !== 'result')
        throw new TypeError(`the result of call ${call} is not readable`)
      const result = toolResultOf(this.access.tenant, pending.reference, delivery)
      const act = await this.actionOf(issued, pending)
      if ('failure' in act) return { kind: 'lost', failure: act.failure }
      const candidate = toolResultCandidate(this.execution, act.ok, delivery.value.content)
      const { id } = act.ok
      const place = { id: `${id}/after_action`, action: id, position: 'after_action' } as const
      const executed = { kind: 'executed' as const, result, terminal: delivery.terminal }
      const subject = { action: id, candidate, outcome: executed }
      const each = { ...place, dimension: { scope: 'each' as const }, purpose: null }
      const passed = await this.pass(read, call, null, each, subject)
      if (typeof passed !== 'object' || !('effect' in passed)) return passed
      return this.results.present(read, call, entry.consumption, result, null)
    }
    if (pending.association === 'intent') return this.handOver(read, call, effect, open)
    return this.askToolOnce(read, call, effect, pending, open)
  }

  private async askToolOnce(
    read: LoopRecordRead,
    call: number,
    effect: EffectIntent,
    pending: Extract<PendingCall, { kind: 'tool'; association: 'associated' }>,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    if (this.contacted.has(effect.action)) return 'idle'
    const asked = await askTool(this.deps, this.access, pending)
    if ('failure' in asked) return this.unless(asked.failure)
    this.contacted.add(effect.action)
    return asked.ok === 'not-accepted' ? this.handOver(read, call, effect, open) : 'idle'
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

  private async handOver(
    read: LoopRecordRead,
    call: number,
    effect: EffectIntent,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    const invoked = await this.invoke(effect)
    if (typeof invoked !== 'object' || invoked.kind === 'lost') return invoked
    if (invoked.kind === 'rejected')
      return this.commit(read, call, 'rejected', {
        append: [
          {
            kind: 'fed',
            call,
            answer: { kind: 'inline', value: { ok: false, text: JSON.stringify(invoked.failure) } },
          },
        ],
      })
    return this.keepAssociation(read, call, invoked.accepted, open)
  }

  async invoke(effect: EffectIntent): Promise<Invoked> {
    const { pending } = effect
    if (pending.kind !== 'tool')
      throw new TypeError(`${effect.action} hands a non-tool effect to Tool`)
    const kept = await this.deps.materials.read({ ...this.access, source: pending.fixed })
    if ('failure' in kept)
      return kept.failure.kind === 'unavailable' ? 'idle' : { kind: 'lost', failure: kept.failure }
    const request = fixedRequestOf(kept.ok)
    if (request === null)
      throw new TypeError(`${effect.action} keeps a Tool request that is not one`)
    const invoked = await this.deps.tools.invoke({ ...this.access, request })
    if (invoked.kind === 'association-unknown') return 'idle'
    if (invoked.kind === 'rejected') return { kind: 'rejected', failure: invoked.failure }
    const association = invoked.kind === 'accepted' ? 'accepted' : 'unknown'
    return {
      kind: 'accepted',
      accepted: {
        ...effect,
        pending: {
          ...pending,
          association: 'associated',
          reference: invoked.reference,
          acceptance: association,
        },
      },
    }
  }

  keepAssociation(
    read: LoopRecordRead,
    call: number,
    accepted: EffectIntent,
    open: ReadonlySet<ActionId>,
    phase = 'accepted',
  ): Promise<Step> {
    return this.keep(read, call, phase, current => {
      const now = current.effects.find(item => item.action === accepted.action)?.pending
      if (now?.kind !== 'tool' || now.association !== 'intent') return null
      const waits = this.waitsOf(current, open, accepted)
      return { effects: [accepted], events: [{ kind: 'waiting', waits }] }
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

  /** Every wait as the commit leaves it: the producers of the open calls, then the cards a person has before them. */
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

  // The veto a finish of this call was answered with, when the decider ended without asking anything after it.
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

  async write(
    read: LoopRecordRead,
    call: number,
    phase: string,
    change: Commit,
  ): Promise<Committed> {
    const operation = minted(decodeAgentOperationId(`loop-${call}-${phase}`), phase)
    const committed = await this.deps.loops.journal.appendLoop({
      ...this.at(),
      operation,
      authority: this.authority,
      expected: read.revision,
      append: [],
      events: [],
      effects: [],
      caller: { kind: 'none' },
      ...change,
    })
    if (!('failure' in committed)) return 'progress'
    const { kind } = committed.failure
    if (kind === 'changed') return 'changed'
    return kind === 'unavailable' ? 'idle' : { kind: 'lost', failure: committed.failure }
  }

  private async answersOf(
    read: LoopRecordRead,
    view: LoopRecordView,
  ): Promise<Outcome<ReadonlyMap<number, LoopData>, Failure>> {
    for (const entry of read.entries) {
      if (entry.kind !== 'fed' || this.answers.has(entry.call)) continue
      if (entry.answer.kind === 'inline') {
        this.answers.set(entry.call, entry.answer.value)
        continue
      }
      if (entry.answer.kind === 'rejected' || entry.answer.kind === 'failed') {
        const { answer } = entry
        const why = answer.kind === 'rejected' ? { rejected: 'reply' } : { failed: true }
        const text = answer.kind === 'rejected' ? answer.reason : answer.cause
        this.answers.set(entry.call, { ok: false, ...why, text })
        continue
      }
      const value =
        entry.answer.kind === 'slots'
          ? await this.batches.answer(view, entry.call)
          : await this.received(entry.call, entry.answer.consumption)
      if ('failure' in value) return value
      this.answers.set(entry.call, value.ok)
    }
    return succeed(this.answers)
  }

  private async received(
    call: number,
    consumption: PendingCall['consumption'],
  ): Promise<Outcome<LoopData, Failure>> {
    const received = await this.deps.entries.receivedOf({ ...this.at(), consumption })
    if ('failure' in received) return received
    const entry = received.ok.find(item => item.delivery.key.kind === 'result')
    if (entry === undefined)
      throw new TypeError(`the record feeds ${consumption}, which was not received`)
    if (entry.delivery.producer === 'model') {
      const result = await modelResultOf(this.deps, this.at(), call, entry)
      return 'failure' in result ? result : succeed(modelAnswer(result.ok))
    }
    const { material: source, ...expected } = entry
    const material = await this.deps.materials.read({ ...this.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(this.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result fed as ${consumption} is not readable`)
    return succeed(toolAnswer(delivery))
  }

  unless(failure: Failure): Step {
    return failure.kind === 'unavailable' ? 'idle' : { kind: 'lost', failure }
  }

  async halt(category: LoopFailure['category'], diagnostic: string): Promise<Step> {
    const stopped = await this.failure(category, diagnostic)
    if ('failure' in stopped) return { kind: 'lost', failure: stopped.failure }
    this.stopped = stopped.ok
    return 'progress'
  }

  private async failure(
    category: LoopFailure['category'],
    diagnostic: string,
  ): Promise<Outcome<LoopFailure, Failure>> {
    const now = await this.deps.clock.now()
    return 'ok' in now ? succeed({ category, failureKind: 'invalid', diagnostic, at: now.ok }) : now
  }

  private async change(signal: AbortSignal): Promise<void> {
    const wait = new AbortController()
    const stop = () => wait.abort()
    this.poked = stop
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(stop, WAKE_INTERVAL_MS)
    if (this.awaitsPerson) this.replied(wait).catch(() => undefined)
    try {
      const pages = this.deps.journal.output.events({
        ...this.at(),
        after: this.cursor,
        signal: wait.signal,
      })
      let heard = false
      for await (const page of pages) {
        if (!('ok' in page) || page.ok.kind !== 'page') break
        this.cursor = page.ok.next
        heard = page.ok.events.length > 0
        if (heard) break
      }
      // No news from the stream: wait out the interval, a poke or the end, rather than step again at once.
      if (!heard && !wait.signal.aborted)
        await new Promise(resolve => wait.signal.addEventListener('abort', resolve, { once: true }))
    } catch (error) {
      if (!wait.signal.aborted) throw error
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      this.poked = null
    }
  }

  // A person's reply comes by the card port, not the record: the first change it tells of ends the wait.
  private async replied(wait: AbortController): Promise<void> {
    for await (const _ of this.deps.cards.changes({ ...this.access, signal: wait.signal }))
      return wait.abort()
  }
}
