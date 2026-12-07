import type {
  Failure,
  LoopData,
  LoopFinalStanding,
  LoopNamedCall,
  LoopRecordRead,
  LoopRecordView,
  PendingCall,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import type { LoopDrive } from './drive.ts'
import type { LoopFolded } from './graph-decider.ts'
import type { Wake } from './loop-request.ts'
import { modelAnswer, modelResultOf } from './model-call.ts'
import type { ModelResult } from '../model-result.ts'
import { toolAnswer } from './reading.ts'
import { namedCallAt } from './requests.ts'

const foldedOf = ({ revision }: LoopRecordRead, { fed, calls }: LoopRecordView): LoopFolded => {
  return { revision, fed, calls }
}

/** What the decider hears of each call the record fed, read once a drive and kept: inline, or from what was received. */
export class Answers<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly known = new Map<number, LoopData>()

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  get(call: number): LoopData | undefined {
    return this.known.get(call)
  }

  async of(
    read: LoopRecordRead,
    view: LoopRecordView,
  ): Promise<Outcome<ReadonlyMap<number, LoopData>, Failure>> {
    for (const entry of read.entries) {
      if (entry.kind !== 'fed' || this.known.has(entry.call)) continue
      if (entry.answer.kind === 'inline') {
        this.known.set(entry.call, entry.answer.value)
        continue
      }
      if (entry.answer.kind === 'rejected' || entry.answer.kind === 'failed') {
        const { answer } = entry
        const why = answer.kind === 'rejected' ? { rejected: 'reply' } : { failed: true }
        const text = answer.kind === 'rejected' ? answer.reason : answer.cause
        this.known.set(entry.call, { ok: false, ...why, text })
        continue
      }
      const value =
        entry.answer.kind === 'slots'
          ? await this.host.batches.answer(view, entry.call)
          : await this.received(view, entry.call, entry.answer.consumption)
      if ('failure' in value) return value
      this.known.set(entry.call, value.ok)
    }
    return succeed(this.known)
  }

  async wake(read: LoopRecordRead, view: LoopRecordView): Promise<Outcome<Wake, Failure>> {
    const answers = await this.of(read, view)
    if ('failure' in answers) return answers
    return succeed(this.host.decider.wake(foldedOf(read, view), answers.ok))
  }

  async standingAtEnd(
    read: LoopRecordRead,
    view: LoopRecordView,
  ): Promise<Outcome<LoopFinalStanding, Failure>> {
    const answers = await this.of(read, view)
    if ('failure' in answers) return answers
    return succeed(this.host.decider.standingAfter(foldedOf(read, view), answers.ok))
  }

  private named(call: number, named: LoopNamedCall, result: ModelResult): LoopData {
    const ports = this.host.deps.namedCalls
    if (ports === undefined)
      throw new TypeError(`call ${call} was fed a named model call no assembly can read`)
    const { parts, settlement } = result
    return ports.read({ call: named, termination: settlement.termination, parts })
  }

  private async received(
    view: LoopRecordView,
    call: number,
    consumption: PendingCall['consumption'],
  ): Promise<Outcome<LoopData, Failure>> {
    const { deps, access } = this.host
    const at = this.host.at()
    const received = await deps.entries.receivedOf({ ...at, consumption })
    if ('failure' in received) return received
    const entry = received.ok.find(item => item.delivery.key.kind === 'result')
    if (entry === undefined)
      throw new TypeError(`the record feeds ${consumption}, which was not received`)
    if (entry.delivery.producer === 'model') {
      const result = await modelResultOf(deps, at, call, entry)
      if ('failure' in result) return result
      const named = namedCallAt(view, call)
      return succeed(named === null ? modelAnswer(result.ok) : this.named(call, named, result.ok))
    }
    const { material: source, ...expected } = entry
    const material = await deps.materials.read({ ...access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result fed as ${consumption} is not readable`)
    return succeed(toolAnswer(delivery))
  }
}
