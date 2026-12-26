import type { ContentBlock } from '@omne-harness/content-block'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  loopObligations,
  loopVoidable,
  type Failure,
  type ActionId,
  type EffectIntent,
  type LoopObligation,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import type { ToolFailure, ToolInvokeRequest, ToolRuntime } from '@omne-harness/tool-contract'
import { askTool } from '../contact.ts'
import { agentEvidence, toolConsumption } from '../identities.ts'
import { fixedRequestOf, toolRequestMaterial } from '../tool-calls.ts'
import type { LoopDrive, Step } from './drive.ts'
import { MODEL_NOT_TAKEN } from './graph-decider.ts'
import { keptRequestIdentity, loopConsumer } from './requests.ts'

const NO_RULE = 'No permission rule refused it.'
function notTaken(failure: ToolFailure): string {
  switch (failure.kind) {
    case 'invalid':
      return `The tool call did not run: ${failure.reason}. ${NO_RULE}`
    case 'unsupported':
      return `The tool call did not run: ${failure.reason}. Making the same call again will not help. ${NO_RULE}`
    case 'denied':
      return `The tool call did not run: this session may not make it (${failure.action}).`
    default:
      return `The tool call did not run: it was not taken (${failure.kind}). ${NO_RULE} Make it again if you still need it.`
  }
}

export type Unanswered = Extract<Standing, { kind: 'unanswered' }>
export type Standing =
  | Readonly<{ kind: 'arrived'; entry: ReceivedEntry }>
  | Readonly<{ kind: 'placeholder'; entry: ReceivedEntry; result: ReceivedEntry | null }>
  | Readonly<{ kind: 'held' }>
  | Readonly<{ kind: 'unanswered'; why: 'refused' | 'not-taken' | 'lost'; reason: string }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'moved'; step: Step }>

/** Advancing may hand a call over again; closing takes a callee's authoritative no as the answer; withdrawing also awaits outcomes. */
export type Stance = 'advancing' | 'closing' | 'withdrawing'

export type OutsideCall = Extract<LoopObligation, { action: ActionId }>
type ToolPending = Extract<PendingCall, { kind: 'tool' }>
type Invoked =
  | Exclude<Step, 'progress' | 'ended'>
  | Readonly<{ kind: 'rejected'; failure: ToolFailure }>
  | Readonly<{ kind: 'accepted'; accepted: EffectIntent }>

export function voidCause(
  intent: 'model' | 'tool' | null,
  why: Unanswered['why'],
): 'lost' | 'not-accepted' | null {
  if (intent === 'model') return why === 'refused' ? null : why === 'lost' ? 'lost' : 'not-accepted'
  return intent === 'tool' && why === 'refused' ? 'not-accepted' : null
}

export const outcomeOf = (
  standing: Extract<Standing, { kind: 'arrived' | 'placeholder' }>,
): ReceivedEntry | null => (standing.kind === 'arrived' ? standing.entry : standing.result)

export const outsideOwed = ({ calls }: Pick<LoopRecordView, 'calls'>) =>
  calls.flatMap(call =>
    call.kind === 'issued' && call.target.kind !== 'finish' && !call.fed && !call.held
      ? [{ ...call, target: call.target }]
      : [],
  )

export const openActions = (view: LoopRecordView): ReadonlySet<ActionId> =>
  new Set(loopObligations(view).flatMap(owed => ('action' in owed ? [owed.action] : [])))

export const slotIndex = (view: LoopRecordView, owed: OutsideCall): number =>
  view.acts.filter(act => act.call === owed.call).findIndex(act => act.action === owed.action)

type Placing<P> = Pick<ToolRuntime<P, ContentBlock>, 'placing'>
export const slotNamed = (slot: string | undefined): Readonly<{ slot?: string }> =>
  slot === undefined ? {} : { slot }

export async function slotOf<P>(
  tools: Placing<P>,
  input: Parameters<NonNullable<Placing<P>['placing']>>[0],
): Promise<string | undefined> {
  const said: unknown = await tools.placing?.(input)?.catch(() => undefined)
  return typeof said === 'string' && said !== '' ? said : undefined
}

const unbound = (effect: EffectIntent): EffectIntent => {
  const { pending } = effect
  if (pending.kind !== 'tool' || pending.association !== 'associated') return effect
  const { reference: _reference, acceptance: _acceptance, ...intent } = pending
  return { ...effect, pending: { ...intent, association: 'intent' } }
}

const MODEL_ANSWERS = {
  lost: { ok: false, lost: true, text: 'the model call was lost', actions: [] },
  'not-taken': { ok: false, text: MODEL_NOT_TAKEN, actions: [] },
} as const

