import type { ContentBlock } from '@omne-harness/content-block'
import {
  loopObligations,
  type ActionId,
  type EffectIntent,
  type LoopObligation,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import { askTool } from '../loop/contact.ts'
import { fixedRequestOf } from '../loop/tools.ts'
import type { LoopDrive, Step } from './drive.ts'

export type Standing =
  | Readonly<{ kind: 'arrived'; entry: ReceivedEntry }>
  | Readonly<{ kind: 'placeholder'; entry: ReceivedEntry }>
  | Readonly<{ kind: 'held' }>
  | Readonly<{ kind: 'unanswered'; why: 'refused' | 'not-taken' | 'lost'; reason: string }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'moved'; step: Step }>

/** Advancing may hand a call over again; closing (a cancel, a fault) takes a callee's authoritative no as the answer. */
export type Stance = 'advancing' | 'closing'

export type OutsideCall = Extract<LoopObligation, { action: ActionId }>
type ToolPending = Extract<PendingCall, { kind: 'tool' }>
type Invoked =
  | Exclude<Step, 'progress' | 'ended'>
  | Readonly<{ kind: 'rejected'; failure: unknown }>
  | Readonly<{ kind: 'accepted'; accepted: EffectIntent }>

export const openActions = (view: LoopRecordView): ReadonlySet<ActionId> =>
  new Set(loopObligations(view).flatMap(owed => ('action' in owed ? [owed.action] : [])))

const slotIndex = (view: LoopRecordView, owed: OutsideCall): number =>
  view.acts.filter(act => act.call === owed.call).findIndex(act => act.action === owed.action)

const MODEL_ANSWERS = {
  lost: { ok: false, lost: true, text: 'the model call was lost', actions: [] },
  'not-taken': { ok: false, text: 'the model took no call', actions: [] },
} as const

