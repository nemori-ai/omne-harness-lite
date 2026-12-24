import type { ContentBlock } from '@omne-harness/content-block'
import {
  extendLoopRecord,
  loopHumanWaits,
  nestedActionOf,
  type LoopNested,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type LoopVerdict,
  type NestedActionVerdict,
} from '@omne-harness/agent-contract'
import type { NestedRequest } from '../nested.ts'
import { admissionPlace, admitAsking, deniedBy, verdictOf } from './admission-steps.ts'
import { asking, plainData } from './card-steps.ts'
import type { Closing, LoopDrive, Step } from './drive.ts'
import { judgeNested, type NestedJudge } from './nested-judgment.ts'
import { loopConsumer } from './requests.ts'

// A program's action under a waiting action of a batch: its request is kept first, then judged by the parent batch's
// chain and the official admission on its own, never behind the barrier. The program hears the one conclusion.

export const GONE = 'the tool call that made this action is no longer waiting'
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

type Act = LoopRecordView['acts'][number]
type Placed = Readonly<{
  action: LoopNested['action']
  position: LoopNested | undefined
  parent: Act
}>

const judgedAlready = (request: NestedRequest, position: LoopNested | undefined) =>
  position?.verdict == null ? null : request.withdrawn() ? WITHDRAWN : answerOf(position.verdict)

function waitingParent(
  view: LoopRecordView,
  closing: Closing,
  parent: Act | undefined,
): Act | NestedActionVerdict {
  if (parent?.sent === true && parent.slot?.kind === 'background') return MOVED
  if (closing !== null) return CLOSED[closing]
  return parent === undefined || !waits(view, parent.action)
    ? { kind: 'denied', reason: GONE }
    : parent
}

/** Where a request stands, or what it is answered at once: it cannot be named, is judged, moved, or no longer waited on. */
function placeOf(
  view: LoopRecordView,
  closing: Closing,
  request: NestedRequest,
): Placed | NestedActionVerdict {
  const id = nestedActionOf(request.parent, request.ordinal)
  if ('failure' in id) return NOT_NAMED
  const position = view.nested.find(item => item.action === id.ok)
  const judged = judgedAlready(request, position)
  if (judged !== null) return judged
  const asker = view.acts.find(act => act.action === request.parent)
  const parent = waitingParent(view, closing, asker)
  return 'kind' in parent ? parent : { action: id.ok, position, parent }
}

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
      const step = await this.serve(read, view, closing, request)
      if (step !== null) return step
    }
    return null
  }

  private async serve(
    read: LoopRecordRead,
    view: LoopRecordView,
    closing: Closing,
    request: NestedRequest,
  ): Promise<Step | null> {
    const placed = placeOf(view, closing, request)
    if ('kind' in placed) {
      request.answer(placed)
      return null
    }
    const { position } = placed
    if (position === undefined) return this.keep(read, placed, request)
    if (request.withdrawn()) {
      const closed = await this.close(read, view, position)
      if (closed !== 'idle') return closed
      request.answer(WITHDRAWN)
      return null
    }
    const judged = await this.judge(read, view, position, request)
    if (this.unmarked.delete(position.action)) request.answer(ASKS)
    else if (judged === 'unanswerable') request.answer(UNANSWERABLE)
    else if (judged !== 'idle') return judged
    return null
  }

  private async keep(
    read: LoopRecordRead,
    { action, parent }: Placed,
    request: NestedRequest,
  ): Promise<Step | null> {
    if (request.withdrawn()) {
      request.answer(WITHDRAWN)
      return null
    }
    const asked: LoopRecordEntry = {
      kind: 'nested-asked',
      call: parent.call,
      parent: request.parent,
      ordinal: request.ordinal,
      request: plainData(request.target),
    }
    return this.host.commit(read, parent.call, `nested-${action}`, { append: [asked] })
  }

  private async judge(
    read: LoopRecordRead,
    view: LoopRecordView,
    position: LoopNested,
    request: NestedRequest,
  ): Promise<Step | 'unanswerable'> {
    const { call, action } = position
    const { pass, batch } = parentBatchOf(view, call, request.parent)
    const judge = this.judgeOf(read, view, position, request, pass?.chain)
    const judged = await judgeNested(judge, action, request.target, batch)
    switch (judged.kind) {
      case 'own':
        return judged.step
      case 'later':
        return 'unanswerable'
      case 'refused':
        return this.conclude(read, position, deniedBy(judged.by, judged.reason, judged.category))
      case 'decided':
        return this.conclude(read, position, verdictOf(judged.decision, false))
    }
  }

  private judgeOf(
    read: LoopRecordRead,
    view: LoopRecordView,
    { call, action }: LoopNested,
    request: NestedRequest,
    chain: readonly string[] | undefined,
  ): NestedJudge<Step> {
    const { host } = this
    const requests = host.deps.toolRequests
    const consumer = loopConsumer(host.execution, action)
    return {
      describe:
        requests === undefined
          ? undefined
          : asked => requests.describe({ ...host.at(), ...asked, consumer }),
      undescribed: async (failure, waits) =>
        waits
          ? { kind: 'later', diagnostic: '' }
          : { kind: 'own', step: await host.unless(failure) },
      before: async subject => {
        const place = { id: `${action}/before_action`, action, position: 'before_action' as const }
        const at = { ...place, dimension: null, purpose: null }
        const before = await host.pass(read, call, action, at, subject, chain)
        return typeof before === 'object' && 'effect' in before
          ? before
          : { kind: 'own', step: before }
      },
      admit: async ask => {
        const nested = { parent: request.parent, ordinal: request.ordinal }
        const place = admissionPlace(call, action)
        const admitted = await admitAsking(host, read, view, place, { ...ask, nested })
        if (admitted.kind === 'step') return { kind: 'own', step: admitted.step }
        if (admitted.kind === 'decided') return { decision: admitted.decision }
        const { reason, category } = admitted
        return { kind: 'refused', by: 'admission', reason, category }
      },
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