export class CallLife<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  /** The tool calls this drive asked Tool about or Tool just took from it: asked again at each quiet check only. */
  readonly asked = new Set<ActionId>()
  /** The tool intents this drive wrote and has not lost track of: only their refusal is final (Agent SPEC 255). */
  private readonly made = new Set<ActionId>()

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
    if (pending.association === 'intent') return this.handOver(read, view, owed, effect, stance)
    const received = await this.host.deps.entries.receivedOf({
      ...this.host.at(),
      consumption: pending.consumption,
    })
    if ('failure' in received)
      return { kind: 'moved', step: await this.host.unless(received.failure) }
    const pushed = received.ok.filter(item => item.delivery.producer === 'tool')
    const delivered = (kind: 'placeholder' | 'result') =>
      pushed.find(item => item.delivery.key.kind === kind) ?? null
    const placeholder = delivered('placeholder')
    const result = delivered('result')
    if (placeholder !== null && (result !== null || stance !== 'withdrawing'))
      return { kind: 'placeholder', entry: placeholder, result }
    if (result !== null) return { kind: 'arrived', entry: result }
    return this.contact(read, view, owed, effect, pending, stance)
  }

  async readable(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    stance: Stance,
    settle: () => Promise<Step>,
  ): Promise<Step> {
    try {
      const step = await settle()
      const unreadable =
        typeof step === 'object' &&
        step.kind === 'lost' &&
        (step.failure.kind === 'invalid' || step.failure.kind === 'reclaimed')
      if (stance === 'advancing' || !unreadable) return step
    } catch (error) {
      if (stance === 'advancing') throw error
    }
    const reason =
      'The tool call ran to its end, but its result cannot be read. What it did stands: do not make it again for the result.'
    return this.unanswered(read, view, owed, { kind: 'unanswered', why: 'refused', reason })
  }

  unanswered(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    standing: Unanswered,
  ): Promise<Step> {
    const { call } = owed
    const voided = this.voidOf(view, owed, standing)
    const effect = read.effects.find(item => item.action === owed.action)
    const taken = owed.kind !== 'model' && standing.why === 'not-taken' && effect !== undefined
    const effects = taken ? [unbound(effect)] : []
    if (owed.kind === 'act')
      return this.host.batches.unanswered(read, view, owed, standing, voided, effects)
    const value =
      owed.kind === 'model' && standing.why !== 'refused'
        ? MODEL_ANSWERS[standing.why]
        : { ok: false, text: standing.reason }
    const entry: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'inline', value } }
    const phase = standing.why === 'refused' ? 'rejected' : standing.why
    return this.host.commit(read, call, phase, { append: [...voided, entry], effects })
  }

  private voidOf(
    view: LoopRecordView,
    owed: OutsideCall,
    { why, reason }: Unanswered,
  ): LoopRecordEntry[] {
    const { call, action } = owed
    const cause = voidCause(loopVoidable(view, call, action), why)
    if (cause === null) return []
    const basis = agentEvidence(`${this.host.execution}/${action}/voided`, {
      answer: cause,
      reason,
    })
    return [{ kind: 'voided', call, action, cause, again: null, basis }]
  }

  async intend(
    read: LoopRecordRead,
    call: number,
    phase: string,
    action: ActionId,
    request: ToolInvokeRequest,
    entry: LoopRecordEntry,
  ): Promise<Step> {
    const intent = await this.intentOf(read, action, request)
    if ('failure' in intent) return this.host.unless(intent.failure)
    return this.host.commit(read, call, phase, { append: [entry], effects: [intent.ok] })
  }

  async intendAll(
    read: LoopRecordRead,
    call: number,
    phase: string,
    entries: readonly LoopRecordEntry[],
    effects: readonly EffectIntent[],
  ): Promise<Step> {
    return this.host.commit(read, call, phase, { append: entries, effects })
  }

  async intentOf(
    read: LoopRecordRead,
    action: ActionId,
    request: ToolInvokeRequest,
  ): Promise<Outcome<EffectIntent, Failure>> {
    const { host } = this
    const consumer = loopConsumer(host.execution, action)
    const limits = { ...request.limits, scopeBudget: host.toolConcurrency }
    const value = toolRequestMaterial({ ...request, limits })
    const fixed = await host.deps.materials.preserve({
      ...host.at(),
      identity: keptRequestIdentity(host.execution, action, read.revision, value, 'request'),
      consumer,
      value,
      readers: 'until-release',
    })
    if ('failure' in fixed) return fixed
    const slot = await slotOf(host.deps.tools, { ...host.access, request: { ...request, limits } })
    const pending: PendingCall = {
      kind: 'tool',
      purpose: 'action',
      association: 'intent',
      action,
      consumption: toolConsumption(host.execution, action),
      position: consumer,
      fixed: fixed.ok,
      ...slotNamed(slot),
    }
    this.made.add(action)
    return succeed({ action, pending, authority: host.authority })
  }

  async quiet(read: LoopRecordRead | null): Promise<boolean> {
    const { host } = this
    if (read === null || host.dependency || host.controlsOwed) return false
    const compacting = await host.compacts.holds()
    if (compacting === false) return false
    let asked = compacting === true ? 1 : 0
    for (const { action, pending } of read.effects) {
      if (pending.kind === 'model') {
        const held = await host.models.holds(pending)
        if (held === false) return false
        if (held === true) asked += 1
        continue
      }
      if (pending.association !== 'associated' || !this.asked.has(action)) continue
      if (!(await this.toolHolds(action, pending))) return false
      asked += 1
    }
    return asked > 0
  }

  private async toolHolds(
    action: ActionId,
    pending: Extract<ToolPending, { association: 'associated' }>,
  ): Promise<boolean> {
    const { host } = this
    const answer = await askTool(host.deps, host.access, pending)
    if ('failure' in answer) {
      if (answer.failure.kind === 'unavailable') host.waits(answer.failure)
      return false
    }
    if (answer.ok === 'not-accepted') this.asked.delete(action)
    return answer.ok === 'holding' || answer.ok === 'unknown'
  }

  // Advancing and withdrawing ask once per drive (Tool takes a lost call back only when asked); closing asks until it says.
  private async contact(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    effect: EffectIntent,
    pending: Extract<ToolPending, { association: 'associated' }>,
    stance: Stance,
  ): Promise<Standing> {
    if (stance === 'closing' && pending.acceptance === 'accepted') return { kind: 'held' }
    if (stance !== 'closing' && this.asked.has(owed.action)) return { kind: 'held' }
    const asked = await askTool(this.host.deps, this.host.access, pending)
    if ('failure' in asked) return { kind: 'moved', step: await this.host.unless(asked.failure) }
    switch (asked.ok) {
      case 'holding':
      case 'settled':
        return this.held(owed, stance)
      case 'unknown':
        return stance === 'advancing' ? this.held(owed, stance) : { kind: 'unknown' }
      case 'not-accepted':
        return stance === 'advancing'
          ? { kind: 'moved', step: await this.unbind(read, view, owed, effect) }
          : { kind: 'unanswered', why: 'not-taken', reason: 'Tool took no call' }
    }
  }

  private held(owed: OutsideCall, stance: Stance): Standing {
    if (stance !== 'closing') this.asked.add(owed.action)
    return { kind: 'held' }
  }

  private unbind(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    effect: EffectIntent,
  ): Promise<Step> {
    this.asked.delete(effect.action)
    this.made.add(effect.action)
    const at = owed.kind === 'act' ? `-${slotIndex(view, owed)}` : ''
    return this.host.commit(read, owed.call, `unbound${at}-${read.revision}`, {
      effects: [unbound(effect)],
    })
  }

  // An intent goes to Tool again as it was in either stance: Tool has no question for a call without a reference.
  private async handOver(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    effect: EffectIntent,
    stance: Stance,
  ): Promise<Standing> {
    const invoked = await this.invoke(effect)
    if (invoked === 'idle') return { kind: 'unknown' }
    if (typeof invoked !== 'object' || invoked.kind === 'lost')
      return { kind: 'moved', step: invoked }
    const made = this.made.has(effect.action)
    if (invoked.kind === 'rejected' && stance === 'advancing' && !made) return { kind: 'unknown' }
    if (invoked.kind === 'rejected')
      return { kind: 'unanswered', why: 'refused', reason: notTaken(invoked.failure) }
    this.made.delete(effect.action)
    const taken = invoked.accepted.pending
    if (
      taken.kind === 'tool' &&
      taken.association === 'associated' &&
      taken.acceptance === 'accepted'
    )
      this.asked.add(effect.action)
    const at = owed.kind === 'act' ? `-${slotIndex(view, owed)}` : ''
    const phase = `accepted${at}-${read.revision}`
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
    const handed = { ...this.host.access, request, ...slotNamed(pending.slot) }
    const invoked = await tools.invoke(handed).catch(() => lost)
    if (invoked.kind === 'association-unknown') {
      this.made.delete(effect.action)
      return 'idle'
    }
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
