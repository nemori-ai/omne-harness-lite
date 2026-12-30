import type {
  Failure,
  LoopData,
  LoopFinalStanding,
  LoopNamedCall,
  LoopRecordEntry,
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
import { namedCallAt, requestAt } from './requests.ts'

type Fed = Extract<LoopRecordEntry, { kind: 'fed' }>
type InlineAnswer = Exclude<Fed['answer'], Readonly<{ kind: 'slots' | 'received' | 'truncated' }>>

/** What the decider hears of an answer the record holds in itself. */
export function inlineHeard(answer: InlineAnswer): LoopData {
  switch (answer.kind) {
    case 'inline':
      return answer.value
    case 'rejected':
      return { ok: false, rejected: 'reply', text: answer.reason }
    case 'failed':
      return { ok: false, failed: true, text: answer.cause }
    case 'handed-off':
      return { ok: false, handedOff: true, text: answer.diagnostic }
  }
}

const foldedOf = ({ revision }: LoopRecordRead, { fed, calls }: LoopRecordView): LoopFolded => {
  return { revision, fed, calls }
}

/** What the decider hears of each call the record fed, read once a drive and kept: inline, or from what was received. */
export class Answers<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly known = new Map<number, LoopData>()
  private heardThrough = 0
  // What an answer read from elsewhere was heard as, by the answer itself: a record and the decider read it once.
  private readonly read = new Map<string, LoopData>()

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
    for (let at = this.heardThrough; at < read.entries.length; at += 1) {
      const entry = read.entries[at]!
      if (entry.kind === 'fed' && !this.known.has(entry.call)) {
        const value = await this.heard(view, entry)
        if ('failure' in value) return value
        this.known.set(entry.call, value.ok)
      }
      this.heardThrough = Math.max(this.heardThrough, at + 1)
    }
    return succeed(this.known)
  }

  /** What the decider hears of one answer the record feeds; a person reads the same value in the call's record. */
  async heard(view: LoopRecordView, entry: Fed): Promise<Outcome<LoopData, Failure>> {
    const { call, answer } = entry
    if (answer.kind === 'slots')
      return this.once(`${String(call)}\u0000`, () => this.host.batches.answer(view, call))
    if (answer.kind === 'received' || answer.kind === 'truncated')
      return this.once(`${String(call)}\u0000${answer.consumption}`, () =>
        this.received(view, call, answer.consumption),
      )
    return succeed(inlineHeard(answer))
  }

  private async once(
    key: string,
    read: () => Promise<Outcome<LoopData, Failure>>,
  ): Promise<Outcome<LoopData, Failure>> {
    const kept = this.read.get(key)
    if (kept !== undefined) return succeed(kept)
    const value = await read()
    if ('ok' in value) this.read.set(key, value.ok)
    return value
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
      return succeed(
        named === null
          ? modelAnswer(result.ok, requestAt(view, call))
          : this.named(call, named, result.ok),
      )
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
