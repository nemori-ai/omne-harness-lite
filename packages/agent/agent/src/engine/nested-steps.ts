import { createHash } from 'node:crypto'
import { judgeBlockIdentity, type ContentBlock } from '@omne-harness/content-block'
import {
  extendLoopRecord,
  loopHumanWaits,
  nestedActionOf,
  type ActionToolCall,
  type LoopNested,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type LoopVerdict,
  type NestedActionTarget,
  type NestedActionVerdict,
} from '@omne-harness/agent-contract'
import type { NestedRequest } from '../nested.ts'
import { json } from '../receiving-values.ts'
import {
  admissionPlace,
  admitAsking,
  deniedBy,
  sourceHalt,
  undecided,
  verdictOf,
} from './admission-steps.ts'
import { asking, plainData } from './card-steps.ts'
import type { Closing, LoopDrive, Step } from './drive.ts'
import { rewrittenArguments, vetoReason } from './passes.ts'
import { loopConsumer } from './requests.ts'

// A program's action under a waiting action of a batch: its request is kept first, then judged by the parent batch's
// chain and the official admission on its own, never behind the barrier. The program hears the one conclusion.

export const GONE = 'the tool call that made this action is no longer waiting'
export const REWRITTEN = 'an extension rewrote an action the program fixed'
const NOT_NAMED: NestedActionVerdict = { kind: 'denied', reason: 'the position cannot be named' }
const CLOSED: Readonly<Record<Exclude<Closing, null>, NestedActionVerdict>> = {
  cancel: { kind: 'denied', reason: 'the run was cancelled' },
  fault: { kind: 'denied', reason: 'the execution is ending after a fault' },
}
const MOVED: NestedActionVerdict = { kind: 'moved' }
const ASKS: NestedActionVerdict = { kind: 'asks' }
const WITHDRAWN: NestedActionVerdict = {
  kind: 'unanswerable',
  diagnostic: 'the position was withdrawn',
}
const UNANSWERABLE: NestedActionVerdict = {
  kind: 'unanswerable',
  diagnostic: 'the admission cannot answer now',
}

const denial = (by: string, reason: string): LoopVerdict => deniedBy(by, reason, 'rule')

