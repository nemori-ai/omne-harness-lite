import type { ContentBlock } from '@omne-harness/content-block'
import {
  decodeAgentOperationId,
  type Failure,
  type LoopAct,
  type LoopData,
  type LoopEffectTarget,
  type LoopFailureCause,
  type LoopAnswer,
  type LoopRecordEntry,
  type LoopRecordRead,
  type ProducedResult,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import type { Message } from '@omne-harness/message'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  resolveToolInvocationRef,
  type ToolCallId,
  type ToolInvocationRef,
} from '@omne-harness/tool-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { agentEvidence } from '../identities.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import type { Commit, LoopDrive, Step } from './drive.ts'
import { isSaid, type MessageAt } from './message-steps.ts'
import { modelResultOf } from './model-call.ts'
import { toolPlaceholderProduced } from '../tool-calls.ts'
import { askedTool } from './requests.ts'

type Issued = Readonly<{ target: LoopEffectTarget; request?: LoopData }>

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

// Where a result lands: the call it feeds, or action `index` of the batch it fills a slot of.
type Place = Readonly<{ call: number; index: number | undefined }>
const keyOf = (place: Place): string => `${place.call}/${place.index ?? '-'}`
const phaseOf = (place: Place): string =>
  place.index === undefined ? 'processed' : `processed-${place.index}`

function receivedAt(
  entry: LoopRecordEntry,
  acts: readonly LoopAct[],
): Readonly<{ place: Place; consumption: ReceivedEntry['consumption'] }> | null {
  if (
    entry.kind === 'fed' &&
    (entry.answer.kind === 'received' ||
      entry.answer.kind === 'rejected' ||
      entry.answer.kind === 'truncated')
  )
    return { place: { call: entry.call, index: undefined }, consumption: entry.answer.consumption }
  if (entry.kind !== 'slot' || entry.slot.kind !== 'received') return null
  const index = acts
    .filter(act => act.call === entry.call)
    .findIndex(act => act.action === entry.action)
  return { place: { call: entry.call, index }, consumption: entry.slot.consumption }
}

type Cut = Pick<Extract<LoopAnswer, { kind: 'truncated' }>, 'source' | 'dropped'>

function heardAs(
  consumption: ReceivedEntry['consumption'],
  cut: Cut | undefined,
  kept: boolean,
): LoopAnswer {
  if (cut === undefined) return { kind: 'received', consumption }
  return { kind: 'truncated', consumption, ...cut, ...(kept ? {} : { nothingKept: true }) }
}

