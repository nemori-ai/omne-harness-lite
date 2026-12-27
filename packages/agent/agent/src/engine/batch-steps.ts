import type { ContentBlock } from '@omne-harness/content-block'
import {
  resolveToolInvocationRef,
  type ToolCallId,
  type ToolTerminal,
} from '@omne-harness/tool-contract'
import type { Message } from '@omne-harness/message'
import {
  loopSendable,
  type Action,
  type ActionId,
  type ConsumptionId,
  type DurableEvidence,
  type EffectIntent,
  type Failure,
  type LoopAct,
  type LoopActTarget,
  type LoopCall,
  type LoopData,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type LoopSlot,
  type LoopVerdict,
  type PendingCall,
  type ProducedResult,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { ModelResult } from '../model-result.ts'
import { agentEvidence, toolConsumption } from '../identities.ts'
import { fixedRequestOf, toolPlaceholderProduced } from '../tool-calls.ts'
import {
  answeredCandidate,
  deniedCandidate,
  factsOf,
  placeholderCandidate,
  toolResultCandidate,
} from '../tool-messages.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import { slotIndex, type OutsideCall, type Stance, type Unanswered } from './call-life.ts'
import type { LoopDrive, Step } from './drive.ts'
import {
  askedIndex,
  askedReply,
  proposedAction,
  type ActCall,
  type AskedIndex,
} from './model-call.ts'
import { admissionPlace, guidanceWords } from './admission-steps.ts'
import { BatchJudging } from './batch-judging.ts'
import { isSaid, type MessageAt } from './message-steps.ts'
import { toolAnswer } from './reading.ts'
import { toolResultOf } from './result-steps.ts'
import { adoptedContent } from './adopted-content.ts'

// A batch is the actions of one model reply: each is judged on its own, then the denied take their slots and the
// allowed go out in the order named. The batch is fed by its slots.

export type BatchCall = Extract<LoopCall, { kind: 'asked' }> & Readonly<{ target: LoopActTarget }>
type Sent = Readonly<{ act: LoopAct; effect: EffectIntent; index: number }>

export class BatchSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private lastReply: Readonly<{ key: string; reply: ModelResult }> | null = null

  private readonly judging: BatchJudging<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
    this.judging = new BatchJudging(host, this)
  }

  async next(read: LoopRecordRead, view: LoopRecordView, batch: BatchCall): Promise<Step> {
    const acts = view.acts.filter(act => act.call === batch.call)
    if (acts.some(act => act.verdict === null)) return this.judging.judge(read, view, batch)
    const denied = acts.findIndex(act => act.verdict?.kind === 'denied' && act.slot === null)
    if (denied >= 0) return this.fill(read, batch.call, acts[denied]!.action, denied, DENIED)
    const ready = sendableRun(view, batch.call, acts)
    if (ready.length > 0) return this.send(read, batch, ready)
    if (acts.some(act => act.slot === null)) return 'idle'
    const unsaid = acts.findIndex(act => !act.said)
    if (unsaid >= 0) return this.tell(read, batch, acts[unsaid]!, unsaid)
    return this.host.commit(read, batch.call, 'fed', {
      append: [{ kind: 'fed', call: batch.call, answer: { kind: 'slots' } }],
    })
  }

  /** The action as the model proposed it, carrying its recorded verdict: its tool message ends with admission's notice. */
  async proposed(
    batch: BatchCall,
    index: number,
    verdict: LoopVerdict | null = null,
  ): Promise<Outcome<ActCall, Failure>> {
    const asked = askedIndex(batch.request, index)
    const reply = asked === null ? succeed(null) : await this.replyOf(asked)
    if ('failure' in reply) return reply
    const found =
      reply.ok === null || asked === null ? null : proposedAction(reply.ok, asked.model, asked.id)
    if (found === null)
      throw new TypeError(`call ${batch.call} acts action ${index}, which no model call proposed`)
    return succeed({ ...found, act: judgedAs(found.act, verdict) })
  }

  private async replyOf(asked: AskedIndex): Promise<Outcome<ModelResult | null, Failure>> {
    const key = `${asked.model}/${asked.attempt}`
    if (this.lastReply?.key === key) return succeed(this.lastReply.reply)
    const read = await askedReply(this.host.deps, this.host.at(), asked)
    if ('ok' in read && read.ok !== null) this.lastReply = { key, reply: read.ok }
    return read
  }

  private fill(
    read: LoopRecordRead,
    call: number,
    action: ActionId,
    index: number,
    slot: LoopSlot,
    before: readonly LoopRecordEntry[] = [],
    effects: readonly EffectIntent[] = [],
  ) {
    return this.host.commit(read, call, `${slot.kind}-${index}`, {
      append: [...before, { kind: 'slot', call, action, slot }],
      effects,
    })
  }

  unanswered(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    { why, reason }: Unanswered,
    voided: readonly LoopRecordEntry[],
    effects: readonly EffectIntent[],
  ): Promise<Step> {
    const slot = {
      kind: 'refused',
      reason: why === 'refused' ? reason : UNANSWERED[why],
    } as const
    return this.fill(read, owed.call, owed.action, slotIndex(view, owed), slot, voided, effects)
  }

  private async send(
    read: LoopRecordRead,
    batch: BatchCall,
    indexes: readonly number[],
  ): Promise<Step> {
    const { host } = this
    const { call } = batch
    const acts = host.folded(read).acts.filter(act => act.call === call)
    const batchDecision = agentEvidence(
      `${host.execution}/loop/call-${call}/batch`,
      acts.map(each => each.verdict),
    )
    const entries: LoopRecordEntry[] = []
    const effects: EffectIntent[] = []
    for (const index of indexes) {
      const act = acts[index]
      const verdict = act?.verdict
      if (act === undefined || verdict?.kind !== 'allowed' || verdict.request === null)
        throw new TypeError(
          `call ${call} sends action ${index} without the request it was allowed with`,
        )
      const kept = await host.deps.materials.read({ ...host.access, source: verdict.request })
      if ('failure' in kept) return host.unless(kept.failure)
      const allowed = fixedRequestOf(kept.ok)
      if (allowed === null) throw new TypeError(`${act.action} keeps no Tool request`)
      const intent = await host.life.intentOf(read, act.action, { ...allowed, batchDecision })
      if ('failure' in intent) return host.unless(intent.failure)
      entries.push({ kind: 'sent', call, action: act.action })
      effects.push(intent.ok)
    }
    return host.life.intendAll(read, call, `sent-${indexes.join('-')}`, entries, effects)
  }

  async settle(
    read: LoopRecordRead,
    view: LoopRecordView,
    act: LoopAct,
    owed: OutsideCall,
    stance: Stance,
  ): Promise<Step> {
    if (act.use !== undefined) return this.host.members.settle(read, view, act, owed, stance)
    const standing = await this.host.life.stand(read, view, owed, stance)
    switch (standing.kind) {
      case 'moved':
        return standing.step
      case 'held':
      case 'unknown':
        return 'idle'
      case 'unanswered':
        return this.host.life.unanswered(read, view, owed, standing)
      case 'placeholder':
      case 'arrived':
        break
    }
    const batch = batchAt(view, act.call)
    const index = view.acts.filter(item => item.call === act.call).indexOf(act)
    const effect = read.effects.find(item => item.action === act.action)
    if (effect?.pending.kind !== 'tool' || effect.pending.association !== 'associated')
      throw new TypeError(`${act.action} has a delivery but no associated tool effect`)
    const sent = { act, effect, index }
    return standing.kind === 'placeholder'
      ? this.fill(read, batch.call, act.action, index, { kind: 'background' })
      : this.result(read, batch, sent, effect.pending, standing.entry)
  }

  // A result fills its slot after the action's pass after it ended; the message step reads the pass back.
  private async result(
    read: LoopRecordRead,
    batch: BatchCall,
    { act, index }: Sent,
    pending: Extract<PendingCall, { kind: 'tool'; association: 'associated' }>,
    entry: ReceivedEntry,
  ): Promise<Step> {
    const { host } = this
    const { material: source, ...expected } = entry
    const material = await host.deps.materials.read({ ...host.access, source })
    if ('failure' in material) return this.host.unless(material.failure)
    const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result of ${act.action} is not readable`)
    const result = toolResultOf(host.access.tenant, pending.reference, delivery)
    const proposed = await this.proposed(batch, index, act.verdict)
    if ('failure' in proposed) return this.host.unless(proposed.failure)
    const content = await adoptedContent(host, read, batch.call, delivery.value.content)
    if ('failure' in content) return host.unless(content.failure)
    const candidate = toolResultCandidate(host.execution, proposed.ok.act, {
      content: content.ok,
      terminal: delivery.terminal,
      ...factsOf(delivery.value, act.verdict),
    })
    const id = act.action
    const place = { id: `${id}/after_action`, action: id, position: 'after_action' } as const
    const executed = { kind: 'executed' as const, result, terminal: delivery.terminal }
    const subject = { action: id, candidate, outcome: executed }
    const each = { ...place, dimension: { scope: 'each' as const }, purpose: null }
    const passed = await host.pass(read, batch.call, id, each, subject)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    const slot: LoopRecordEntry = {
      kind: 'slot',
      call: batch.call,
      action: id,
      slot: { kind: 'received', consumption: entry.consumption },
    }
    return host.results.present(read, batch.call, entry.consumption, result, null, {
      slot: { entry: slot, index },
    })
  }

  // Every slot filled: the tool messages go into history in the order named, each after its pass (none for background).
  private async tell(read: LoopRecordRead, batch: BatchCall, act: LoopAct, index: number) {
    const { call } = batch
    const told = await this.told(read, batch, act, index)
    if ('failure' in told) return this.host.unless(told.failure)
    const { message, source, outcome } = told.ok
    const id = act.action
    const each = {
      id: `${id}/after_action`,
      action: id,
      position: 'after_action',
      dimension: { scope: 'each' },
      purpose: null,
    } as const
    const passed =
      outcome === null
        ? null
        : await this.host.pass(read, call, id, each, { action: id, candidate: message, outcome })
    if (passed !== null && (typeof passed !== 'object' || !('effect' in passed))) return passed
    const rewritten = (passed?.effect.subject as Readonly<{ candidate?: Message }> | undefined)
      ?.candidate
    const at = { call, slot: `message-${index}`, source }
    const said = await this.host.messages.say(read, at, rewritten ?? message)
    if (!isSaid(said)) return said
    const diagnostic = `the tool message of ${id} was rejected: ${said.rejected}`
    const failed = { kind: 'failed', consumption: null, cause: REJECTED, diagnostic } as const
    const entry: LoopRecordEntry =
      said.rejected === null
        ? { kind: 'said', call, action: id }
        : { kind: 'fed', call, answer: failed }
    return this.host.commit(read, call, `said-${index}`, { append: [entry], ...said.parts })
  }

  private async told(
    read: LoopRecordRead,
    batch: BatchCall,
    act: LoopAct,
    index: number,
  ): Promise<Outcome<Told, Failure>> {
    const { host } = this
    const { slot, verdict, action } = act
    if (slot?.kind === 'background') {
      const entry = await this.receivedAs(toolConsumption(host.execution, action), 'placeholder')
      if ('failure' in entry) return entry
      const held = await this.placeholderOf(batch, index, entry.ok, verdict)
      if ('failure' in held) return held
      const { message, call, result } = held.ok
      return succeed({
        message,
        source: { kind: 'tool-result', action, call, result },
        outcome: null,
      })
    }
    const proposed = await this.proposed(batch, index, verdict)
    if ('failure' in proposed) return proposed
    if (slot?.kind === 'received')
      return this.resultTold(read, batch.call, act, slot.consumption, proposed.ok.act)
    const refused = slot?.kind === 'refused'
    const evidence = agentEvidence(
      `${host.execution}/${action}/${refused ? 'refused' : 'denied'}`,
      refused ? slot.reason : verdict,
    )
    const message = this.denial(read, batch.call, act, proposed.ok.act)
    const source = { kind: 'action-denied', action, evidence } as const
    return succeed({ message, source, outcome: { kind: 'denied', evidence } })
  }

  private async resultTold(
    read: LoopRecordRead,
    call: number,
    act: LoopAct,
    consumption: ConsumptionId,
    action: Action,
  ): Promise<Outcome<Told, Failure>> {
    const { host } = this
    const entry = await this.receivedAs(consumption, 'result')
    if ('failure' in entry) return entry
    const { material: source, ...expected } = entry.ok
    const material = await host.deps.materials.read({ ...host.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
    const received = entry.ok.delivery
    if (
      delivery?.kind !== 'result' ||
      received.producer !== 'tool' ||
      received.key.kind !== 'result'
    )
      throw new TypeError(`the result of ${act.action} is not readable`)
    const result = toolResultOf(host.access.tenant, received.key.reference, delivery)
    if (result.producer.kind !== 'tool') throw new TypeError(`${act.action} has no tool call`)
    const content = await adoptedContent(host, read, call, delivery.value.content)
    if ('failure' in content) return content
    const message = toolResultCandidate(host.execution, action, {
      content: content.ok,
      terminal: delivery.terminal,
      ...factsOf(delivery.value, act.verdict),
    })
    const outcome = { kind: 'executed', result, terminal: delivery.terminal } as const
    const told = { kind: 'tool-result', action: act.action, call: result.producer.call, result }
    return succeed({ message, source: told as Told['source'], outcome })
  }

  private denial(read: LoopRecordRead, call: number, act: LoopAct, action: Action): Message {
    const { execution } = this.host
    const { slot, verdict } = act
    if (slot?.kind === 'refused') return answeredCandidate(execution, action, slot.reason)
    if (verdict?.kind !== 'denied') throw new TypeError(`${act.action} is denied unjudged`)
    if (verdict.by === 'tool-requests') return answeredCandidate(execution, action, verdict.reason)
    if (verdict.category === 'extension')
      return deniedCandidate(execution, action, { category: 'extension', words: verdict.reason })
    const place = admissionPlace(call, act.action)
    const last = this.host.cards.rounds(this.host.folded(read), place).at(-1)
    const words = verdict.category === 'guidance' ? guidanceWords(read, last) : null
    return deniedCandidate(execution, action, { category: verdict.category, words })
  }

  private async placeholderOf(
    batch: BatchCall,
    index: number,
    entry: ReceivedEntry,
    verdict: LoopVerdict | null,
  ) {
    const { host } = this
    const { material: source, ...expected } = entry
    const material = await host.deps.materials.read({ ...host.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
    if (delivery?.kind !== 'placeholder')
      throw new TypeError(`the placeholder of call ${batch.call} is not readable`)
    const proposed = await this.proposed(batch, index, verdict)
    if ('failure' in proposed) return proposed
    const { delivery: received } = entry
    if (received.producer !== 'tool' || received.key.kind !== 'placeholder')
      throw new TypeError(`call ${batch.call} takes a placeholder that is not one`)
    const tool = resolveToolInvocationRef(received.key.reference, host.access.tenant)
    if ('failure' in tool) throw new TypeError(`call ${batch.call} names no tool call`)
    const { call } = tool.ok
    return succeed({
      message: placeholderCandidate(host.execution, proposed.ok.act, delivery),
      call,
      result: toolPlaceholderProduced(call, delivery),
      asked: proposed.ok,
      reference: String(received.key.reference),
    })
  }

  async answer(view: LoopRecordView, call: number): Promise<Outcome<LoopData, Failure>> {
    const batch = batchAt(view, call)
    const request = batch.request as Readonly<{ ids: readonly string[] }>
    const outcomes: LoopData[] = []
    for (const [index, act] of view.acts.filter(item => item.call === call).entries()) {
      const id = request.ids[index] ?? null
      const outcome = await this.outcome(batch, index, act)
      if ('failure' in outcome) return outcome
      outcomes.push({ id, ...outcome.ok })
    }
    return succeed({ outcomes })
  }

  private async outcome(
    batch: BatchCall,
    index: number,
    act: LoopAct,
  ): Promise<Outcome<Fields, Failure>> {
    const { slot, verdict } = act
    switch (slot?.kind) {
      case 'refused':
        return succeed({ kind: 'denied', ok: false, text: slot.reason })
      case 'denied':
        return succeed({
          kind: 'denied',
          ok: false,
          text: verdict?.kind === 'denied' ? verdict.reason : '',
        })
      case 'background':
        return this.backgroundOutcome(batch, index, act)
      case 'received':
        return this.resultOutcome(act, slot.consumption)
      default:
        throw new TypeError(`${act.action} is answered without a slot`)
    }
  }

  // What came in is read back by the consumption it came under: the effect may be released by now.
  private async receivedAs(consumption: ConsumptionId, kind: 'placeholder' | 'result') {
    const received = await this.host.deps.entries.receivedOf({ ...this.host.at(), consumption })
    if ('failure' in received) return received
    const entry = received.ok.find(
      item => item.delivery.producer === 'tool' && item.delivery.key.kind === kind,
    )
    if (entry === undefined) throw new TypeError(`${consumption} holds no ${kind}`)
    return succeed(entry)
  }

  private async backgroundOutcome(
    batch: BatchCall,
    index: number,
    act: LoopAct,
  ): Promise<Outcome<Fields, Failure>> {
    const entry = await this.receivedAs(
      toolConsumption(this.host.execution, act.action),
      'placeholder',
    )
    if ('failure' in entry) return entry
    const notice = await this.placeholderOf(batch, index, entry.ok, act.verdict)
    if ('failure' in notice) return notice
    const { message, asked, call, reference } = notice.ok
    const text = message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))
    const went = await this.destinationOf(asked, call)
    if ('failure' in went) return went
    return succeed({
      kind: 'background',
      ok: true,
      text: text.join(''),
      ...went.ok,
      call: reference,
    })
  }

  private async destinationOf(
    asked: ActCall,
    call: ToolCallId,
  ): Promise<Outcome<Readonly<Record<string, LoopData>>, Failure>> {
    const ports = this.host.deps.destinations
    if (ports === undefined) return succeed({})
    const given = JSON.parse(asked.effectiveArguments) as LoopData
    const told = await ports.of({
      ...this.host.access,
      tool: asked.original.name,
      arguments: given,
      call,
    })
    return 'failure' in told ? told : succeed(told.ok ?? {})
  }

  private async resultOutcome(
    act: LoopAct,
    consumption: ConsumptionId,
  ): Promise<Outcome<Fields, Failure>> {
    const delivery = await this.resultOf(act, consumption)
    if ('failure' in delivery) return delivery
    return succeed({ kind: 'result', ...(toolAnswer(delivery.ok) as Fields) })
  }

  /** What Tool gave for an action whose result came in. */
  async resultOf(act: LoopAct, consumption: ConsumptionId): Promise<Outcome<Resulted, Failure>> {
    const entry = await this.receivedAs(consumption, 'result')
    if ('failure' in entry) return entry
    const { material: source, ...expected } = entry.ok
    const material = await this.host.deps.materials.read({ ...this.host.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(this.host.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result of ${act.action} is not readable`)
    return succeed(delivery)
  }
}

