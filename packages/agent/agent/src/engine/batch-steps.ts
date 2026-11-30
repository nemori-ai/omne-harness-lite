import type { ContentBlock } from '@omne-harness/content-block'
import { resolveToolInvocationRef, type ToolDefinition } from '@omne-harness/tool-contract'
import {
  loopSendable,
  type ActionId,
  type ConsumptionId,
  type EffectIntent,
  type Failure,
  type LoopAct,
  type LoopActTarget,
  type LoopCall,
  type LoopData,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { askTool } from '../loop/contact.ts'
import { agentEvidence, toolConsumption } from '../loop/identities.ts'
import {
  deniedCandidate,
  placeholderCandidate,
  toolPlaceholderProduced,
  toolRequestMaterial,
  toolResultCandidate,
  uncheckedCandidate,
} from '../loop/tools.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import type { LoopDrive, Step } from './drive.ts'
import { askedAction, type ActCall } from './model-call.ts'
import { admissionPlace, chosenArguments, guidanceWords } from './admission-steps.ts'
import { BatchJudging } from './batch-judging.ts'
import { isSaid } from './message-steps.ts'
import { conclusionsOf, effectOf, rewrittenArguments } from './passes.ts'
import { toolAnswer } from './reading.ts'
import { loopConsumer } from './requests.ts'
import { toolResultOf } from './result-steps.ts'

// A batch is the actions of one model reply: each is judged on its own, then the denied take their slots and the
// allowed go out in the order named. The batch is fed by its slots.

export type BatchCall = Extract<LoopCall, { kind: 'asked' }> & Readonly<{ target: LoopActTarget }>
type Sent = Readonly<{ act: LoopAct; effect: EffectIntent; index: number }>

export class BatchSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  private readonly judging: BatchJudging<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
    this.judging = new BatchJudging(host, this)
  }

  async next(read: LoopRecordRead, view: LoopRecordView, batch: BatchCall): Promise<Step> {
    const acts = view.acts.filter(act => act.call === batch.call)
    if (acts.some(act => act.verdict === null)) return this.judging.judge(read, view, batch)
    const denied = acts.findIndex(act => act.verdict?.kind === 'denied' && act.slot === null)
    if (denied >= 0) return this.deny(read, batch, acts[denied]!, denied)
    const [first] = loopSendable(view, batch.call)
    if (first !== undefined)
      return this.send(
        read,
        batch,
        acts.findIndex(act => act.action === first),
      )
    if (acts.some(act => act.slot === null)) return 'idle'
    return this.host.commit(read, batch.call, 'fed', {
      append: [{ kind: 'fed', call: batch.call, answer: { kind: 'slots' } }],
    })
  }

  async proposed(batch: BatchCall, index: number): Promise<Outcome<ActCall, Failure>> {
    const found = await askedAction(this.host.deps, this.host.at(), batch.request, index)
    if ('failure' in found) return found
    if (found.ok === null)
      throw new TypeError(`call ${batch.call} acts action ${index}, which no model call proposed`)
    return succeed(found.ok)
  }

  private async deny(
    read: LoopRecordRead,
    batch: BatchCall,
    { verdict }: LoopAct,
    index: number,
  ): Promise<Step> {
    const { call } = batch
    const proposed = await this.proposed(batch, index)
    if ('failure' in proposed) return { kind: 'lost', failure: proposed.failure }
    const { action, act } = proposed.ok
    if (verdict?.kind !== 'denied') throw new TypeError(`call ${call} denies ${action} unjudged`)
    const last = this.host.cards.rounds(this.host.folded(read), admissionPlace(call, action)).at(-1)
    const words = verdict.category === 'guidance' ? guidanceWords(read, last) : null
    const message =
      verdict.category === null
        ? uncheckedCandidate(this.host.execution, act)
        : deniedCandidate(this.host.execution, act, { category: verdict.category, words })
    const evidence = agentEvidence(`${this.host.execution}/${action}/denied`, verdict)
    const source = { kind: 'action-denied' as const, action, evidence }
    const said = await this.host.messages.say(
      read,
      { call, slot: `message-${index}`, source },
      message,
    )
    if (!isSaid(said)) return said
    return this.host.commit(read, call, `denied-${index}`, {
      append: [{ kind: 'slot', call, action, slot: { kind: 'denied' } }],
      ...said.parts,
    })
  }

  private async send(read: LoopRecordRead, batch: BatchCall, index: number): Promise<Step> {
    const { host } = this
    const { call } = batch
    const proposed = await this.proposed(batch, index)
    if ('failure' in proposed) return { kind: 'lost', failure: proposed.failure }
    const { action, original } = proposed.ok
    const requests = host.deps.toolRequests
    if (requests === undefined) throw new TypeError(`call ${call} sends with no request source`)
    const consumer = loopConsumer(host.execution, action)
    const input = { ...host.at(), action, original, consumer }
    const described = await requests.describe({
      ...input,
      effectiveArguments: proposed.ok.effectiveArguments,
    })
    if ('failure' in described) return host.unless(described.failure)
    if (described.ok.kind !== 'tool') return host.halt('invariant', `${action}: no longer a tool`)
    const effectiveArguments = this.leftBy(read, batch, proposed.ok, described.ok.definition)
    const definition = described.ok.definition.adoption
    const prepared = await requests.prepare({ ...input, effectiveArguments, definition })
    if ('failure' in prepared) return host.unless(prepared.failure)
    const fixed = await host.deps.materials.preserve({
      ...host.at(),
      identity: `${host.execution}/${action}/request`,
      consumer,
      value: toolRequestMaterial(prepared.ok),
      readers: 'until-release',
    })
    if ('failure' in fixed) return host.unless(fixed.failure)
    const pending: PendingCall = {
      kind: 'tool',
      purpose: 'action',
      association: 'intent',
      action,
      consumption: toolConsumption(host.execution, action),
      position: consumer,
      fixed: fixed.ok,
    }
    return host.commit(read, call, `sent-${index}`, {
      append: [{ kind: 'sent', call, action }],
      effects: [{ action, pending, authority: host.authority }],
    })
  }

  // The arguments go out as the before-call pass left them: recomputed from its recorded conclusions.
  private leftBy(
    read: LoopRecordRead,
    batch: BatchCall,
    { action, original, effectiveArguments }: ActCall,
    definition: ToolDefinition,
  ): string {
    const before = this.host
      .folded(read)
      .passes.find(
        pass =>
          pass.call === batch.call && pass.point === 'before_action' && pass.action === action,
      )
    if (before?.outcome !== 'go') throw new TypeError(`${action} is sent before its pass went on`)
    const subject = {
      action,
      original,
      effectiveArguments,
      definition,
      batch: batch.target.actions,
    }
    const effect = effectOf(subject, conclusionsOf(read.entries, before))
    return (
      chosenArguments(
        read,
        this.host.cards.rounds(this.host.folded(read), admissionPlace(batch.call, action)).at(-1),
      ) ??
      rewrittenArguments(effect) ??
      effectiveArguments
    )
  }

  async settle(
    read: LoopRecordRead,
    view: LoopRecordView,
    act: LoopAct,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    const batch = batchAt(view, act.call)
    const index = view.acts.filter(item => item.call === act.call).indexOf(act)
    const effect = read.effects.find(item => item.action === act.action)
    if (effect?.pending.kind !== 'tool')
      throw new TypeError(`${act.action} was sent without its tool effect`)
    const sent = { act, effect, index }
    const { pending } = effect
    if (pending.association === 'intent') return this.invoke(read, batch, sent, open)
    const received = await this.host.deps.entries.receivedOf({
      ...this.host.at(),
      consumption: pending.consumption,
    })
    if ('failure' in received) return { kind: 'lost', failure: received.failure }
    const delivered = (kind: 'placeholder' | 'result') =>
      received.ok.find(item => item.delivery.producer === 'tool' && item.delivery.key.kind === kind)
    const placeholder = delivered('placeholder')
    if (placeholder !== undefined) return this.background(read, batch, sent, placeholder)
    const result = delivered('result')
    if (result !== undefined) return this.result(read, batch, sent, pending, result)
    if (this.host.contacted.has(act.action)) return 'idle'
    const asked = await askTool(this.host.deps, this.host.access, pending)
    if ('failure' in asked) return this.host.unless(asked.failure)
    this.host.contacted.add(act.action)
    return asked.ok === 'not-accepted' ? this.invoke(read, batch, sent, open) : 'idle'
  }

  private async invoke(
    read: LoopRecordRead,
    batch: BatchCall,
    { act, effect, index }: Sent,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    const invoked = await this.host.invoke(effect)
    if (typeof invoked !== 'object' || invoked.kind === 'lost') return invoked
    if (invoked.kind === 'rejected')
      return this.host.commit(read, batch.call, `refused-${index}`, {
        append: [
          {
            kind: 'slot',
            call: batch.call,
            action: act.action,
            slot: { kind: 'refused', reason: JSON.stringify(invoked.failure) },
          },
        ],
      })
    return this.host.keepAssociation(read, batch.call, invoked.accepted, open, `accepted-${index}`)
  }

  private async background(
    read: LoopRecordRead,
    batch: BatchCall,
    { act, index }: Sent,
    entry: ReceivedEntry,
  ): Promise<Step> {
    const notice = await this.placeholderOf(batch, index, entry)
    if ('failure' in notice) return { kind: 'lost', failure: notice.failure }
    const { message, call, result } = notice.ok
    const source = { kind: 'tool-result' as const, action: act.action, call, result }
    const at = { call: batch.call, slot: `message-${index}`, source }
    const said = await this.host.messages.say(read, at, message)
    if (!isSaid(said)) return said
    return this.host.commit(read, batch.call, `background-${index}`, {
      append: [
        { kind: 'slot', call: batch.call, action: act.action, slot: { kind: 'background' } },
      ],
      ...said.parts,
    })
  }

  // A result fills its slot only after the action's pass after it ended: its candidate may be rewritten there.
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
    if ('failure' in material) return { kind: 'lost', failure: material.failure }
    const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result of ${act.action} is not readable`)
    const result = toolResultOf(host.access.tenant, pending.reference, delivery)
    const proposed = await this.proposed(batch, index)
    if ('failure' in proposed) return { kind: 'lost', failure: proposed.failure }
    const candidate = toolResultCandidate(host.execution, proposed.ok.act, delivery.value.content)
    const id = act.action
    const place = { id: `${id}/after_action`, action: id, position: 'after_action' } as const
    const executed = { kind: 'executed' as const, result, terminal: delivery.terminal }
    const subject = { action: id, candidate, outcome: executed }
    const each = { ...place, dimension: { scope: 'each' as const }, purpose: null }
    const passed = await host.pass(read, batch.call, id, each, subject)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    const rewritten = (passed.effect.subject as Readonly<{ candidate?: typeof candidate }>)
      .candidate
    const slot: LoopRecordEntry = {
      kind: 'slot',
      call: batch.call,
      action: id,
      slot: { kind: 'received', consumption: entry.consumption },
    }
    if (result.producer.kind !== 'tool') throw new TypeError(`${id} has no tool call`)
    const said = {
      message: rewritten ?? candidate,
      at: {
        call: batch.call,
        slot: `message-${index}`,
        source: { kind: 'tool-result' as const, action: id, call: result.producer.call, result },
      },
    }
    return host.results.present(read, batch.call, entry.consumption, result, said, {
      entry: slot,
      index,
    })
  }

  private async placeholderOf(batch: BatchCall, index: number, entry: ReceivedEntry) {
    const { host } = this
    const { material: source, ...expected } = entry
    const material = await host.deps.materials.read({ ...host.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
    if (delivery?.kind !== 'placeholder')
      throw new TypeError(`the placeholder of call ${batch.call} is not readable`)
    const proposed = await this.proposed(batch, index)
    if ('failure' in proposed) return proposed
    const { delivery: received } = entry
    if (received.producer !== 'tool' || received.key.kind !== 'placeholder')
      throw new TypeError(`call ${batch.call} takes a placeholder that is not one`)
    const tool = resolveToolInvocationRef(received.key.reference, host.access.tenant)
    if ('failure' in tool) throw new TypeError(`call ${batch.call} names no tool call`)
    const { call } = tool.ok
    return succeed({
      message: placeholderCandidate(host.execution, proposed.ok.act, call, delivery.source),
      call,
      result: toolPlaceholderProduced(call, delivery),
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
    const notice = await this.placeholderOf(batch, index, entry.ok)
    if ('failure' in notice) return notice
    const text = notice.ok.message.blocks.flatMap(block =>
      block.kind === 'text' ? [block.text] : [],
    )
    return succeed({ kind: 'background', ok: true, text: text.join('') })
  }

  private async resultOutcome(
    act: LoopAct,
    consumption: ConsumptionId,
  ): Promise<Outcome<Fields, Failure>> {
    const entry = await this.receivedAs(consumption, 'result')
    if ('failure' in entry) return entry
    const { material: source, ...expected } = entry.ok
    const material = await this.host.deps.materials.read({ ...this.host.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(this.host.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result of ${act.action} is not readable`)
    return succeed({ kind: 'result', ...(toolAnswer(delivery) as Fields) })
  }
}

type Fields = Readonly<{ [key: string]: LoopData }>

function batchAt(view: LoopRecordView, call: number): BatchCall {
  const found = view.calls[call - 1]
  if (found?.kind !== 'asked' || found.target.kind !== 'act')
    throw new TypeError(`call ${call} is no batch`)
  return { ...found, target: found.target }
}
