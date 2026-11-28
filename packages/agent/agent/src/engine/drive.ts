import type { ContentBlock } from '@omne-harness/content-block'
import { judgeMessage, type Message } from '@omne-harness/message'
import { resolveToolInvocationRef, type ToolInvokeRequest } from '@omne-harness/tool-contract'
import {
  admissionPassageOf,
  decodeAgentOperationId,
  toolActionOf,
  foldLoopRecord,
  loopObligations,
  type Access,
  type ActionId,
  type AgentExecutionId,
  type AgentLoopJournal,
  type Action,
  type Authority,
  type DenialCategory,
  type DurableEvidence,
  type EffectIntent,
  type Failure,
  type LoopData,
  type LoopDefinition,
  type LoopDefinitions,
  type LoopCall,
  type LoopEffectTarget,
  type LoopFailure,
  type LoopJournalCommit,
  type LoopPrograms,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
  type AgentPoint,
  type ProducedResult,
  type Subject,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentDependencies } from '../construction.ts'
import { agentEvidence, stepOf, toolConsumption } from '../loop/identities.ts'
import {
  deniedCandidate,
  placeholderCandidate,
  toolResultCandidate,
  uncheckedCandidate,
} from '../loop/tools.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import { wake, type AskedCall } from './replay.ts'
import { askedAction, modelAnswer, modelResultOf } from './model-call.ts'
import {
  chainOf,
  concludeMember,
  conclusionsOf,
  effectOf,
  ended,
  openChain,
  rewrittenArguments,
  vetoReason,
  type PassAt,
} from './passes.ts'
import { ControlSteps } from './control-steps.ts'
import { ModelSteps } from './model-steps.ts'
import { PointSteps } from './point-steps.ts'
import {
  asideOf,
  isAskedEnd,
  owedReminder,
  sameTarget,
  textOf,
  toolAnswer,
  type OwedReminder,
} from './reading.ts'
import { loopAction, loopConsumer, loopToolCall } from './requests.ts'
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
  | 'handoff'
  | 'clock'
  | 'conditions'
  | 'selection'
  | 'requests'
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
  Pick<LoopJournalCommit<unknown>, 'append' | 'events' | 'effects' | 'caller'>
>
export type AskedEntry = Extract<LoopRecordEntry, { kind: 'asked' }>

const WAKE_INTERVAL_MS = 5_000

function minted<T>(outcome: Outcome<T, unknown>, text: string): T {
  if ('failure' in outcome) throw new TypeError(`the loop engine minted ${text}, which was refused`)
  return outcome.ok
}

export type DriveFor<P> = Readonly<{
  access: Access<P>
  execution: AgentExecutionId
  authority: Authority
  scope: DurableEvidence
  loop: LoopDefinition
}>

export class LoopDrive<P, B extends ContentBlock> {
  private readonly prepared = new Map<ActionId, ToolInvokeRequest>()
  private readonly answers = new Map<number, LoopData>()
  private readonly requested = new Set<string>()
  private readonly models = new ModelSteps<P, B>(this)
  private readonly points = new PointSteps<P, B>(this)
  private readonly controls = new ControlSteps<P, B>(this)
  signal: AbortSignal = new AbortController().signal
  readonly deps: LoopEngineDependencies<P, B>
  readonly access: Access<P>
  readonly execution: AgentExecutionId
  readonly authority: Authority
  readonly scope: DurableEvidence
  readonly loop: LoopDefinition
  private stopped: LoopFailure | null = null
  private cursor: string | null = null
  private poked: (() => void) | null = null

  constructor(deps: LoopEngineDependencies<P, B>, of: DriveFor<P>) {
    this.deps = deps
    this.access = of.access
    this.execution = of.execution
    this.authority = of.authority
    this.scope = of.scope
    this.loop = of.loop
  }

  poke(): void {
    this.poked?.()
  }

  /** Drives the execution until its record ends or the advance is lost; the failure says why it stopped. */
  async run(signal: AbortSignal): Promise<Failure | null> {
    this.signal = signal
    while (!signal.aborted) {
      const step = await this.step()
      if (step === 'ended') return null
      if (typeof step === 'object') return step.failure
      if (step === 'idle') await this.change(signal)
    }
    return null
  }