export class CallLife<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  /** The tool calls this drive asked Tool about: a hint, asked again at each quiet check, gone with the drive. */
  readonly asked = new Set<ActionId>()

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async stand(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    stance: Stance,
  ): Promise<Standing> {
    const effect = read.effects.find(item => item.action === owed.action)
    if (effect === undefined) throw new TypeError(`call ${owed.call} was issued without its effect`)
    const { pending } = effect
    if (pending.kind === 'model') return this.host.models.stand(read, owed.call, pending, stance)
    if (pending.association === 'intent') return this.handOver(read, view, owed, effect)
    const received = await this.host.deps.entries.receivedOf({
      ...this.host.at(),
      consumption: pending.consumption,
    })
    if ('failure' in received)
      return { kind: 'moved', step: await this.host.unless(received.failure) }
    const delivered = (kind: 'placeholder' | 'result') =>
      received.ok.find(item => item.delivery.producer === 'tool' && item.delivery.key.kind === kind)
    const placeholder = delivered('placeholder')
    if (placeholder !== undefined) return { kind: 'placeholder', entry: placeholder }
    const result = delivered('result')
    if (result !== undefined) return { kind: 'arrived', entry: result }
    return this.contact(read, view, owed, effect, pending, stance)
  }

  /** A call no result will come for is answered that way: the program's call is fed, an action gets its slot. */
  unanswered(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    standing: Extract<Standing, { kind: 'unanswered' }>,
  ): Promise<Step> {
    const { call, action } = owed
    if (owed.kind === 'act') {
      const slot = { kind: 'refused' as const, reason: standing.reason }
      return this.host.commit(read, call, `refused-${slotIndex(view, owed)}`, {
        append: [{ kind: 'slot', call, action, slot }],
      })
    }
    const value =
      owed.kind === 'model' && standing.why !== 'refused'
        ? MODEL_ANSWERS[standing.why]
        : { ok: false, text: standing.reason }
    const entry: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'inline', value } }
    const phase = standing.why === 'refused' ? 'rejected' : standing.why
    return this.host.commit(read, call, phase, { append: [entry] })
  }

  async quiet(read: LoopRecordRead | null): Promise<boolean> {
    const { host } = this
    if (read === null || host.dependency || host.controlsOwed) return false
    let asked = 0
    for (const { action, pending } of read.effects) {
      if (pending.kind === 'model') {
        const held = await host.models.holds(pending)
        if (held === false) return false
        if (held === true) asked += 1
        continue
      }
      if (pending.association !== 'associated' || !this.asked.has(action)) continue
      const answer = await askTool(host.deps, host.access, pending)
      asked += 1
      if ('failure' in answer || answer.ok === 'holding' || answer.ok === 'unknown') continue
      if (answer.ok === 'not-accepted') this.asked.delete(action)
      return false
    }
    return asked > 0
  }

  // Advancing asks Tool once per drive and hands a call it never took over again; closing asks until it says.
  private async contact(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    effect: EffectIntent,
    pending: Extract<ToolPending, { association: 'associated' }>,
    stance: Stance,
  ): Promise<Standing> {
    if (stance === 'closing' && pending.acceptance === 'accepted') return { kind: 'held' }
    if (stance === 'advancing' && this.asked.has(owed.action)) return { kind: 'held' }
    const asked = await askTool(this.host.deps, this.host.access, pending)
    if ('failure' in asked) return { kind: 'moved', step: await this.host.unless(asked.failure) }
    if (stance === 'advancing') this.asked.add(owed.action)
    switch (asked.ok) {
      case 'holding':
      case 'settled':
        return { kind: 'held' }
      case 'unknown':
        return stance === 'advancing' ? { kind: 'held' } : { kind: 'unknown' }
      case 'not-accepted':
        return stance === 'advancing'
          ? this.handOver(read, view, owed, effect)
          : { kind: 'unanswered', why: 'not-taken', reason: 'Tool took no call' }
    }
  }

  // An intent goes to Tool again as it was in either stance: Tool has no question for a call without a reference.
  private async handOver(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    effect: EffectIntent,
  ): Promise<Standing> {
    const invoked = await this.invoke(effect)
    if (invoked === 'idle') return { kind: 'unknown' }
    if (typeof invoked !== 'object' || invoked.kind === 'lost')
      return { kind: 'moved', step: invoked }
    if (invoked.kind === 'rejected')
      return { kind: 'unanswered', why: 'refused', reason: JSON.stringify(invoked.failure) }
    const phase = owed.kind === 'act' ? `accepted-${slotIndex(view, owed)}` : 'accepted'
    const open = openActions(view)
    const step = await this.associate(read, owed.call, invoked.accepted, open, phase)
    return { kind: 'moved', step }
  }

  private async invoke(effect: EffectIntent): Promise<Invoked> {
    const { pending } = effect
    if (pending.kind !== 'tool')
      throw new TypeError(`${effect.action} hands a non-tool effect to Tool`)
    const kept = await this.host.deps.materials.read({ ...this.host.access, source: pending.fixed })
    if ('failure' in kept) {
      const step = await this.host.unless(kept.failure)
      return step === 'progress' || step === 'ended' ? 'idle' : step
    }
    const request = fixedRequestOf(kept.ok)
    if (request === null)
      throw new TypeError(`${effect.action} keeps a Tool request that is not one`)
    // A hand-over whose answer is lost, or that Tool cannot answer now, is sent again as it was (Agent SPEC 245, 256).
    const { tools } = this.host.deps
    const lost = { kind: 'association-unknown' } as const
    const invoked = await tools.invoke({ ...this.host.access, request }).catch(() => lost)
    if (invoked.kind === 'association-unknown') return 'idle'
    if (invoked.kind === 'rejected' && invoked.failure.kind === 'unavailable') {
      const { dependency: owner, diagnostic } = invoked.failure
      const step = await this.host.unless({ kind: 'unavailable', owner, diagnostic })
      return step === 'progress' || step === 'ended' ? 'idle' : step
    }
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

  private associate(
    read: LoopRecordRead,
    call: number,
    accepted: EffectIntent,
    open: ReadonlySet<ActionId>,
    phase = 'accepted',
  ): Promise<Step> {
    return this.host.keep(read, call, phase, current => {
      const now = current.effects.find(item => item.action === accepted.action)?.pending
      if (now?.kind !== 'tool' || now.association !== 'intent') return null
      const waits = this.host.waitsOf(current, open, accepted)
      return { effects: [accepted], events: [{ kind: 'waiting', waits }] }
    })
  }
}