type Fields = Readonly<{ [key: string]: LoopData }>
type Resulted = Extract<
  NonNullable<ReturnType<typeof readToolDeliveryMaterial>>,
  { kind: 'result' }
>
type Told = Readonly<{
  message: Message
  source: MessageAt['source']
  outcome:
    | Readonly<{ kind: 'executed'; result: ProducedResult; terminal: ToolTerminal }>
    | Readonly<{ kind: 'denied'; evidence: DurableEvidence }>
    | null
}>

const DENIED = { kind: 'denied' } as const
const REJECTED = { kind: 'message-rejected' } as const

const UNANSWERED = {
  'not-taken':
    'The tool call did not run: the tool never took it. Make it again if you still need it.',
  lost: 'The tool call was lost: no result will come for it, and whether it did its work is not known. Check its effect before you make it again.',
} as const

function judgedAs(act: Action, verdict: LoopVerdict | null): Action {
  const admission = verdict?.admission ?? null
  if (verdict === null || admission === null || admission.notice === null) return act
  const { evidence, notice } = admission
  const { request } = verdict.kind === 'allowed' ? verdict : { request: null }
  return {
    ...act,
    judgment:
      request === null
        ? { kind: 'denied', evidence, notice }
        : { kind: 'allowed', evidence, request, notice },
  }
}

function batchAt(view: LoopRecordView, call: number): BatchCall {
  const found = view.calls[call - 1]
  if (found?.kind !== 'asked' || found.target.kind !== 'act')
    throw new TypeError(`call ${call} is no batch`)
  return { ...found, target: found.target }
}

function sendableRun(
  view: LoopRecordView,
  call: number,
  acts: readonly LoopAct[],
): readonly number[] {
  const sent = new Set<ActionId>()
  for (;;) {
    const next = loopSendable(simulated(view, acts, sent), call)[0]
    if (next === undefined) return [...acts.keys()].filter(index => sent.has(acts[index]!.action))
    const index = acts.findIndex(act => act.call === call && act.action === next)
    sent.add(next)
    const act = acts[index] as LoopAct
    if (act.verdict?.kind !== 'allowed' || !act.verdict.concurrent)
      return [...acts.keys()].filter(at => sent.has(acts[at]!.action))
  }
}

const simulated = (
  view: LoopRecordView,
  acts: readonly LoopAct[],
  sent: ReadonlySet<ActionId>,
): LoopRecordView => ({
  ...view,
  acts: view.acts.map(act =>
    act.call !== acts[0]?.call || !sent.has(act.action) ? act : { ...act, sent: true },
  ),
})
