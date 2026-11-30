import type { ContentBlock } from '@omne-harness/content-block'
import { resolveToolInvocationRef, type ToolDefinition } from '@omne-harness/tool-contract'
import type { Message } from '@omne-harness/message'
import {
  loopSendable,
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
  type PendingCall,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { agentEvidence, toolConsumption } from '../loop/identities.ts'
import {
  answeredCandidate,
  deniedCandidate,
  placeholderCandidate,
  toolPlaceholderProduced,
  toolResultCandidate,
  uncheckedCandidate,
} from '../loop/tools.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import { slotIndex, type OutsideCall, type Stance, type Unanswered } from './call-life.ts'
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
    if ('failure' in proposed) return this.host.unless(proposed.failure)
    const { action, act } = proposed.ok
    if (verdict?.kind !== 'denied') throw new TypeError(`call ${call} denies ${action} unjudged`)
    const last = this.host.cards.rounds(this.host.folded(read), admissionPlace(call, action)).at(-1)
    const words = verdict.category === 'guidance' ? guidanceWords(read, last) : null
    const { execution } = this.host
    const message =
      verdict.by === 'tool-requests'
        ? answeredCandidate(execution, act, verdict.reason)
        : verdict.category === null
          ? uncheckedCandidate(execution, act)
          : deniedCandidate(execution, act, { category: verdict.category, words })
    const evidence = agentEvidence(`${this.host.execution}/${action}/denied`, verdict)
    return this.answered(read, call, index, { action, message, evidence, slot: { kind: 'denied' } })
  }

  async unanswered(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    { why, reason }: Unanswered,
    stance: Stance,
  ): Promise<Step> {
    const { call, action } = owed
    const index = slotIndex(view, owed)
    const slot = { kind: 'refused', reason: UNANSWERED[why] } as const
    if (stance === 'closing')
      return this.host.commit(read, call, `refused-${index}`, {
        append: [{ kind: 'slot', call, action, slot }],
      })
    const proposed = await this.proposed(batchAt(view, call), index)
    if ('failure' in proposed) return this.host.unless(proposed.failure)
    const { execution } = this.host
    const { act } = proposed.ok
    const message =
      why === 'refused'
        ? deniedCandidate(execution, act, { category: 'rule', words: null })
        : answeredCandidate(execution, act, UNANSWERED[why])
    const evidence = agentEvidence(`${execution}/${action}/${why}`, reason)
    return this.answered(read, call, index, { action, message, evidence, slot })
  }

  private async answered(
    read: LoopRecordRead,
    call: number,
    index: number,
    { action, message, evidence, slot }: Answered,
  ): Promise<Step> {
    const source = { kind: 'action-denied' as const, action, evidence }
    const said = await this.host.messages.say(
      read,
      { call, slot: `message-${index}`, source },
      message,
    )
    if (!isSaid(said)) return said
    return this.host.commit(read, call, `${slot.kind}-${index}`, {
      append: [{ kind: 'slot', call, action, slot }],
      ...said.parts,
    })
  }

  private async send(read: LoopRecordRead, batch: BatchCall, index: number): Promise<Step> {
    const { host } = this
    const { call } = batch
    const proposed = await this.proposed(batch, index)
    if ('failure' in proposed) return this.host.unless(proposed.failure)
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
    const sent: LoopRecordEntry = { kind: 'sent', call, action }
    const verdicts = host.folded(read).acts.flatMap(act => (act.call === call ? [act.verdict] : []))
    const batchDecision = agentEvidence(`${host.execution}/loop/call-${call}/batch`, verdicts)
    const request = { ...prepared.ok, batchDecision }
    return host.life.intend(read, call, `sent-${index}`, action, request, sent)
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
    owed: OutsideCall,
    stance: Stance,
  ): Promise<Step> {
    const underway = answering(read, owed)
    if (underway !== null) return this.unanswered(read, view, owed, underway, stance)
    const standing = await this.host.life.stand(read, view, owed, stance)
    switch (standing.kind) {
      case 'moved':
        return standing.step
      case 'held':
      case 'unknown':
        return 'idle'
      case 'unanswered':
        return this.host.life.unanswered(read, view, owed, standing, stance)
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
      ? this.background(read, batch, sent, standing.entry)
      : this.result(read, batch, sent, effect.pending, standing.entry)
  }

  private async background(
    read: LoopRecordRead,
    batch: BatchCall,
    { act, index }: Sent,
    entry: ReceivedEntry,
  ): Promise<Step> {
    const notice = await this.placeholderOf(batch, index, entry)
    if ('failure' in notice) return this.host.unless(notice.failure)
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
    if ('failure' in material) return this.host.unless(material.failure)
    const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result of ${act.action} is not readable`)
    const result = toolResultOf(host.access.tenant, pending.reference, delivery)
    const proposed = await this.proposed(batch, index)
    if ('failure' in proposed) return this.host.unless(proposed.failure)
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

const UNANSWERED = {
  refused: 'The tool refused the call.',
  'not-taken': 'The tool call did not run: the tool never took it.',
  lost: 'The tool call was lost: no result will come for it.',
} as const

// A sent action whose answer the record holds prepared is being answered: it is finished from the record, Tool unasked.
function answering(read: LoopRecordRead, owed: OutsideCall): Unanswered | null {
  const source = read.handoff?.source
  if (source?.kind !== 'action-denied' || source.action !== owed.action) return null
  const why = WHYS.find(item => source.evidence.record.endsWith(`/${item}`))
  return why === undefined ? null : { kind: 'unanswered', why, reason: UNANSWERED[why] }
}

const WHYS = ['refused', 'not-taken', 'lost'] as const

type Answered = Readonly<{
  action: ActionId
  message: Message
  evidence: DurableEvidence
  slot: Extract<LoopRecordEntry, { kind: 'slot' }>['slot']
}>

function batchAt(view: LoopRecordView, call: number): BatchCall {
  const found = view.calls[call - 1]
  if (found?.kind !== 'asked' || found.target.kind !== 'act')
    throw new TypeError(`call ${call} is no batch`)
  return { ...found, target: found.target }
}