export class NestedSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly pending: () => readonly NestedRequest[]
  private readonly unmarked = new Set<LoopNested['action']>()

  constructor(host: LoopDrive<P, B>, pending: () => readonly NestedRequest[]) {
    this.host = host
    this.pending = pending
  }

  mayAsk(action: LoopNested['action'] | null): boolean {
    const asked = this.pending().find(request => {
      const id = nestedActionOf(request.parent, request.ordinal)
      return 'ok' in id && id.ok === action
    })
    if (action === null || asked === undefined || asked.asking) return true
    this.unmarked.add(action)
    return false
  }

  async next(read: LoopRecordRead, view: LoopRecordView, closing: Closing): Promise<Step | null> {
    if (closing !== 'cancel') {
      const orphan = view.nested.find(
        item => !waits(view, item.parent) && cardsOf(view, item).length > 0,
      )
      if (orphan !== undefined) return this.close(read, view, orphan)
    }
    for (const request of this.pending()) {
      const id = nestedActionOf(request.parent, request.ordinal)
      if ('failure' in id) {
        request.answer(NOT_NAMED)
        continue
      }
      const position = view.nested.find(item => item.action === id.ok)
      if (position?.verdict != null) {
        request.answer(request.withdrawn() ? WITHDRAWN : answerOf(position.verdict))
        continue
      }
      const parent = view.acts.find(act => act.action === request.parent)
      if (parent?.sent === true && parent.slot?.kind === 'background') {
        request.answer(MOVED)
        continue
      }
      if (closing !== null || parent === undefined || !waits(view, request.parent)) {
        request.answer(closing === null ? { kind: 'denied', reason: GONE } : CLOSED[closing])
        continue
      }
      if (position === undefined) {
        if (request.withdrawn()) {
          request.answer(WITHDRAWN)
          continue
        }
        const asked: LoopRecordEntry = {
          kind: 'nested-asked',
          call: parent.call,
          parent: request.parent,
          ordinal: request.ordinal,
          request: plainData(request.target),
        }
        return this.host.commit(read, parent.call, `nested-${id.ok}`, { append: [asked] })
      }
      if (request.withdrawn()) {
        const closed = await this.close(read, view, position)
        if (closed !== 'idle') return closed
        request.answer(WITHDRAWN)
        continue
      }
      const judged = await this.judge(read, view, position, request)
      if (this.unmarked.delete(position.action)) request.answer(ASKS)
      else if (judged === 'unanswerable') request.answer(UNANSWERABLE)
      else if (judged !== 'idle') return judged
    }
    return null
  }

  private async judge(
    read: LoopRecordRead,
    view: LoopRecordView,
    position: LoopNested,
    request: NestedRequest,
  ): Promise<Step | 'unanswerable'> {
    const { host } = this
    const { call, action } = position
    const { target } = request
    const original = originalOf(action, target)
    if (original === null)
      return this.conclude(read, position, denial('admission', 'the arguments are not JSON'))
    const requests = host.deps.toolRequests
    if (requests === undefined)
      return this.conclude(read, position, denial('admission', 'no tool request source'))
    const effectiveArguments = target.arguments
    const at = { ...host.at(), action, original, effectiveArguments }
    const described = await requests.describe({
      ...at,
      consumer: loopConsumer(host.execution, action),
    })
    if ('failure' in described) {
      const halt = sourceHalt(described.failure)
      if (halt?.kind === 'wait') return 'unanswerable'
      if (halt === null) return host.unless(described.failure)
      return this.conclude(read, position, denial('tool-requests', halt.reason))
    }
    if (described.ok.kind === 'answered')
      return this.conclude(read, position, denial('tool-requests', described.ok.text))
    const { definition } = described.ok
    if (JSON.stringify(definition.adoption) !== JSON.stringify(target.definition))
      return this.conclude(read, position, denial('tool-requests', 'the tool is not the one named'))
    const { pass, batch } = parentBatchOf(view, call, request.parent)
    const place = { id: `${action}/before_action`, action, position: 'before_action' as const }
    const subject = { action, original, effectiveArguments, definition, batch }
    const before = await host.pass(
      read,
      call,
      action,
      { ...place, dimension: null, purpose: null },
      subject,
      pass?.chain,
    )
    if (typeof before !== 'object' || !('effect' in before)) return before
    if (before.effect.route === 'vetoed')
      return this.conclude(
        read,
        position,
        deniedBy('extension', vetoReason(before.effect), 'extension'),
      )
    const rewritten = rewrittenArguments(before.effect)
    if (rewritten !== null && rewritten !== effectiveArguments)
      return this.conclude(read, position, deniedBy('extension', REWRITTEN, 'extension'))
    const nested = { parent: request.parent, ordinal: request.ordinal }
    const ask = { action, original, effectiveArguments, definition: target.definition, nested }
    const admitted = await admitAsking(host, read, view, admissionPlace(call, action), ask)
    if (admitted.kind === 'step') return admitted.step
    if (admitted.kind === 'refused')
      return this.conclude(
        read,
        position,
        deniedBy('admission', admitted.reason, admitted.category),
      )
    const { decision } = admitted
    switch (decision.kind) {
      case 'unavailable':
        return 'unanswerable'
      case 'undecidable':
        return this.conclude(
          read,
          position,
          deniedBy('admission', decision.diagnostic, undecided(decision)),
        )
      case 'deny':
      case 'allow':
        return this.conclude(read, position, verdictOf(decision, false))
    }
  }

  private conclude(read: LoopRecordRead, position: LoopNested, verdict: LoopVerdict) {
    const { call, parent, ordinal, action } = position
    const judged: LoopRecordEntry = { kind: 'nested-judged', call, parent, ordinal, verdict }
    return this.host.commit(read, call, `judged-${action}`, { append: [judged] })
  }

  // A position no one waits on any more: what a person still has of it is withdrawn, and it is given no conclusion.
  private async close(read: LoopRecordRead, view: LoopRecordView, position: LoopNested) {
    const open = cardsOf(view, position)
    const append: LoopRecordEntry[] = []
    for (const { round } of open) {
      const left = await this.host.cards.withdraw(read, view, round, 'withdrawn')
      if (typeof left !== 'object' || !('answered' in left)) return left
      append.push(
        left.answered === null
          ? { kind: 'card-closed', round, why: 'withdrawn' }
          : { kind: 'card-answered', round, answer: plainData(left.answered) },
      )
    }
    const [first] = open
    if (first === undefined) return 'idle'
    const after = extendLoopRecord(view, append)
    if (!('ok' in after)) throw new TypeError(`closing ${first.round} breaks ${after.failure.rule}`)
    const { host } = this
    const waits = host.waitsOf(read, host.openOf(after.ok), null, loopHumanWaits(after.ok))
    return host.commit(read, position.call, `withdrawn-${first.round}`, {
      append,
      events: [{ kind: 'waiting', waits }],
    })
  }
}

const cardsOf = (view: LoopRecordView, { call, action }: LoopNested) =>
  view.cards.filter(card => card.call === call && card.action === action && asking(card))

const waits = (view: LoopRecordView, parent: LoopNested['parent']): boolean =>
  view.acts.some(act => act.action === parent && act.sent && act.slot === null && !act.held)

/** What the batch of the parent action fixed when it was judged: the pass of its chain and the actions beside it. */
export const parentBatchOf = (
  view: LoopRecordView,
  call: LoopNested['call'],
  parent: LoopNested['parent'],
) => ({
  pass: view.passes.find(
    pass => pass.call === call && pass.point === 'before_action' && pass.action === parent,
  ),
  batch: view.acts.filter(act => act.call === call).map(act => act.action),
})

const answerOf = (verdict: LoopVerdict): NestedActionVerdict =>
  verdict.kind === 'allowed'
    ? {
        kind: 'allowed',
        ...(verdict.admission.releaseTarget === undefined
          ? {}
          : { releaseTarget: verdict.admission.releaseTarget }),
      }
    : { kind: 'denied', reason: verdict.reason }

export function originalOf(
  id: LoopNested['action'],
  target: NestedActionTarget,
): ActionToolCall | null {
  let value: unknown
  try {
    value = JSON.parse(target.arguments) as unknown
  } catch {
    return null
  }
  const digest = createHash('sha256').update(id).digest('hex').slice(0, 32)
  const identity = judgeBlockIdentity({
    id: `blk_nested_${digest}`,
    visibility: { toHuman: true, toModel: false },
  })
  if ('rejected' in identity) return null
  return {
    ...identity.ok,
    kind: 'tool_call',
    callId: id,
    name: target.name,
    arguments: json(value),
  }
}
