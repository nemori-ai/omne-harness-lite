import type { ContentBlock } from '@omne-harness/content-block'
import {
  decodeAgentOperationId,
  type Failure,
  type LoopRecordEntry,
  type LoopRecordRead,
  type ProducedResult,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import type { Message } from '@omne-harness/message'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { resolveToolInvocationRef, type ToolInvocationRef } from '@omne-harness/tool-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { agentEvidence } from '../loop/identities.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import type { Commit, LoopDrive, Step } from './drive.ts'
import { modelResultOf } from './model-call.ts'

type ToolDelivery = Extract<
  NonNullable<ReturnType<typeof readToolDeliveryMaterial>>,
  { kind: 'result' }
>

export function toolResultOf(
  tenant: TenantId,
  reference: ToolInvocationRef,
  delivery: ToolDelivery,
): ProducedResult {
  const resolved = resolveToolInvocationRef(reference, tenant)
  if ('failure' in resolved) throw new TypeError('a tool call the record holds does not resolve')
  return {
    producer: { kind: 'tool', call: resolved.ok.call },
    version: delivery.key.result,
    delivery: delivery.delivery,
    source: delivery.source,
  }
}

// A received result is fed, then processed: the commit that processes it brings its producer event, so
// Session finds the call it answers. A message goes into history in the commit before.
export class ResultSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly processed = new Set<number>()

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async present(
    read: LoopRecordRead,
    call: number,
    consumption: ReceivedEntry['consumption'],
    result: ProducedResult,
    message: Message | null,
  ): Promise<Step> {
    const fed: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'received', consumption } }
    const processing = this.processing(call, consumption, result)
    if (message === null) return this.processedBy(read, call, { append: [fed], ...processing })
    const said = this.host.said(call, message)
    const step = await this.host.write(read, call, 'fed', { append: [fed], ...said })
    if (step !== 'progress') return step === 'changed' ? 'idle' : step
    const again = await this.host.deps.loops.journal.loadLoop(this.host.at())
    if ('failure' in again) return { kind: 'lost', failure: again.failure }
    return this.processedBy(again.ok, call, processing)
  }

  /** Processes every result fed before this drive whose processing is not known to have landed. */
  async reprocess(read: LoopRecordRead): Promise<Step | null> {
    for (const entry of read.entries) {
      if (entry.kind !== 'fed' || entry.answer.kind !== 'received') continue
      const { call } = entry
      if (this.processed.has(call)) continue
      const operation = decodeAgentOperationId(`loop-${call}-processed`)
      if ('failure' in operation) throw new TypeError(`call ${call} names no operation`)
      const known = await this.host.deps.journal.query({
        ...this.host.at(),
        operation: operation.ok,
      })
      if ('failure' in known) return this.host.unless(known.failure)
      if (known.ok.kind !== 'unknown') {
        this.processed.add(call)
        continue
      }
      const { consumption } = entry.answer
      const result = await this.producedOf(read, call, consumption)
      if ('failure' in result) return this.host.unless(result.failure)
      return this.processedBy(read, call, this.processing(call, consumption, result.ok))
    }
    return null
  }

  private processing(
    call: number,
    consumption: ReceivedEntry['consumption'],
    result: ProducedResult,
  ) {
    const completion = agentEvidence(`${this.host.execution}/loop/call-${call}/fed`, consumption)
    return {
      events: [{ kind: 'producer' as const, result, consumption }],
      caller: { kind: 'processed' as const, result, consumption, completion },
    }
  }

  private async processedBy(read: LoopRecordRead, call: number, change: Commit): Promise<Step> {
    const step = await this.host.commit(read, call, 'processed', change)
    if (step === 'progress') this.processed.add(call)
    return step
  }

  private async producedOf(
    read: LoopRecordRead,
    call: number,
    consumption: ReceivedEntry['consumption'],
  ): Promise<Outcome<ProducedResult, Failure>> {
    const { deps } = this.host
    const received = await deps.entries.receivedOf({ ...this.host.at(), consumption })
    if ('failure' in received) return received
    const entry = received.ok.find(item => item.delivery.key.kind === 'result')
    if (entry === undefined) throw new TypeError(`the record feeds ${consumption}, not received`)
    if (entry.delivery.producer === 'model') {
      const result = await modelResultOf(deps, this.host.at(), call, entry)
      return 'failure' in result ? result : succeed(result.ok.produced)
    }
    const pending = read.effects.find(item => item.pending.consumption === consumption)?.pending
    if (pending?.kind !== 'tool' || pending.association !== 'associated')
      return fail({ kind: 'unavailable', owner: 'loop-engine', diagnostic: `call ${call} is gone` })
    const { material: source, ...expected } = entry
    const material = await deps.materials.read({ ...this.host.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(this.host.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result of call ${call} is not readable`)
    return succeed(toolResultOf(this.host.access.tenant, pending.reference, delivery))
  }
}