// A received result is fed, then processed: the commit that processes it brings its producer event, so
// Session finds the call it answers. A message goes into history in the commit before.
export class ResultSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly processed = new Set<string>()
  private processedThrough = 0

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  /** Feeds a call its result, or fills the slot of action `index` of a batch with it, then marks it processed. */
  async present(
    read: LoopRecordRead,
    call: number,
    consumption: ReceivedEntry['consumption'],
    result: ProducedResult,
    message: Readonly<{ message: Message; at: MessageAt }> | null,
    more: Readonly<{
      slot?: Readonly<{ entry: LoopRecordEntry; index: number }>
      cut?: Cut
    }> = {},
  ): Promise<Step> {
    const { slot, cut } = more
    const fed: LoopRecordEntry = slot?.entry ?? {
      kind: 'fed',
      call,
      answer: heardAs(consumption, cut, message !== null),
    }
    const at = { call, index: slot?.index }
    const processing = this.processing(at, consumption, result)
    if (message === null) return this.processedBy(read, at, { append: [fed], ...processing })
    const said = await this.host.messages.say(read, message.at, message.message)
    if (!isSaid(said)) return said
    const landed: LoopRecordEntry =
      said.rejected === null || slot !== undefined
        ? fed
        : { kind: 'fed', call, answer: { kind: 'rejected', consumption, reason: said.rejected } }
    const phase = slot === undefined ? 'fed' : `slot-${slot.index}`
    const step = await this.host.write(read, call, phase, { append: [landed], ...said.parts })
    if (step !== 'progress') return step === 'changed' ? 'idle' : step
    const again = await this.host.deps.loops.journal.loadLoop(this.host.at())
    if ('failure' in again) return this.host.unless(again.failure)
    return this.processedBy(again.ok, at, processing)
  }

  async backgrounded(
    read: LoopRecordRead,
    call: number,
    entry: ReceivedEntry,
    issued: Issued,
  ): Promise<Step> {
    const { host } = this
    const { material: source, ...expected } = entry
    const material = await host.deps.materials.read({ ...host.access, source })
    if ('failure' in material) return host.unless(material.failure)
    const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
    const { delivery: received } = entry
    if (delivery?.kind !== 'placeholder' || received.key.kind !== 'placeholder')
      throw new TypeError(`the placeholder of call ${call} is not readable`)
    const tool = resolveToolInvocationRef(received.key.reference, host.access.tenant)
    if ('failure' in tool) throw new TypeError(`call ${call} names no tool call`)
    const went = await this.destinationOf(call, issued, tool.ok.call)
    if ('failure' in went) return host.unless(went.failure)
    const at = { call, index: undefined }
    const value = { backgrounded: { ...went.ok, call: String(received.key.reference) } }
    const fed: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'inline', value } }
    const result = toolPlaceholderProduced(tool.ok.call, delivery)
    return this.processedBy(read, at, {
      append: [fed],
      ...this.processing(at, entry.consumption, result),
    })
  }

  private async destinationOf(
    call: number,
    { target, request }: Issued,
    id: ToolCallId,
  ): Promise<Outcome<Readonly<Record<string, LoopData>>, Failure>> {
    const ports = this.host.deps.destinations
    if (ports === undefined) return succeed({})
    const asked = askedTool(call, target, request ?? null)
    if (asked === null) throw new TypeError(`call ${call} records a request the engine cannot ask`)
    const told = await ports.of({ ...this.host.access, ...asked, call: id })
    return 'failure' in told ? told : succeed(told.ok ?? {})
  }

  /** Answers a call with the failure it ends the execution on; its result is processed in the same commit. */
  fail(
    read: LoopRecordRead,
    call: number,
    consumption: ReceivedEntry['consumption'],
    result: ProducedResult,
    cause: LoopFailureCause,
    diagnostic: string,
  ): Promise<Step> {
    const place = { call, index: undefined }
    const fed: LoopRecordEntry = {
      kind: 'fed',
      call,
      answer: { kind: 'failed', consumption, cause, diagnostic },
    }
    return this.processedBy(read, place, {
      append: [fed],
      ...this.processing(place, consumption, result),
    })
  }

  /** Processes every result fed or slotted before this drive whose processing is not known to have landed. */
  async reprocess(read: LoopRecordRead): Promise<Step | null> {
    const acts = this.host.folded(read).acts
    for (; this.processedThrough < read.entries.length; this.processedThrough += 1) {
      const at = receivedAt(read.entries[this.processedThrough]!, acts)
      if (at === null || this.processed.has(keyOf(at.place))) continue
      const operation = decodeAgentOperationId(`loop-${at.place.call}-${phaseOf(at.place)}`)
      if ('failure' in operation) throw new TypeError(`call ${at.place.call} names no operation`)
      const known = await this.host.deps.journal.query({
        ...this.host.at(),
        operation: operation.ok,
      })
      if ('failure' in known) return this.host.unless(known.failure)
      if (known.ok.kind !== 'unknown') {
        this.processed.add(keyOf(at.place))
        continue
      }
      const result = await this.producedOf(read, at.place.call, at.consumption)
      if ('failure' in result) return this.host.unless(result.failure)
      return this.processedBy(read, at.place, this.processing(at.place, at.consumption, result.ok))
    }
    return null
  }

  private processing(
    place: Place,
    consumption: ReceivedEntry['consumption'],
    result: ProducedResult,
  ) {
    const named = place.index === undefined ? 'fed' : `slot-${place.index}`
    const record = `${this.host.execution}/loop/call-${place.call}/${named}`
    const completion = agentEvidence(record, consumption)
    return {
      events: [{ kind: 'producer' as const, result, consumption }],
      caller: { kind: 'processed' as const, result, consumption, completion },
    }
  }

  private async processedBy(read: LoopRecordRead, place: Place, change: Commit): Promise<Step> {
    const step = await this.host.commit(read, place.call, phaseOf(place), change)
    if (step === 'progress') this.processed.add(keyOf(place))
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
