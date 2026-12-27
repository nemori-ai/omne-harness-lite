import type { ContentBlock } from '@omne-harness/content-block'
import {
  loopConclusion,
  loopObligations,
  type AgentOperationId,
  type Failure,
  type LoopFailure,
  type LoopObligation,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import { judgeMessage } from '@omne-harness/message'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { agentEvidence, invocationParts, liveOperation, stepOf } from '../identities.ts'
import type { LoopDrive, Step } from './drive.ts'
import { attemptOf, modelSeat } from './model-call.ts'
import { CLOSING, through } from './closing.ts'
import { passKey, openChain, vetoReason } from './passes.ts'
import { isRecord } from './loop-request.ts'
import { loopAction } from './requests.ts'
import type { Committed } from './writes.ts'

type Ending = Extract<LoopRecordEntry, { kind: 'finished' }>['outcome']

type Asked = Readonly<{ kind: 'asked'; call: number; outcome: Ending; vetoable?: true }>
type Fault = Readonly<{ kind: 'fault'; outcome: Ending }>

export type Candidate =
  | Asked
  | Fault
  | Readonly<{ kind: 'handoff'; call: number; outcome: Ending }>
  | Readonly<{ kind: 'cancel'; control: AgentOperationId }>

const callOf = (candidate: Exclude<Candidate, { kind: 'cancel' }>): number =>
  candidate.kind === 'fault' ? 0 : candidate.call

type Fate = 'handed' | 'waiting' | 'unknown' | Step

const endAt = (call: number, position: 'before_terminal' | 'after_terminal') =>
  ({
    id: `${loopAction(call)}/${position}`,
    action: null,
    position,
    dimension: null,
    purpose: null,
  }) as const

export const NOT_TAKEN = 'the session holds input not taken'
const LEFT_UNANSWERED = 'the model gave no reply, and the input that was to come was taken back'

type Fixed<F> = F extends unknown ? Omit<F, 'at' | 'cause'> : never
export type FixedFailure = Fixed<LoopFailure>
type NodeFailure = Extract<FixedFailure, { kind: 'node-failed' }>

export const nodeFailure = (
  category: NodeFailure['category'],
  diagnostic: string,
  node: string | null = null,
  failureKind: NodeFailure['failureKind'] = 'invalid',
): NodeFailure => ({
  kind: 'node-failed',
  category,
  failureKind,
  ...(node === null ? {} : { node }),
  diagnostic,
})

const DIAGNOSTIC = 200
const REASON = 120

function namedBy(failure: Failure): string {
  if ('disclosed' in failure && failure.disclosed) return failure.disclosed
  switch (failure.kind) {
    case 'invalid':
      return `field ${failure.field}: ${failure.reason}`
    case 'unavailable':
      return failure.owner
    case 'denied':
      return `action ${failure.action}`
    case 'conflict':
    case 'commit-unknown':
      return `operation ${failure.operation}`
    default:
      return failure.kind
  }
}

export const diagnosticOf = (failure: Failure): string =>
  [...namedBy(failure)]
    .map(char => (char < ' ' || char === '\u007f' ? ' ' : char))
    .join('')
    .slice(0, DIAGNOSTIC)

function reasonOf(failure: FixedFailure): string | null {
  switch (failure.kind) {
    case 'no-reply': {
      if (failure.fault === null) return 'no-reply'
      const words = encodeURIComponent(failure.fault.diagnostic.slice(0, REASON))
      return `model-failed/${failure.fault.cause}/${words === '' ? '-' : words}`
    }
    case 'cannot-fit':
    case 'message-rejected':
    case 'model-refused':
      return failure.kind
    default:
      return null
  }
}

export function causeRecord(execution: string, failure: FixedFailure, call: number | null): string {
  const reason = reasonOf(failure)
  if (call === null || reason === null) return `${execution}/${failure.kind}`
  return `${execution}/${stepOf(call)}/${reason}`
}

/** `asking`: the end whose own members may still have a person asked, which is no duty left over from before it. */
const owes = (view: LoopRecordView, asking: number | null = null) =>
  loopObligations(view).some(owed => owed.kind !== 'card' || owed.call !== asking)
const owesBesidesLive = (view: LoopRecordView) =>
  loopObligations(view).some(duty => !view.openLive.includes(duty.call))

function untaken(outcome: Ending, veto: string): Ending {
  if (outcome.kind !== 'fail') return outcome
  const diagnostic = `${outcome.failure.diagnostic}; a veto before the end was not taken: ${veto}`
  return { ...outcome, failure: { ...outcome.failure, diagnostic } }
}

const unread = (call: number) =>
  ({ kind: 'agent-pass', call, point: 'after_terminal', action: null, chain: [] }) as const

// How a loop execution ends (Agent SPEC「收尾」), whatever the candidate; a cancel closes its duties, not waits, save an open live call.
export class EndSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async ask(
    read: LoopRecordRead,
    view: LoopRecordView,
    outcome: Ending,
    call: number,
    reply: string | null = null,
    vetoable = false,
  ): Promise<Step> {
    if (owesBesidesLive(view)) return 'idle'
    const ending = outcome.kind === 'fail' ? outcome : ({ kind: 'complete' } as const)
    const target = { kind: 'finish', outcome: ending } as const
    const issued: LoopRecordEntry = {
      kind: 'issued',
      call,
      target: vetoable ? { ...target, vetoable } : target,
    }
    if (reply === null) return this.host.commit(read, call, 'ask-end', { append: [issued] })
    const said = this.reply(call, reply)
    return this.host.commit(read, call, 'reply', {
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

  async close(read: LoopRecordRead, view: LoopRecordView, candidate: Candidate): Promise<Step> {
    if (candidate.kind === 'cancel') return this.cancelled(read, view, candidate.control)
    const { outcome } = candidate
    const vetoable = candidate.kind === 'asked'
    const call = callOf(candidate)
    const asking = candidate.kind === 'asked' ? call : null
    const invalidated = await this.invalidated(read, view, call, asking)
    if (invalidated !== null) return invalidated
    const live = await this.liveOpen(view, 'end')
    if (live !== null) return live
    if (candidate.kind === 'handoff')
      return owes(view) ? 'idle' : this.end(read, view, candidate, outcome)
    if (vetoable && outcome.kind === 'complete') {
      const waiting = await this.inputWaits(read)
      if (typeof waiting !== 'boolean') return waiting
      if (waiting) {
        const left = await this.released(read, view, call)
        if (left !== null) return left
      }
      if (waiting) return this.vetoed(read, call, NOT_TAKEN)
      if (this.leftUnanswered(read)) return this.vetoed(read, call, LEFT_UNANSWERED)
    }
    if (owes(view, asking)) return 'idle'
    const passed = await this.beforeEnd(read, candidate)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    const vetoed = vetoable && passed.effect.route === 'vetoed'
    if (vetoed && (outcome.kind === 'complete' || candidate.vetoable))
      return this.vetoed(read, call, vetoReason(passed.effect))
    const ending = vetoed ? untaken(outcome, vetoReason(passed.effect)) : outcome
    return this.end(read, view, candidate, ending)
  }

  // After a node fault the end passes before_terminal at call 0, where nothing is left to take a veto.
  private beforeEnd(read: LoopRecordRead, candidate: Asked | Fault) {
    const { execution } = this.host
    const { outcome } = candidate
    const asked = candidate.kind === 'asked'
    const call = callOf(candidate)
    const basis = asked
      ? agentEvidence(`${execution}/loop/call-${call}/finish`)
      : agentEvidence(`${execution}/loop/stopped`, outcome)
    const place = asked
      ? endAt(call, 'before_terminal')
      : { ...endAt(0, 'before_terminal'), id: `${execution}/before_terminal` }
    return this.host.pass(read, call, null, place, {
      proposed: loopConclusion(outcome, basis),
      basis,
    })
  }

  private async end(
    read: LoopRecordRead,
    view: LoopRecordView,
    candidate: Exclude<Candidate, { kind: 'cancel' }>,
    ending: Ending,
  ): Promise<Step> {
    // A control still owed holds the end, as Session hears no stage after it.
    if (this.host.controlsOwed) return 'idle'
    const call = callOf(candidate)
    const observers = await this.observers(call)
    if ('failure' in observers) return this.host.unless(observers.failure)
    const at = { call, phase: candidate.kind === 'fault' ? 'stopped' : 'finish' }
    const step = await this.written(read, view, at, observers.ok, ending)
    if (step !== 'changed') return step
    return candidate.kind === 'asked' ? this.refused(read) : 'progress'
  }

  private leftUnanswered({ entries }: LoopRecordRead): boolean {
    const asked = entries.findLast(
      entry =>
        entry.kind === 'issued' &&
        entry.target.kind === 'model' &&
        entry.target.named === undefined,
    )
    if (asked?.kind !== 'issued') return false
    const fed = entries.findLast(entry => entry.kind === 'fed' && entry.call === asked.call)
    if (fed?.kind !== 'fed' || fed.answer.kind !== 'received') return false
    const heard = this.host.answers.get(asked.call)
    if (heard === undefined || !isRecord(heard)) return false
    return heard['ok'] === false && heard['interrupted'] !== true
  }

  async inputWaits(read: LoopRecordRead): Promise<boolean | Step> {
    const watermark = read.inputWatermark
    const held = await this.host.deps.journal.inputs({ ...this.host.at(), watermark })
    if ('failure' in held) return this.host.unless(held.failure)
    return held.ok.batch.ordered.length > 0
  }

  async observe(read: LoopRecordRead, view: LoopRecordView): Promise<Step> {
    if (view.state.kind === 'finished') {
      this.host.ended(view.state.outcome)
      await this.host.warmth.cool()
    }
    const open = view.passes.find(pass => pass.point === 'after_terminal' && pass.outcome === null)
    if (open === undefined || view.state.kind !== 'finished') return 'ended'
    if (open.chain.length === 0) return this.unobserved(read, open.call)
    const { outcome } = view.state
    const record = `${this.host.execution}/loop/call-${open.call}/finished`
    const disposition = agentEvidence(record, outcome)
    const terminal = loopConclusion(outcome, disposition)
    const place = endAt(open.call, 'after_terminal')
    const passed = await this.host.pass(read, open.call, null, place, { terminal, disposition })
    return typeof passed === 'object' && 'effect' in passed ? 'progress' : passed
  }

  // Cards close as cancelled; a call of unknown fate holds the end while the rest is written (「取消与责任」).
  private async cancelled(
    read: LoopRecordRead,
    view: LoopRecordView,
    control: AgentOperationId,
  ): Promise<Step> {
    const live = await this.liveOpen(view, 'cancel')
    if (live !== null) return live
    const entries: LoopRecordEntry[] =
      view.state.kind === 'open' ? [{ kind: 'cancelled', control }] : []
    let open = false
    for (const owed of loopObligations(view)) {
      if (owed.kind === 'card') {
        const left = await this.host.cards.withdraw(read, view, owed.round, 'cancelled')
        if (typeof left !== 'object' || !('answered' in left)) return left
        entries.push({ kind: 'card-closed', round: owed.round, why: 'cancelled' })
        continue
      }
      if (owed.kind === 'compact') {
        const left = await this.host.compacts.cancel(view, owed.call)
        if (left !== null) return left
      }
      const fate = await this.fateOf(read, view, owed)
      if (fate === 'unknown' || fate === 'waiting') open = true
      else if (fate !== 'handed') return fate
      else {
        const action = owed.kind === 'act' ? owed.action : null
        entries.push({ kind: 'custody', call: owed.call, action, why: 'cancel' })
      }
    }
    const phase = `cancel-${view.length}`
    if (open)
      return entries.length > 0 ? this.host.commit(read, 0, phase, { append: entries }) : 'idle'
    const step = await this.written(read, view, { call: 0, phase }, entries, { kind: 'cancelled' })
    return step === 'changed' ? 'idle' : step
  }

  private async liveOpen(view: LoopRecordView, how: 'end' | 'cancel'): Promise<Step | null> {
    if (view.openLive.length === 0) return null
    if (how === 'end') for (const call of view.openLive) await this.endLive(view, call)
    return 'idle'
  }

  private async endLive(view: LoopRecordView, call: number): Promise<void> {
    const { access, execution, deps } = this.host
    const { reference } = modelSeat(access.tenant, execution, call, attemptOf(view, call))
    const { call: invocation } = invocationParts(reference, access.tenant)
    const operation = liveOperation(execution, stepOf(call), 'end')
    await deps.liveCalls?.end({ ...access, call: invocation, operation })
  }

  /** The pass is over before it ended: nobody is asked any more, and nothing of it runs on. */
  private async released(read: LoopRecordRead, view: LoopRecordView, call: number) {
    return (await this.invalidated(read, view, call)) ?? this.host.members.release(read, view, call)
  }

  private async invalidated(
    read: LoopRecordRead,
    view: LoopRecordView,
    call: number,
    asking: number | null = null,
  ): Promise<Step | null> {
    const entries: LoopRecordEntry[] = []
    for (const owed of loopObligations(view)) {
      if (owed.kind !== 'card' || owed.call === asking) continue
      const left = await this.host.cards.withdraw(read, view, owed.round, 'invalidated')
      if (typeof left !== 'object' || !('answered' in left)) return left
      entries.push({ kind: 'card-closed', round: owed.round, why: 'invalidated' })
    }
    if (entries.length === 0) return null
    return this.host.commit(read, call, `invalidate-${view.length}`, { append: entries })
  }

  private async fateOf(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: LoopObligation,
  ): Promise<Fate> {
    if (!('action' in owed) || !read.effects.some(item => item.action === owed.action))
      return 'handed'
    const way = CLOSING[view.adoption.closing]
    const standing = await this.host.life.stand(read, view, owed, way.stance)
    switch (standing.kind) {
      case 'arrived':
      case 'placeholder':
      case 'held':
        return through(way, standing) ? 'handed' : 'waiting'
      case 'unknown':
        return 'unknown'
      case 'unanswered':
        return this.host.life.unanswered(read, view, owed, standing)
      case 'moved':
        return standing.step
    }
  }

  private async written(
    read: LoopRecordRead,
    view: LoopRecordView,
    at: Readonly<{ call: number; phase: string }>,
    before: readonly LoopRecordEntry[],
    outcome: Ending,
  ): Promise<Committed> {
    const standing = await this.host.answers.standingAtEnd(read, view)
    if ('failure' in standing) return this.host.unless(standing.failure)
    const finished: LoopRecordEntry = { kind: 'finished', outcome, standing: standing.ok }
    return this.host.write(read, at.call, at.phase, { append: [...before, finished] })
  }

  private async observers(call: number): Promise<Outcome<LoopRecordEntry[], Failure>> {
    const { deps } = this.host
    const at = endAt(call, 'after_terminal')
    const chain = await openChain(deps, this.host.at(), this.host.definition, at)
    if ('failure' in chain)
      return chain.failure.kind === 'unavailable' ? succeed([unread(call)]) : chain
    const { members } = chain.ok
    if (members.length === 0) return succeed([])
    this.host.passes.opened(passKey(call, null, 'after_terminal'))
    const pinned = members.map(member => JSON.stringify(member))
    return succeed([
      { kind: 'agent-pass', call, point: 'after_terminal', action: null, chain: pinned },
    ])
  }

  // The terminal owed an observation whose chain could not be read: it is recorded as not observed (Agent SPEC 295).
  private unobserved(read: LoopRecordRead, call: number): Promise<Step> {
    const record = `${this.host.execution}/loop/call-${call}/after_terminal/unread`
    const effect = { unread: agentEvidence(record) }
    const point = 'after_terminal'
    const passed: LoopRecordEntry = {
      kind: 'agent-passed',
      call,
      point,
      action: null,
      outcome: 'go',
      effect,
    }
    return this.host.commit(read, call, 'after_terminal-unread', { append: [passed] })
  }

  // Session keeps an end while an input is on its way in: the end waits, and is vetoed once the input can be taken.
  private async refused(read: LoopRecordRead): Promise<Step> {
    const again = await this.host.deps.loops.journal.loadLoop(this.host.at())
    return 'failure' in again || again.ok.revision !== read.revision ? 'progress' : 'idle'
  }

  private vetoed(read: LoopRecordRead, call: number, veto: string): Promise<Step> {
    return this.host.commit(read, call, 'vetoed', {
      append: [{ kind: 'fed', call, answer: { kind: 'inline', value: { veto } } }],
    })
  }

  private reply(call: number, text: string) {
    const { execution } = this.host
    const body = agentEvidence(`${execution}/loop/${call}`).digest.slice(7, 47)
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
      source: agentEvidence(`${execution}/loop/call-${call}/reply`, judged.ok),
    }
  }
}
