import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import type { Failure, LoopData, LoopRecordRead } from '@omne-harness/agent-contract'
import {
  resolveModelInvocationRef,
  type ControlState,
  type LiveCommandReceipt,
  type ModelFailure,
  type ModelInvocationRef,
} from '@omne-harness/model-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { liveOperation, stepOf } from '../identities.ts'
import type { LoopDrive, Step } from './drive.ts'
import { liveRequest, type LoopLive } from './loop-request.ts'
import { loopLive } from './requests.ts'

// live_say, live_end and live_relay: the other end answers at once and knows the thing again by its identity, so it is asked and fed in one commit.

const NO_LIVE = 'no live calls are assembled'
const NO_LINE = 'nobody is assembled to take what a call gives'
const NOT_FOUND = 'not-found'

type Relay = Extract<LoopLive, { act: 'relay' }>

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
    const told =
      live.act === 'relay' ? await this.relay(live) : succeed(await this.answer(call, live))
    if ('failure' in told) return this.host.unless(told.failure)
    const value = told.ok
    const target = { kind: 'live' as const, act: live.act, action: loopLive(call) }
    return this.host.commit(read, call, `live-${live.act}`, {
      append: [
        { kind: 'asked', call, target, request: liveRequest(live) },
        { kind: 'fed', call, answer: { kind: 'inline', value } },
      ],
    })
  }

  /** One by one in their order. One that cannot be taken now holds the node there; asked again, those before it are known. */
  private async relay({ call, items }: Relay): Promise<Outcome<LoopData, Failure>> {
    const line = this.host.deps.liveLine
    if (line === undefined) return succeed({ refused: NO_LINE })
    for (const item of items) {
      const given = await line.give({ ...this.host.at(), call, item })
      if ('failure' in given) return given
      if (given.ok !== 'taken') return succeed({ refused: given.ok.refused })
    }
    return succeed({ given: items.length })
  }

  private async answer(call: number, live: Exclude<LoopLive, Relay>): Promise<LoopData> {
    const port = this.host.deps.liveCalls
    if (port === undefined) return { unavailable: NO_LIVE }
    const { access, execution } = this.host
    const resolved = resolveModelInvocationRef(live.call as ModelInvocationRef, access.tenant)
    if ('failure' in resolved)
      return live.act === 'say' ? { refused: NOT_FOUND } : { unavailable: NOT_FOUND }
    const operation = liveOperation(execution, stepOf(call), 'live')
    const mutation = { ...access, call: resolved.ok.call, operation }
    if (live.act === 'end') return ended(await port.end(mutation))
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
