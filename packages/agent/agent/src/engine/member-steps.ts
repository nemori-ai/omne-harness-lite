import type { ContentBlock } from '@omne-harness/content-block'
import {
  memberActAction,
  memberActPlace,
  type ActionId,
  type LoopAct,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type LoopVerdict,
  type MemberAct,
  type MemberActed,
  type MemberActEnd,
  loopActs,
} from '@omne-harness/agent-contract'
import { controlOperation } from '../control.ts'
import { agentEvidence } from '../identities.ts'
import { factsOf } from '../tool-messages.ts'
import { loserWithdrawal } from '../call-interrupts.ts'
import { allowedRequest, deniedBy, releaseLoopCall, verdictOf } from './admission-steps.ts'
import { outcomeOf, slotIndex, type OutsideCall, type Stance } from './call-life.ts'
import { plainData } from './card-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import { ownResult } from './own-result.ts'
import { toolAnswer } from './reading.ts'
import { minted, ownToolCall, type LoopToolCall } from './requests.ts'

type Asked = Extract<LoopRecordEntry, { kind: 'member-asked' }>
type Request = Omit<MemberAct, 'use'>
type Answered = Pick<Extract<MemberActEnd, { kind: 'ran' }>, 'ok' | 'text' | 'data' | 'withdrawn'>

const isOut = (act: LoopAct) => act.sent && act.slot === null && !act.held

/** The tool call an action is that a member of the end has done for it, or null when the record holds none. */
export function memberToolCall(
  entries: readonly LoopRecordEntry[],
  action: ActionId,
): LoopToolCall | null {
  const request = requestedIn(entries, action)
  return request === null ? null : ownToolCall(action, request.tool, request.arguments)
}

function requestedIn(entries: readonly LoopRecordEntry[], action: ActionId): Request | null {
  const asked = entries.find(
    (entry): entry is Asked => entry.kind === 'member-asked' && entry.action === action,
  )
  return asked === undefined ? null : (asked.request as unknown as Request)
}

const toolCallOf = (read: LoopRecordRead, { action }: LoopAct): LoopToolCall => {
  const tool = memberToolCall(read.entries, action)
  if (tool === null) throw new TypeError(`${action} was never asked for`)
  return tool
}

