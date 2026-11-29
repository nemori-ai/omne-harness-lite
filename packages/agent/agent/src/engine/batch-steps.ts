import type { ContentBlock } from '@omne-harness/content-block'
import { resolveToolInvocationRef, type ToolDefinition } from '@omne-harness/tool-contract'
import {
  loopSendable,
  type ActionId,
  type AdmissionDecision,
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
  type LoopVerdict,
  type PendingCall,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { askTool } from '../loop/contact.ts'
import { toolConsumption } from '../loop/identities.ts'
import {
  deniedCandidate,
  placeholderCandidate,
  toolRequestMaterial,
  toolResultCandidate,
  uncheckedCandidate,
} from '../loop/tools.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import type { LoopDrive, Step } from './drive.ts'
import { askedAction, type ActCall } from './model-call.ts'
import { admissionPlace, admitAsking, chosenArguments } from './admission-steps.ts'
import { conclusionsOf, effectOf, rewrittenArguments, vetoReason } from './passes.ts'
import { toolAnswer } from './reading.ts'
import { loopConsumer } from './requests.ts'
import { toolResultOf } from './result-steps.ts'

// A batch is the actions of one model reply: each is judged on its own, then the denied take their slots and the
// allowed go out in the order named. The batch is fed by its slots.

export type BatchCall = Extract<LoopCall, { kind: 'asked' }> & Readonly<{ target: LoopActTarget }>
type Sent = Readonly<{ act: LoopAct; effect: EffectIntent; index: number }>

export class BatchSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly contacted = new Set<ActionId>()

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async next(read: LoopRecordRead, view: LoopRecordView, batch: BatchCall): Promise<Step> {
    const acts = view.acts.filter(act => act.call === batch.call)
    for (const [index, act] of acts.entries()) {
      if (act.verdict !== null) continue
      const step = await this.judge(read, view, batch, index)
      if (step !== 'idle') return step
    }
    if (acts.some(act => act.verdict === null)) return 'idle'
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

  // An action's chain runs first; admission then judges the arguments the chain left.
  private async judge(
    read: LoopRecordRead,
    view: LoopRecordView,
    batch: BatchCall,
    index: number,
  ): Promise<Step> {
    const { host } = this
    const { call } = batch
    const proposed = await this.proposed(batch, index)
    if ('failure' in proposed) return { kind: 'lost', failure: proposed.failure }
    const { action, original, effectiveArguments } = proposed.ok
    const verdict = (value: LoopVerdict) =>
      host.commit(read, call, `judged-${index}`, {
        append: [{ kind: 'judged', call, action, verdict: value }],
      })
    const denied = (
      by: string,
      reason: string,
      category: Extract<LoopVerdict, { kind: 'denied' }>['category'],
    ) => verdict({ kind: 'denied', by, reason, category })
    const requests = host.deps.toolRequests
    if (requests === undefined)
      return denied('assembly', 'no trusted Tool request source is assembled', null)
    const consumer = loopConsumer(host.execution, action)
    const input = { ...host.at(), action, original, effectiveArguments, consumer }
    const described = await requests.describe(input)
    if ('failure' in described) return host.unless(described.failure)
    if (described.ok.kind === 'answered') return denied('tool-requests', described.ok.text, null)
    const place = { id: `${action}/before_action`, action, position: 'before_action' as const }
    const before = await host.pass(
      read,
      call,
      action,
      { ...place, dimension: null, purpose: null },
      {
        action,
        original,
        effectiveArguments,
        definition: described.ok.definition,
        batch: batch.target.actions,
      },
    )
    if (typeof before !== 'object' || !('effect' in before)) return before
    if (before.effect.route === 'vetoed')
      return denied('extension', vetoReason(before.effect), 'rule')
    const judged = await admitAsking(host, read, view, admissionPlace(call, action), {
      action,
      original,
      effectiveArguments: rewrittenArguments(before.effect) ?? effectiveArguments,
      definition: described.ok.definition.adoption,
    })
    if (judged.kind === 'step') return judged.step
    if (judged.kind === 'refused') return denied('admission', judged.reason, judged.category)
    const judgedAs = verdictOf(judged.decision, described.ok.concurrent === true)
    return judgedAs === null ? 'idle' : verdict(judgedAs)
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
    const message =
      verdict.category === null
        ? uncheckedCandidate(this.host.execution, act)
        : deniedCandidate(this.host.execution, act, { category: verdict.category, words: null })
    return this.host.commit(read, call, `denied-${index}`, {
      append: [{ kind: 'slot', call, action, slot: { kind: 'denied' } }],
      ...this.host.said(call, message, index),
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
    if (this.contacted.has(act.action)) return 'idle'
    const asked = await askTool(this.host.deps, this.host.access, pending)
    if ('failure' in asked) return this.host.unless(asked.failure)
    this.contacted.add(act.action)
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
    return this.host.commit(read, batch.call, `background-${index}`, {
      append: [
        { kind: 'slot', call: batch.call, action: act.action, slot: { kind: 'background' } },
      ],
      ...this.host.said(batch.call, notice.ok, index),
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
    return host.results.present(
      read,
      batch.call,
      entry.consumption,
      result,
      rewritten ?? candidate,
      {
        entry: slot,
        index,
      },
    )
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
    return succeed(
      placeholderCandidate(host.execution, proposed.ok.act, tool.ok.call, delivery.source),
    )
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
    const text = notice.ok.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))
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

function verdictOf(
  decision: Exclude<AdmissionDecision, { kind: 'need-decision' }>,
  concurrent: boolean,
): LoopVerdict | null {
  switch (decision.kind) {
    case 'allow':
      return { kind: 'allowed', concurrent }
    case 'deny':
      return {
        kind: 'denied',
        by: 'admission',
        reason: decision.reason,
        category: decision.category,
      }
    default:
      return null
  }
}

function batchAt(view: LoopRecordView, call: number): BatchCall {
  const found = view.calls[call - 1]
  if (found?.kind !== 'asked' || found.target.kind !== 'act')
    throw new TypeError(`call ${call} is no batch`)
  return { ...found, target: found.target }
}
