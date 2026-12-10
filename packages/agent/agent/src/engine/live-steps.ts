import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import type { LoopData, LoopRecordRead } from '@omne-harness/agent-contract'
import {
  resolveModelInvocationRef,
  type ControlState,
  type LiveCommandReceipt,
  type ModelFailure,
  type ModelInvocationRef,
} from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { liveOperation, stepOf } from '../identities.ts'
import type { LoopDrive, Step } from './drive.ts'
import { liveRequest, type LoopLive } from './loop-request.ts'
import { loopLive } from './requests.ts'

// live_say and live_end: Model answers at once and knows the command again by its identity, so it is asked and fed in one commit.

const NO_LIVE = 'no live calls are assembled'
const NOT_FOUND = 'not-found'

const down = (failure: ModelFailure): LoopData => ({
  unavailable: failure.kind === 'unavailable' ? failure.diagnostic : failure.kind,
})

function said(answer: Outcome<LiveCommandReceipt, ModelFailure>): LoopData {
  if ('ok' in answer)
    return answer.ok.state === 'taken'
      ? { taken: true }
      : { seen: JSON.parse(JSON.stringify(answer.ok.outcome)) as LoopData }
  const { failure } = answer
  if (failure.kind === 'invalid')
    return {
      refused:
        failure.field === 'phase'
          ? failure.reason
          : failure.field === 'content'
            ? 'modality'
            : failure.field === 'ask'
              ? 'invalid-ask'
              : NOT_FOUND,
    }
  if (failure.kind === 'denied') return { refused: NOT_FOUND }
  return down(failure)
}

function ended(answer: Outcome<ControlState, ModelFailure>): LoopData {
  if ('ok' in answer) {
    const control = answer.ok
    return control.kind === 'requested' && control.intent === 'end'
      ? { requested: true }
      : { settled: JSON.parse(JSON.stringify(control)) as LoopData }
  }
  const { failure } = answer
  if (failure.kind === 'invalid')
    return { unavailable: failure.field === 'phase' ? failure.reason : NOT_FOUND }
  if (failure.kind === 'denied') return { unavailable: NOT_FOUND }
  return down(failure)
}

export class LiveSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async perform(read: LoopRecordRead, call: number, live: LoopLive): Promise<Step> {
    const value = await this.answer(call, live)
    const target = { kind: 'live' as const, act: live.act, action: loopLive(call) }
    return this.host.commit(read, call, `live-${live.act}`, {
      append: [
        { kind: 'asked', call, target, request: liveRequest(live) },
        { kind: 'fed', call, answer: { kind: 'inline', value } },
      ],
    })
  }

  private async answer(call: number, live: LoopLive): Promise<LoopData> {
    const port = this.host.deps.liveCalls
    if (port === undefined) return { unavailable: NO_LIVE }
    const { access, execution } = this.host
    const resolved = resolveModelInvocationRef(live.call as ModelInvocationRef, access.tenant)
    if ('failure' in resolved)
      return live.act === 'end' ? { unavailable: NOT_FOUND } : { refused: NOT_FOUND }
    const operation = liveOperation(execution, stepOf(call), 'live')
    const mutation = { ...access, call: resolved.ok.call, operation }
    if (live.act === 'end') return ended(await port.end(mutation))
    if (live.act === 'decide') {
      const command = { type: 'decide' as const, ask: live.ask, tag: live.tag, at: live.at }
      return said(await port.command({ ...mutation, command }))
    }
    const block = judgeContentBlock({
      id: 'live-say',
      visibility: { toHuman: true, toModel: true },
      kind: 'text',
      text: live.content,
    })
    if (!('ok' in block)) return { refused: 'modality' }
    const command = { type: 'say' as const, use: live.use, about: live.about, content: [block.ok] }
    return said(await port.command({ ...mutation, command }))
  }
}