// What a trusted member of the pass before the end has done for it: asked on record first, judged as the model's own
// action would be, sent and settled as one, and handed back to the member. Nothing of it goes into history.
export class MemberSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  /** What came of all that the member asked for so far; a step while one of them has not ended. */
  async acted(
    read: LoopRecordRead,
    call: number,
    member: number,
  ): Promise<readonly MemberActed[] | Step> {
    const acted: MemberActed[] = []
    for (const act of this.host.folded(read).acts) {
      const place = act.use === undefined ? null : memberActPlace(act.action)
      if (place?.call !== call || place.member !== member) continue
      if (act.verdict === null) return this.judge(read, act)
      if (isOut(act)) return 'idle'
      const end = await this.endOf(act)
      if ('step' in end) return end.step
      const request = requestedIn(read.entries, act.action)
      if (request !== null) acted.push({ act: { ...request, use: act.use! }, end: end.end })
    }
    return acted
  }

  ask(
    read: LoopRecordRead,
    call: number,
    member: number,
    ordinal: number,
    { use, ...request }: MemberAct,
  ): Promise<Step> {
    const action = minted(memberActAction({ call, member, ordinal }), 'an action of a member')
    return this.host.commit(read, call, `asked-${action}`, {
      append: [{ kind: 'member-asked', call, action, use, request: plainData(request) }],
    })
  }

  async settle(
    read: LoopRecordRead,
    view: LoopRecordView,
    act: LoopAct,
    owed: OutsideCall,
    stance: Stance,
  ): Promise<Step> {
    const standing = await this.host.life.stand(read, view, owed, stance)
    switch (standing.kind) {
      case 'moved':
        return standing.step
      case 'held':
      case 'unknown':
        return this.overdue(read, view, act)
      case 'unanswered':
        return this.host.life.unanswered(read, view, owed, standing)
      case 'placeholder':
      case 'arrived':
        break
    }
    const arrived = outcomeOf(standing)
    if (arrived === null) return this.overdue(read, view, act)
    const { call, action } = act
    const own = { call, action, tool: toolCallOf(read, act), slot: slotIndex(view, owed) }
    return ownResult(this.host, read, own, arrived)
  }

  /** The end waits no more: what is still out is taken back, and goes on being waited for until it ended. */
  async release(read: LoopRecordRead, view: LoopRecordView, call: number): Promise<Step | null> {
    const out = loopActs(view, call).filter(act => act.use !== undefined && isOut(act))
    for (const act of out) {
      const step = await this.takeBack(read, view, act)
      if (step !== 'idle') return step
    }
    return out.length > 0 ? 'idle' : null
  }

  private async overdue(read: LoopRecordRead, view: LoopRecordView, act: LoopAct): Promise<Step> {
    const { untilMs } = act
    if (untilMs === undefined) return 'idle'
    const now = await this.host.deps.clock.now()
    if ('failure' in now) return this.host.unless(now.failure)
    if (Date.parse(now.ok) >= untilMs) return this.takeBack(read, view, act)
    this.host.news.wakeAt = new Date(untilMs).toISOString()
    return 'idle'
  }

  /** Told once, with why on record before; what it still gives is waited for. */
  private async takeBack(
    read: LoopRecordRead,
    view: LoopRecordView,
    { call, action }: LoopAct,
  ): Promise<Step> {
    const { host } = this
    const operation = controlOperation(host.execution, 'loop', `withdraw/${action}`)
    if (read.controls.some(control => control.operation === operation)) return 'idle'
    const pending = read.effects.find(item => item.action === action)?.pending
    if (pending === undefined) return 'idle'
    const reason = agentEvidence('loop-withdrawal', [host.execution, action])
    const stop = loserWithdrawal(host.access, pending, reason)
    if (stop === null) return 'idle'
    if (!view.stopping.includes(action))
      return host.commit(read, call, `stopping-${action}`, {
        append: [{ kind: 'stopping', call, action }],
      })
    const { command } = stop
    const accepted = await host.deps.journal.control({ ...host.at(), operation, command })
    return 'failure' in accepted ? host.unless(accepted.failure) : 'progress'
  }

  private async judge(read: LoopRecordRead, act: LoopAct): Promise<Step> {
    const { host } = this
    const { call, action, use } = act
    const denied = (by: string, reason: string) =>
      this.conclude(read, act, deniedBy(by, reason, null), [
        { kind: 'slot', call, action, slot: { kind: 'denied' } },
      ])
    const tool = toolCallOf(read, act)
    const released = await releaseLoopCall(
      host,
      read,
      { call, action, serves: action },
      tool,
      denied,
    )
    if ('step' in released) return released.step
    const verdict = verdictOf(released.decision, false)
    if (use === 'judge') return this.conclude(read, act, verdict)
    const { toolRequests } = host.deps
    if (toolRequests === undefined) throw new TypeError(`${action} was released without its source`)
    const { allowed, decision } = released
    const target = decision.releaseTarget
    const prepared = await allowedRequest(host, toolRequests, allowed, target)
    if ('unprepared' in prepared) return released.unjudged(prepared.unprepared)
    const intent = await host.life.intentOf(read, action, prepared.request)
    if ('failure' in intent) return host.unless(intent.failure)
    const withinMs = requestedIn(read.entries, action)?.withinMs
    const now = withinMs === undefined ? null : await host.deps.clock.now()
    if (now !== null && 'failure' in now) return host.unless(now.failure)
    const until = now === null ? {} : { untilMs: Date.parse(now.ok) + withinMs! }
    return this.conclude(
      read,
      act,
      verdict,
      [{ kind: 'sent', call, action, ...until }],
      [intent.ok],
    )
  }

  private conclude(
    read: LoopRecordRead,
    { call, action }: LoopAct,
    verdict: LoopVerdict,
    then: readonly LoopRecordEntry[] = [],
    effects: Parameters<LoopDrive<P, B>['commit']>[3]['effects'] = [],
  ): Promise<Step> {
    return this.host.commit(read, call, `judged-${action}`, {
      append: [{ kind: 'judged', call, action, verdict }, ...then],
      effects,
    })
  }

  private async endOf(
    act: LoopAct,
  ): Promise<Readonly<{ end: MemberActEnd }> | Readonly<{ step: Step }>> {
    const { slot, verdict } = act
    if (verdict?.kind === 'denied') return { end: { kind: 'denied', reason: verdict.reason } }
    if (slot === null) return { end: { kind: 'allowed' } }
    if (slot.kind === 'refused') return { end: { kind: 'no-result', reason: slot.reason } }
    if (slot.kind !== 'received') throw new TypeError(`${act.action} ended as ${slot.kind}`)
    const came = await this.host.batches.resultOf(act, slot.consumption)
    if ('failure' in came) return { step: await this.host.unless(came.failure) }
    const { ok, text, data, withdrawn } = toolAnswer(came.ok) as Answered
    const { brief = null, refused } = factsOf(came.ok.value)
    const more = { ...(refused && { refused }), ...(withdrawn && { withdrawn }) }
    return { end: { kind: 'ran', ok, text, data, brief, ...more } }
  }
}