  at = () => ({ ...this.access, execution: this.execution })

  private async step(): Promise<Step> {
    const read = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in read) return { kind: 'lost', failure: read.failure }
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded))
      throw new TypeError(`the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`)
    const view = folded.ok
    if (view.state.kind === 'finished') return 'ended'
    const forwarded = await this.controls.forward(read.ok)
    if (forwarded !== null) return forwarded
    const { state } = view
    const cancel = read.ok.controls.find(control =>
      state.kind === 'cancelled'
        ? control.operation === state.control
        : control.command.kind === 'cancel',
    )
    if (cancel !== undefined) return this.controls.cancel(read.ok, view, cancel)
    if (state.kind === 'cancelled')
      throw new TypeError(`the record is cancelled by ${state.control}, a control it does not hold`)
    const owed = view.calls.flatMap(call =>
      call.kind === 'issued' && call.target.kind !== 'finish' && !call.fed && !call.held
        ? [{ ...call, target: call.target }]
        : [],
    )
    const open = new Set(owed.map(item => item.target.action))
    for (const item of owed) {
      const { call, target } = item
      const settled =
        target.kind === 'model'
          ? await this.models.settle(read.ok, call, target.action)
          : await this.settle(read.ok, item, open)
      if (settled !== 'idle') return settled
    }
    const reminder = owedReminder(view, read.ok.entries)
    if (reminder !== null) return this.remind(read.ok, reminder)
    if (this.stopped === null) {
      const aside = asideOf(read.ok.entries)
      if (aside !== null) return this.halt(aside.category, aside.reason)
    }
    if (this.stopped !== null)
      return this.end(read.ok, view, { kind: 'fail', failure: this.stopped })
    const started = await this.started(read.ok, view)
    if (started !== null) return started
    const passing = view.calls.find(call => call.kind === 'pass' && !call.fed && !call.held)
    if (passing?.kind === 'pass') return this.points.next(read.ok, passing)
    const pending = view.calls.find(call => call.kind === 'asked')
    if (pending?.kind === 'asked')
      return pending.target.kind === 'model'
        ? this.models.issue(read.ok, pending, open)
        : this.admit(read.ok, pending)
    const asked = view.calls.find(isAskedEnd)
    if (asked !== undefined && loopObligations(view).length === 0)
      return this.close(read.ok, asked.call)
    const answers = await this.answersOf(read.ok.entries)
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
        const proposal = this.proposalOf(view, request.id)
        if (proposal === null)
          return this.halt('invariant', `call ${call}: act(${request.id}) is no proposed action`)
        const target = { kind: 'act' as const, action: proposal.action }
        if (view.calls.some(item => 'target' in item && sameTarget(item.target, target)))
          return this.halt('invariant', `call ${call}: act(${request.id}) is asked again`)
        return this.ask(read, call, target, { model: proposal.model, id: request.id })
      }
      case 'tool': {
        const target = { kind: 'tool' as const, tool: request.tool, action: loopAction(call) }
        return this.ask(read, call, target, { name: request.tool, arguments: request.arguments })
      }
      case 'extend':
        return this.points.open(read, call, request.point, request.object)
      case 'finish':
        return this.end(read, view, { kind: 'complete' }, call, request.reply)
      case 'fail': {
        const failure = await this.failure('exception', request.reason)
        if ('failure' in failure) return { kind: 'lost', failure: failure.failure }
        return this.end(read, view, { kind: 'fail', failure: failure.ok }, call)
      }
    }
  }

  // One step of a pass at Agent's point: open it, conclude its next member, or give its effect once it ended.
  async pass(
    read: LoopRecordRead,
    call: number,
    place: PassAt,
    subject: Subject,
  ): Promise<Readonly<{ effect: PassEffect }> | Step> {
    const point = place.position as AgentPoint
    const folded = foldLoopRecord(read.entries)
    if (!('ok' in folded)) throw new TypeError(`the loop record breaks ${folded.failure.rule}`)
    const recorded = folded.ok.passes.find(item => item.call === call && item.point === point)
    const key = (ordinal: number) => `${call}/${point}/${ordinal}`
    if (recorded === undefined) {
      const chain = await openChain(this.deps, this.at(), read.definition, place)
      if ('failure' in chain) return this.unless(chain.failure)
      const members = chain.ok.members.map(member => JSON.stringify(member))
      const opened: LoopRecordEntry = { kind: 'agent-pass', call, point, chain: members }
      const passed: LoopRecordEntry = {
        kind: 'agent-passed',
        call,
        point,
        outcome: 'go',
        effect: null,
      }
      if (members.length > 0) this.requested.add(key(0))
      return this.commit(read, call, `${point}-open`, {
        append: members.length === 0 ? [opened, passed] : [opened],
      })
    }
    const conclusions = conclusionsOf(read.entries, recorded)
    if (recorded.outcome !== null) return { effect: effectOf(subject, conclusions) }
    const chain = chainOf(place, recorded)
    const ordinal = conclusions.length
    const fresh = this.requested.has(key(ordinal))
    const at = this.at()
    const concluded = await concludeMember(
      this.deps,
      at,
      chain,
      ordinal,
      place.action,
      subject,
      conclusions,
      fresh,
      this.signal,
    )
    if ('failure' in concluded) return this.unless(concluded.failure)
    if (concluded.ok.kind === 'unresolved') return 'idle'
    if (concluded.ok.kind === 'ask')
      return this.halt(
        'rejected',
        `call ${call}: a member at ${point} asks a person, which this engine does not present`,
      )
    const conclusion = JSON.parse(JSON.stringify(concluded.ok.conclusion)) as LoopData
    const all = [...conclusions, concluded.ok.conclusion]
    const member: LoopRecordEntry = {
      kind: 'agent-member',
      call,
      point,
      index: ordinal,
      conclusion,
    }
    const done = ended(chain, all)
    const outcome = effectOf(subject, all).route === 'vetoed' ? 'veto' : 'go'
    if (!done) this.requested.add(key(ordinal + 1))
    return this.commit(read, call, `${point}-${ordinal}`, {
      append: done
        ? [member, { kind: 'agent-passed', call, point, outcome, effect: null }]
        : [member],
    })
  }

  private ask(read: LoopRecordRead, call: number, target: LoopEffectTarget, request: LoopData) {
    return this.commit(read, call, 'ask', { append: [{ kind: 'asked', call, target, request }] })
  }

  private async take(read: LoopRecordRead, call: number): Promise<Step> {
    const taken = await this.deps.journal.inputs({ ...this.at(), watermark: read.inputWatermark })
    if ('failure' in taken) return { kind: 'lost', failure: taken.failure }
    const { batch, messages } = taken.ok
    if (batch.ordered.length === 0) return 'idle'
    const inputs = messages.map((message, at) => ({
      id: String(batch.ordered[at]),
      text: textOf(message),
    }))
    return this.commit(read, call, 'take', {
      append: [
        { kind: 'taken', call, batch: batch.id },
        { kind: 'fed', call, answer: { kind: 'inline', value: { inputs } } },
      ],
      events: [{ kind: 'input-taken', batch }],
    })
  }

  private async admit(read: LoopRecordRead, asked: AskedEntry): Promise<Step> {
    const { call, target } = asked
    const proposed =
      target.kind === 'act' ? await askedAction(this.deps, this.at(), asked.request) : succeed(null)
    if ('failure' in proposed) return { kind: 'lost', failure: proposed.failure }
    const tool = proposed.ok ?? loopToolCall(call, target, asked.request)
    if (tool === null) throw new TypeError(`call ${call} records a request the engine cannot ask`)
    const act = proposed.ok?.act ?? null
    const blocked = (by: string, reason: string, category?: DenialCategory) => {
      const said =
        act === null
          ? null
          : category === undefined
            ? uncheckedCandidate(this.execution, act)
            : deniedCandidate(this.execution, act, { category, words: null })
      return this.commit(read, call, 'blocked', {
        append: [
          { kind: 'blocked', call, target, by, reason },
          {
            kind: 'fed',
            call,
            answer: { kind: 'inline', value: { ok: false, blocked: by, text: reason } },
          },
        ],
        ...(said === null ? {} : this.said(call, said)),
      })
    }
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
    if (before.effect.route === 'vetoed')
      return blocked('extension', vetoReason(before.effect), 'rule')
    const effectiveArguments = rewrittenArguments(before.effect) ?? tool.effectiveArguments
    const admitted = await this.deps.admission.admit({
      ...input,
      effectiveArguments,
      advance: this.authority,
      passage: minted(admissionPassageOf(action), action),
      definition,
      permissions: [],
      decision: null,
    })
    if ('failure' in admitted) return { kind: 'lost', failure: admitted.failure }
    const decision = admitted.ok
    if (decision.kind === 'deny') return blocked('admission', decision.reason, decision.category)
    if (decision.kind === 'need-decision')
      return blocked('admission', 'the action needs a decision a person makes')
    if (decision.kind !== 'allow') return 'idle'
    const prepared = await requests.prepare({ ...input, effectiveArguments, definition })
    if ('failure' in prepared) return { kind: 'lost', failure: prepared.failure }
    this.prepared.set(action, prepared.ok)
    const pending: PendingCall = {
      kind: 'tool',
      purpose: 'action',
      association: 'intent',
      action,
      consumption: toolConsumption(this.execution, action),
      position: consumer,
      fixed: agentEvidence(`${this.execution}/${action}/request`, prepared.ok),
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
    const passed = await this.pass(read, 0, { ...place, purpose: null }, subject)
    return typeof passed === 'object' && 'effect' in passed ? null : passed
  }

  // A result enters history first and is processed after: a crash between leaves its duty open, never its message out.
  // The placeholder fills the call's slot: the custodian takes the call, and its later result is Session's alone.
  private async background(
    read: LoopRecordRead,
    issued: Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: LoopEffectTarget }>,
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
      { kind: 'custody', call, why: 'background' },
      {
        kind: 'fed',
        call,
        answer: { kind: 'inline', value: { ok: true, background: true, text } },
      },
    ]
    const said = issued.target.kind === 'act' ? this.said(call, notice) : {}
    return this.commit(read, call, 'background', { append, ...said })
  }

  async present(
    read: LoopRecordRead,
    call: number,
    consumption: ReceivedEntry['consumption'],
    result: ProducedResult,
    message: Message | null,
  ): Promise<Step> {
    const fed: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'received', consumption } }
    const producer = { kind: 'producer' as const, result, consumption }
    const completion = agentEvidence(`${this.execution}/loop/call-${call}/fed`, consumption)
    const processed = { kind: 'processed' as const, result, consumption, completion }
    if (message === null)
      return this.commit(read, call, 'fed', {
        append: [fed],
        events: [producer],
        caller: processed,
      })
    const said = this.said(call, message)
    const step = await this.write(read, call, 'fed', {
      append: [fed],
      events: [producer, ...said.events],
      caller: said.caller,
    })
    if (step !== 'progress') return step === 'changed' ? 'idle' : step
    const again = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in again) return { kind: 'lost', failure: again.failure }
    return this.commit(again.ok, call, 'processed', { caller: processed })
  }

  private remind(read: LoopRecordRead, owed: OwedReminder): Promise<Step> {
    const { call, point, index, message } = owed
    const record = `${this.execution}/loop/call-${call}/${point}/${index}/reminder`
    const source = agentEvidence(record, message)
    return this.commit(read, call, `remind-${point}-${index}`, {
      append: [{ kind: 'reminded', call, point, index }],
      events: [{ kind: 'message', message, source }],
      caller: { kind: 'message', message, source, admission: source },
    })
  }

  private said(call: number, message: Message) {
    const source = agentEvidence(`${this.execution}/loop/call-${call}/message`, message)
    return {
      events: [{ kind: 'message' as const, message, source }],
      caller: { kind: 'message' as const, message, source, admission: source },
    }
  }

  private proposalOf(view: LoopRecordView, id: string) {
    for (const item of [...view.calls].reverse()) {
      if (item.kind !== 'issued' || item.target.kind !== 'model' || !item.fed) continue
      const answer = this.answers.get(item.call) as { actions?: readonly { id: string }[] } | null
      const ordinal = answer?.actions?.findIndex(action => action.id === id) ?? -1
      if (ordinal >= 0)
        return { model: item.call, action: minted(toolActionOf(stepOf(item.call), ordinal), id) }
    }
    return null
  }

  private async settle(
    read: LoopRecordRead,
    issued: Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: LoopEffectTarget }>,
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
      const result = {
        producer: {
          kind: 'tool' as const,
          call: minted(resolveToolInvocationRef(pending.reference, this.access.tenant), 'call')
            .call,
        },
        version: delivery.key.result,
        delivery: delivery.delivery,
        source: delivery.source,
      }
      const act = await this.actionOf(issued, pending)
      if ('failure' in act) return { kind: 'lost', failure: act.failure }
      const candidate = toolResultCandidate(this.execution, act.ok, delivery.value.content)
      const { id } = act.ok
      const place = { id: `${id}/after_action`, action: id, position: 'after_action' } as const
      const executed = { kind: 'executed' as const, result, terminal: delivery.terminal }
      const subject = { action: id, candidate, outcome: executed }
      const each = { ...place, dimension: { scope: 'each' as const }, purpose: null }
      const passed = await this.pass(read, call, each, subject)
      if (typeof passed !== 'object' || !('effect' in passed)) return passed
      if (issued.target.kind !== 'act')
        return this.present(read, call, entry.consumption, result, null)
      const rewritten = (passed.effect.subject as Readonly<{ candidate?: Message }>).candidate
      return this.present(read, call, entry.consumption, result, rewritten ?? candidate)
    }
    if (pending.association === 'intent') return this.handOver(read, call, effect, open)
    return 'idle'
  }

  private async actionOf(
    issued: Extract<LoopCall, { kind: 'issued' }> & Readonly<{ target: LoopEffectTarget }>,
    pending: Extract<PendingCall, { kind: 'tool' }>,
  ): Promise<Outcome<Action, Failure>> {
    const { call, target } = issued
    if (target.kind === 'act') {
      const proposed = await askedAction(this.deps, this.at(), issued.request ?? null)
      if ('failure' in proposed) return proposed
      if (proposed.ok === null) throw new TypeError(`call ${call} acts no action a model proposed`)
      return succeed(proposed.ok.act)
    }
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
    const request = this.prepared.get(effect.action)
    if (request === undefined) return 'idle'
    const invoked = await this.deps.tools.invoke({ ...this.access, request })
    if (invoked.kind === 'association-unknown') return 'idle'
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
    const pending = effect.pending
    if (pending.kind !== 'tool') throw new TypeError(`call ${call} hands a non-tool effect to Tool`)
    const accepted: EffectIntent = {
      ...effect,
      pending: {
        ...pending,
        association: 'associated',
        reference: invoked.reference,
        acceptance: invoked.kind === 'accepted' ? 'accepted' : 'unknown',
      },
    }
    return this.keepAssociation(read, call, accepted, open)
  }

  private async keepAssociation(
    read: LoopRecordRead,
    call: number,
    accepted: EffectIntent,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    let current = read
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const written = await this.write(current, call, 'accepted', {
        effects: [accepted],
        events: [{ kind: 'waiting', waits: this.waitsOf(current, open, accepted) }],
      })
      if (written !== 'changed') return written
      const again = await this.deps.loops.journal.loadLoop(this.at())
      if ('failure' in again) return this.unless(again.failure)
      current = again.ok
      const now = current.effects.find(item => item.action === accepted.action)?.pending
      if (now?.kind !== 'tool' || now.association !== 'intent') return 'progress'
    }
    return 'idle'
  }

  waitsOf(
    read: LoopRecordRead,
    open: ReadonlySet<ActionId>,
    changed: EffectIntent,
  ): readonly Readonly<{ kind: 'producer'; pending: PendingCall }>[] {
    const known = read.effects.some(item => item.action === changed.action)
    const effects = known
      ? read.effects.map(item => (item.action === changed.action ? changed : item))
      : [...read.effects, changed]
    return effects.flatMap(({ action, pending }) =>
      open.has(action) && (pending.kind === 'model' || pending.association === 'associated')
        ? [{ kind: 'producer' as const, pending }]
        : [],
    )
  }

  private async end(
    read: LoopRecordRead,
    view: LoopRecordView,
    outcome: Extract<LoopRecordEntry, { kind: 'finished' }>['outcome'],
    call?: number,
    reply: string | null = null,
  ): Promise<Step> {
    if (loopObligations(view).length > 0) return 'idle'
    const finished: LoopRecordEntry = { kind: 'finished', outcome }
    if (call === undefined) return this.commit(read, 0, 'stopped', { append: [finished] })
    const issued: LoopRecordEntry = {
      kind: 'issued',
      call,
      target: { kind: 'finish', outcome: outcome.kind === 'fail' ? outcome : { kind: 'complete' } },
    }
    // The reply enters history by its own Session participation; the end is asked next.
    if (reply !== null) {
      const said = this.reply(call, reply)
      return this.commit(read, call, 'reply', {
        append: [issued],
        events: [{ kind: 'message', message: said.message, source: said.source }],
        caller: {
          kind: 'message',
          message: said.message,
          source: said.source,
          admission: said.source,
        },
      })
    }
    if (outcome.kind === 'complete') return this.commit(read, call, 'ask-end', { append: [issued] })
    const step = await this.write(read, call, 'finish', { append: [issued, finished] })
    return step === 'changed' ? 'idle' : step
  }

  // A complete end asked and not answered yet: it passes before_terminal, then is written once Session lets the run end.
  private async close(read: LoopRecordRead, call: number): Promise<Step> {
    const id = `${loopAction(call)}/before_terminal`
    const place = {
      id,
      action: null,
      position: 'before_terminal',
      dimension: null,
    } as const
    const basis = agentEvidence(`${this.execution}/loop/call-${call}/finish`)
    const subject = { proposed: { kind: 'complete' } as const, basis }
    const passed = await this.pass(read, call, { ...place, purpose: null }, subject)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    if (passed.effect.route === 'vetoed') {
      const veto = vetoReason(passed.effect)
      return this.commit(read, call, 'vetoed', {
        append: [{ kind: 'fed', call, answer: { kind: 'inline', value: { veto } } }],
      })
    }
    const finished: LoopRecordEntry = { kind: 'finished', outcome: { kind: 'complete' } }
    const step = await this.write(read, call, 'finish', { append: [finished] })
    return step === 'changed' ? this.refused(read, call, []) : step
  }

  // The veto a finish of this call was answered with, when the decider ended without asking anything after it.
  private unTakenVeto(view: LoopRecordView, call: number): string | null {
    const recorded = view.calls[call - 1]
    if (recorded?.kind !== 'issued' || recorded.target.kind !== 'finish' || !recorded.fed)
      return null
    const answer = this.answers.get(call) as Readonly<{ veto?: unknown }> | null | undefined
    return typeof answer?.veto === 'string' ? answer.veto : null
  }

  // Session keeps an end it cannot take now (an input not taken): the decider hears the veto.
  private async refused(
    read: LoopRecordRead,
    call: number,
    before: readonly LoopRecordEntry[],
  ): Promise<Step> {
    const again = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in again || again.ok.revision !== read.revision) return 'progress'
    return this.commit(read, call, 'vetoed', {
      append: [
        ...before,
        {
          kind: 'fed',
          call,
          answer: { kind: 'inline', value: { veto: 'the session holds input not taken' } },
        },
      ],
    })
  }

  private reply(call: number, text: string) {
    const body = agentEvidence(`${this.execution}/loop/${call}`).digest.slice(7, 47)
    const judged = judgeMessage({
      id: `msg_${body}_loop${call}`,
      role: 'assistant',
      blocks: [
        {
          kind: 'text',
          id: `blk_${body}_loop${call}`,
          text,
          visibility: { toHuman: true, toModel: true },
        },
      ],
    })
    if (!('ok' in judged))
      throw new TypeError(`the reply of call ${call} is not a message: ${judged.rejected}`)
    return {
      message: judged.ok,
      source: agentEvidence(`${this.execution}/loop/call-${call}/reply`, judged.ok),
    }
  }

  async commit(read: LoopRecordRead, call: number, phase: string, change: Commit): Promise<Step> {
    const committed = await this.write(read, call, phase, change)
    return committed === 'changed' ? 'idle' : committed
  }

  private async write(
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
    entries: readonly LoopRecordEntry[],
  ): Promise<Outcome<ReadonlyMap<number, LoopData>, Failure>> {
    for (const entry of entries) {
      if (entry.kind !== 'fed' || this.answers.has(entry.call)) continue
      if (entry.answer.kind === 'inline') {
        this.answers.set(entry.call, entry.answer.value)
        continue
      }
      const value = await this.received(entry.call, entry.answer.consumption)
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
}
