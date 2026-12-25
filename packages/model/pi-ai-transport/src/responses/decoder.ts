import {
  judgeBlockIdentity,
  type BlockId,
  type ContentReference,
} from '@omne-harness/content-block'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type {
  GrowingContent,
  MediaReaderBinding,
  ModelBlock,
  ModelFault,
} from '@omne-harness/model-contract'
import type {
  CallAccountReport,
  ProviderDiagnostic,
  TransportFact,
  TransportTermination,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { RouteAccounting } from '../config.ts'
import { unreportedCost } from '../cost-lookup.ts'
import type { PiProtocolFrame, PiResponseDecoder } from '../family.ts'
import { plainDecimal } from '../chat-completions/decimal.ts'
import { tokenEstimate } from '../token-price.ts'
import {
  argumentLimits,
  BUFFER_TRUNCATION,
  FRAME_TOO_LARGE,
  fittingStart,
  payloadFits,
  STATE_TOO_LARGE,
  type ReplyBudget,
  type StateTooLarge,
} from '../reply-budget.ts'
import type { ToolNames } from '../chat-completions/tool-names.ts'
import { skippedEvent } from '../skipped-events.ts'
import { said } from '../termination.ts'
import {
  readEvent,
  type DoneItem,
  type PartStep,
  type ResponsesEvent,
  type Usage,
} from './events.ts'
import type { PairedText } from '../reasoning-residue.ts'
import { sealItems } from './reasoning.ts'
import { callArguments, ITEM_TYPES, type VideoCommand } from './video.ts'
import type { ItemEntry, ResponsesLimits, ResponsesRecord } from './vocabulary.ts'

export type ResponsesDecoderInput = Readonly<{
  record: ResponsesRecord
  accounting: RouteAccounting
  limits: ResponsesLimits
  budget: ReplyBudget
  names: ToolNames
  video?: Readonly<{
    name: string
    reader: MediaReaderBinding
    table: ReadonlyMap<string, ContentReference>
  }> | null
}>

const ACCOUNT_EVENT = 'usage'
const SHOWN = Object.freeze({ toHuman: true, toModel: true })
const HIDDEN = Object.freeze({ toHuman: false, toModel: true })
const STOP_WORD = /^[a-z][a-z_]{0,63}$/

type Written = Readonly<{ kind: 'text' | 'thinking'; index: string; value: string }>
type ToolUse = Readonly<{ kind: 'tool'; index: string; id: string; name: string; json: string }>

/** The part of the open item that grows now: a text part of a message, a summary part of reasoning. */
type Growing = Readonly<{ index: string; at: number; value: string }>

// `count` is how many parts of the item were closed; the next part has that number.
type Open =
  | Readonly<{
      kind: 'reasoning' | 'message'
      at: number
      id: string
      count: number
      growing: Growing | null
    }>
  | Readonly<{ kind: 'function_call'; at: number; id: string; tool: ToolUse }>
  | Readonly<{ kind: 'video_call'; at: number; id: string; callId: string; command: VideoCommand }>

type Streaming = Readonly<{
  kind: 'streaming'
  started: boolean
  next: number
  expected: number
  open: Open | null
  closed: readonly (Written | ToolUse)[]
  entries: readonly ItemEntry[]
  buffered: number
}>

type Draining = Readonly<{ kind: 'draining' }>

type Finished = Readonly<{
  kind: 'finished'
  termination: TransportTermination
  usage: Usage
}>

type Phase = Streaming | Draining | Finished | Readonly<{ kind: 'ended' }>
type Step = Readonly<{ phase: Phase; facts: readonly TransportFact[] }>
type Refusal = Readonly<{ fault: ModelFault }>
type StepResult = Step | Refusal
type Work = { phase: Streaming; facts: TransportFact[] }

const ENDED = Object.freeze({ kind: 'ended' as const })
const START: Streaming = Object.freeze({
  kind: 'streaming',
  started: false,
  next: 0,
  expected: 0,
  open: null,
  closed: [],
  entries: [],
  buffered: 0,
})
const DRAINING: Draining = Object.freeze({ kind: 'draining' })

export function createResponsesDecoder(input: ResponsesDecoderInput): PiResponseDecoder {
  let phase: Phase = START
  let left: Streaming | null = null
  const skipped = new Set<string>()
  const settle = (result: StepResult): Outcome<readonly TransportFact[], ModelFault> => {
    if ('fault' in result) {
      if (phase.kind === 'streaming') left = phase
      phase = ENDED
      return { failure: result.fault }
    }
    phase = result.phase
    return { ok: result.facts }
  }
  return Object.freeze({
    accept: (frame: PiProtocolFrame) => settle(accept(input, phase, frame, skipped)),
    end: () => settle(end(input, phase)),
    frameDropped: () => settle(frameDropped(input, phase)),
    cutOff: () => {
      const from = phase.kind === 'streaming' ? phase : left
      phase = ENDED
      left = null
      const cut = from === null ? null : cutShort(input, from)
      return cut === null || 'fault' in cut ? [] : cut.facts
    },
  })
}

function accept(
  input: ResponsesDecoderInput,
  phase: Phase,
  frame: PiProtocolFrame,
  skipped: Set<string>,
): StepResult {
  if (phase.kind === 'ended') return protocol('frame-after-end')
  if (frame.kind === 'end-marker')
    return phase.kind === 'finished' ? { phase, facts: [] } : protocol('unexpected-end-marker')
  if (phase.kind === 'finished') return protocol('content-after-finish')
  const read = readEvent(frame.value)
  if ('failure' in read) return protocol(read.failure)
  const event = read.ok
  if (event.type === 'skipped') return { phase, facts: skippedEvent(skipped, event.name) }
  if (event.type === 'failed') return inBandError(event.code, event.errorType, event.words)
  if (phase.kind === 'draining')
    return event.type === 'completed' || event.type === 'incomplete'
      ? {
          phase: { kind: 'finished', termination: BUFFER_TRUNCATION, usage: event.usage },
          facts: [],
        }
      : { phase, facts: [] }
  return stream(input, phase, event)
}

function frameDropped(input: ResponsesDecoderInput, phase: Phase): StepResult {
  if (phase.kind === 'ended') return protocol('frame-after-end')
  if (phase.kind === 'draining') return { phase, facts: [] }
  if (phase.kind === 'finished') return protocol(FRAME_TOO_LARGE)
  return cutShort(input, phase) ?? protocol(FRAME_TOO_LARGE)
}

function cutShort(input: ResponsesDecoderInput, phase: Streaming): StepResult | null {
  if (!phase.started) return null
  const cut = phase.open?.kind === 'reasoning' ? 'reasoning' : 'content'
  return truncate(input, { phase, facts: [] }, cut)
}

function stream(
  input: ResponsesDecoderInput,
  phase: Streaming,
  event: Exclude<ResponsesEvent, { type: 'failed' | 'skipped' }>,
): StepResult {
  if (event.type === 'created') return started(phase)
  if (!phase.started) return protocol('event-before-start')
  const work: Work = { phase, facts: [] }
  switch (event.type) {
    case 'in-progress':
      return work
    case 'item-added':
      return added(input, work, event)
    case 'item-done':
      return itemDone(input, work, event)
    case 'text':
    case 'summary':
      return partStep(input, work, event)
    case 'arguments':
      return argumentsStep(input, work, event)
    case 'completed':
    case 'incomplete':
      return finish(input, work, event)
    default: {
      const _exhaustive: never = event
      return _exhaustive
    }
  }
}

function started(phase: Streaming): StepResult {
  if (phase.started) return protocol('response-restarted')
  return { phase: { ...phase, started: true }, facts: [] }
}

function openBlock(work: Work, content: GrowingContent): string {
  const index = String(work.phase.next)
  work.facts.push({ kind: 'block-open', index, mode: 'append', ...content })
  work.phase = { ...work.phase, next: work.phase.next + 1 }
  return index
}

function added(
  input: ResponsesDecoderInput,
  work: Work,
  event: Extract<ResponsesEvent, { type: 'item-added' }>,
): StepResult {
  const { at, item } = event
  if (work.phase.open !== null || at !== work.phase.expected) return protocol('item-out-of-order')
  if (item.type === 'video_call') {
    if ((input.video ?? null) === null) return protocol('unsupported-item')
    const { command, id, callId } = item
    work.phase = { ...work.phase, open: { kind: 'video_call', at, id, callId, command } }
    return work
  }
  if (item.type !== 'function_call') {
    const open: Open = { kind: item.type, at, id: item.id, count: 0, growing: null }
    work.phase = { ...work.phase, open }
    return work
  }
  const index = openBlock(work, { content: 'tool-arguments', tool: item.name })
  const tool: ToolUse = { kind: 'tool', index, id: item.callId, name: item.name, json: '' }
  work.phase = { ...work.phase, open: { kind: 'function_call', at, id: item.id, tool } }
  return argumentsStep(input, work, { at, delta: item.arguments })
}

type PartOpen = Extract<Open, { kind: 'reasoning' | 'message' }>

function opened(work: Work, open: PartOpen, content: 'text' | 'thinking'): void {
  const index = openBlock(work, { content })
  const growing = { index, at: open.count, value: '' }
  work.phase = { ...work.phase, open: { ...open, growing } }
}

function grow(input: ResponsesDecoderInput, work: Work, piece: string): StepResult {
  const open = work.phase.open
  if (piece === '' || open === null || (open.kind !== 'reasoning' && open.kind !== 'message'))
    return work
  if (open.growing === null) return work
  const kept = fittingStart(piece, input.budget.bufferBytes - work.phase.buffered)
  const buffered = work.phase.buffered + Buffer.byteLength(kept)
  const { growing } = open
  if (kept !== '') work.facts.push({ kind: 'block-delta', index: growing.index, delta: kept })
  const grown = { ...growing, value: growing.value + kept }
  work.phase = { ...work.phase, buffered, open: { ...open, growing: grown } }
  if (kept === piece) return work
  return truncate(input, work, open.kind === 'message' ? 'content' : 'reasoning')
}

function truncate(input: ResponsesDecoderInput, work: Work, cut: 'content' | 'reasoning') {
  const open = work.phase.open
  if (open?.kind === 'message' && open.growing) {
    const { index, value } = open.growing
    const written: Written = { kind: 'text', index, value }
    work.phase = { ...work.phase, closed: [...work.phase.closed, written] }
  }
  const sealed = sealAll(input, work, true, cut === 'content')
  if (sealed !== null && 'fault' in sealed) return sealed
  return { phase: DRAINING, facts: work.facts }
}

function closed(work: Work, open: PartOpen, part: number): StepResult {
  if (open.growing?.at !== part) return protocol('stop-out-of-place')
  const { index, value } = open.growing
  const written: Written = { kind: open.kind === 'message' ? 'text' : 'thinking', index, value }
  work.phase = {
    ...work.phase,
    open: { ...open, growing: null, count: open.count + 1 },
    closed: [...work.phase.closed, written],
  }
  return work
}

type PartRun = (
  input: ResponsesDecoderInput,
  work: Work,
  open: PartOpen,
  step: PartStep,
) => StepResult
type PartRule = Readonly<{ misplaced: string; run: PartRun }>

const unchanged: PartRun = (_input, work) => work

const TEXT_STEPS: Readonly<Record<PartStep['kind'], PartRule>> = {
  start: {
    misplaced: 'part-out-of-order',
    run: (input, work, open, step) => {
      if (open.growing !== null || open.count !== step.part) return protocol('part-out-of-order')
      opened(work, open, 'text')
      return grow(input, work, step.text)
    },
  },
  delta: {
    misplaced: 'delta-out-of-place',
    run: (input, work, open, step) =>
      open.growing?.at === step.part
        ? grow(input, work, step.text)
        : protocol('delta-out-of-place'),
  },
  'text-done': {
    misplaced: 'stop-out-of-place',
    run: (_input, work, open, step) => closed(work, open, step.part),
  },
  end: {
    misplaced: 'stop-out-of-place',
    run: (_input, work, open, step) =>
      open.growing === null && open.count === step.part + 1 ? work : protocol('stop-out-of-place'),
  },
}

// A summary part opens with its first text; one with no text opens no block and only counts.
const SUMMARY_STEPS: Readonly<Record<PartStep['kind'], PartRule>> = {
  start: { misplaced: 'delta-out-of-place', run: unchanged },
  delta: {
    misplaced: 'delta-out-of-place',
    run: (input, work, open, step) => {
      const next = open.growing === null ? open.count : open.growing.at
      if (next !== step.part) return protocol('delta-out-of-place')
      if (open.growing === null) opened(work, open, 'thinking')
      return grow(input, work, step.text)
    },
  },
  'text-done': {
    misplaced: 'stop-out-of-place',
    run: (_input, work, open, step) => {
      if (open.growing !== null || step.text !== '') return closed(work, open, step.part)
      if (open.count !== step.part) return protocol('stop-out-of-place')
      work.phase = { ...work.phase, open: { ...open, count: open.count + 1 } }
      return work
    },
  },
  end: { misplaced: 'delta-out-of-place', run: unchanged },
}

function partStep(
  input: ResponsesDecoderInput,
  work: Work,
  event: Extract<ResponsesEvent, { type: 'text' | 'summary' }>,
): StepResult {
  const rule = (event.type === 'text' ? TEXT_STEPS : SUMMARY_STEPS)[event.step.kind]
  const open = work.phase.open
  const kind = event.type === 'text' ? 'message' : 'reasoning'
  if (open === null || open.kind !== kind || open.at !== event.at) return protocol(rule.misplaced)
  return rule.run(input, work, open, event.step)
}

function argumentsStep(
  input: ResponsesDecoderInput,
  work: Work,
  { at, delta }: Readonly<{ at: number; delta: string | null }>,
): StepResult {
  const open = work.phase.open
  if (open?.kind !== 'function_call' || open.at !== at) return protocol('delta-out-of-place')
  if (delta === null || delta === '') return work
  const buffered = work.phase.buffered + Buffer.byteLength(delta)
  if (buffered > input.budget.bufferBytes) return truncate(input, work, 'content')
  work.facts.push({ kind: 'block-delta', index: open.tool.index, delta })
  const json = open.tool.json + delta
  work.phase = { ...work.phase, buffered, open: { ...open, tool: { ...open.tool, json } } }
  return work
}

function wholeVideoCall(
  input: ResponsesDecoderInput,
  work: Work,
  item: Extract<DoneItem, { type: 'video_call' }>,
): ToolUse | null {
  const video = input.video ?? null
  if (video === null) return null
  const json = writeJsonText(callArguments(item.command, item.item, video.table, video.reader))
  const index = openBlock(work, { content: 'tool-arguments', tool: video.name })
  work.facts.push({ kind: 'block-delta', index, delta: json })
  return { kind: 'tool', index, id: item.callId, name: video.name, json }
}

function itemDone(
  input: ResponsesDecoderInput,
  work: Work,
  { at, item }: Extract<ResponsesEvent, { type: 'item-done' }>,
): StepResult {
  const open = work.phase.open
  if (open === null || open.at !== at || open.id !== item.id) return protocol('item-out-of-place')
  const entry = entryOf(open, item)
  if (entry === null) return protocol('item-out-of-place')
  const read = item.type === 'video_call' ? wholeVideoCall(input, work, item) : null
  const tool = open.kind === 'function_call' ? [open.tool] : read === null ? [] : [read]
  work.phase = {
    ...work.phase,
    open: null,
    expected: work.phase.expected + 1,
    closed: [...work.phase.closed, ...tool],
    entries: [...work.phase.entries, entry],
  }
  return work
}

function entryOf(open: Open, item: DoneItem): ItemEntry | null {
  if (open.kind === 'function_call')
    return item.type === 'function_call' && item.callId === open.tool.id
      ? { type: 'function_call', id: item.id, callId: item.callId }
      : null
  if (open.kind === 'video_call')
    return item.type === 'video_call' &&
      item.callId === open.callId &&
      item.command === open.command
      ? { type: ITEM_TYPES[item.command], id: item.id, callId: item.callId, item: item.item }
      : null
  if (open.kind !== item.type || open.growing !== null) return null
  if (item.type === 'reasoning') return { type: 'reasoning', item: item.item }
  return item.type === 'message'
    ? { type: 'message', id: item.id, parts: open.count, phase: item.phase }
    : null
}

function finish(
  input: ResponsesDecoderInput,
  work: Work,
  event: Extract<ResponsesEvent, { type: 'completed' | 'incomplete' }>,
): StepResult {
  if (work.phase.open !== null) return protocol('finish-with-open-item')
  const termination = terminationOf(work.phase, event)
  if (termination === null) return protocol('finish-without-reason')
  let ending = termination
  if (termination.kind === 'completed') {
    const sealed = sealAll(input, work, termination.reason === 'limit', true)
    if (sealed !== null && 'fault' in sealed) return sealed
    if (sealed !== null) ending = BUFFER_TRUNCATION
  }
  return {
    phase: { kind: 'finished', termination: ending, usage: event.usage },
    facts: work.facts,
  }
}

const UNREPORTED: Usage = Object.freeze({
  input: null,
  output: null,
  cacheRead: null,
  cacheWrite: null,
  reasoning: null,
  cost: null,
})

function terminationOf(
  phase: Streaming,
  event: Extract<ResponsesEvent, { type: 'completed' | 'incomplete' }>,
): TransportTermination | null {
  if (event.type === 'incomplete') {
    if (event.reason === null) return null
    if (event.reason === 'max_output_tokens')
      return { kind: 'completed', reason: 'limit', truncation: 'output-budget' }
    return failed(
      'input-rejected',
      `finish-reason-${STOP_WORD.test(event.reason) ? event.reason : 'other'}`,
    )
  }
  if (phase.closed.length === 0) return failed('upstream-protocol', 'finish-without-content')
  const calls = phase.closed.some(block => block.kind === 'tool')
  return { kind: 'completed', reason: calls ? 'tool-suggestions' : 'stop' }
}

function failed(
  cause: 'input-rejected' | 'upstream-protocol',
  diagnostic: string,
): TransportTermination {
  return { kind: 'failed', fault: { cause, diagnostic, upstreamStatus: null } }
}

function sealAll(
  input: ResponsesDecoderInput,
  work: Work,
  truncated: boolean,
  reasoning: boolean,
): Refusal | StateTooLarge | null {
  const paired: PairedText[] = []
  const calls = new Set<string>()
  for (const block of work.phase.closed) {
    const sealed =
      block.kind !== 'tool'
        ? written(block)
        : truncated
          ? wholeCall(input, block)
          : toolCall(input, block)
    if (sealed === null) continue
    if ('fault' in sealed) return sealed
    if (block.kind === 'thinking') paired.push({ id: sealed.id, text: block.value })
    if (block.kind === 'tool') calls.add(block.id)
    work.facts.push({ kind: 'block-seal', index: block.index, block: sealed })
  }
  if (!reasoning) return null
  const entries = work.phase.entries.filter(entry => !isCall(entry) || calls.has(entry.callId))
  return sealReasoning(input, work, entries, paired)
}

function wholeCall(input: ResponsesDecoderInput, block: ToolUse): ModelBlock | null {
  const sealed = toolCall(input, block)
  return 'fault' in sealed || sealed.kind !== 'tool_call' ? null : sealed
}

function isCall(entry: ItemEntry): entry is Extract<ItemEntry, { callId: string }> {
  return entry.type !== 'reasoning' && entry.type !== 'message'
}

function written(block: Written): ModelBlock {
  return { kind: block.kind, id: blockId(block.index), visibility: SHOWN, text: block.value }
}

function toolCall(input: ResponsesDecoderInput, block: ToolUse): ModelBlock | Refusal {
  const decoded = decodeArguments(input, block.json)
  const head = {
    id: blockId(block.index),
    visibility: SHOWN,
    callId: block.id,
    name: input.names.canonical(block.name),
  }
  return decoded === null
    ? { kind: 'tool_call_unparsed', ...head, raw: block.json }
    : { kind: 'tool_call', ...head, arguments: decoded }
}

function decodeArguments(input: ResponsesDecoderInput, text: string): JsonValue | null {
  if (text.length === 0) return { kind: 'object', entries: [] }
  const read = readJsonText(text, argumentLimits(input.limits.toolArguments, input.budget))
  return read.kind === 'ok' ? read.value : null
}

// Only a reasoning item or a phase has anything to go back; without either nothing is sealed.
function sealReasoning(
  input: ResponsesDecoderInput,
  work: Work,
  entries: readonly ItemEntry[],
  paired: readonly PairedText[],
): StateTooLarge | null {
  const carries = entries.some(
    entry => entry.type === 'reasoning' || (entry.type === 'message' && entry.phase !== null),
  )
  if (!carries) return null
  const payload = sealItems(entries, paired)
  if (!payloadFits(input.budget, payload)) return STATE_TOO_LARGE
  const index = String(work.phase.next)
  work.phase = { ...work.phase, next: work.phase.next + 1 }
  work.facts.push({
    kind: 'block-seal',
    index,
    block: {
      kind: 'reasoning_state',
      id: blockId(index),
      visibility: HIDDEN,
      payload,
      pairs: paired.map(item => item.id),
    },
  })
  return null
}

function end(input: ResponsesDecoderInput, phase: Phase): StepResult {
  switch (phase.kind) {
    case 'streaming':
      return {
        fault: { cause: 'stream-lost', diagnostic: 'ended-without-finish', upstreamStatus: null },
      }
    case 'draining':
      return end(input, { kind: 'finished', termination: BUFFER_TRUNCATION, usage: UNREPORTED })
    case 'finished': {
      const usage = writtenOf(input.record, phase.usage)
      const uncached = uncachedInput(usage)
      return {
        phase: ENDED,
        facts: [
          accountFact(input, { ...phase, usage }, uncached === 'negative' ? null : uncached),
          ...(uncached === 'negative'
            ? [diagnosticFact({ kind: 'usage-inconsistent', field: 'input' })]
            : []),
          { kind: 'ended', termination: phase.termination },
        ],
      }
    }
    case 'ended':
      return protocol('decoder-already-ended')
    default: {
      const _exhaustive: never = phase
      return _exhaustive
    }
  }
}

function counted(name: string, lexeme: string | null): CallAccountReport['usage'][number] {
  return lexeme === null
    ? { name, state: 'unknown', unit: 'token' }
    : { name, state: 'known', lexeme, unit: 'token' }
}

function writtenOf(record: ResponsesRecord, usage: Finished['usage']): Finished['usage'] {
  const omitted = record.usage?.cacheWrite === 'omitted-at-zero'
  return omitted && usage.input !== null && usage.cacheWrite === null
    ? { ...usage, cacheWrite: '0' }
    : usage
}

function uncachedInput({ input, cacheRead, cacheWrite }: Finished['usage']): string | null {
  if (input === null || cacheRead === null || cacheWrite === null) return null
  const remainder = BigInt(input) - BigInt(cacheRead) - BigInt(cacheWrite)
  return remainder < 0n ? 'negative' : String(remainder)
}

// The interface does not report which upstream served: the record pins exactly one, or the provider served it.
function accountFact(
  input: ResponsesDecoderInput,
  phase: Finished,
  uncached: string | null,
): TransportFact {
  const { usage } = phase
  const report: CallAccountReport = {
    usage: [
      counted('input', uncached),
      counted('output', usage.output),
      counted('cache-read', usage.cacheRead),
      counted('cache-write', usage.cacheWrite),
      counted('reasoning', usage.reasoning),
    ],
    cost:
      usage.cost === null
        ? (tokenEstimate(
            input.record.price,
            { ...usage, input: uncached },
            input.accounting.costUnit,
          ) ?? unreportedCost(input.accounting))
        : costOf(usage, input.accounting),
    trimmed: { state: 'unknown', unit: 'token' },
    place:
      input.record.serving === null
        ? input.accounting.place
        : `${input.accounting.place}/${input.record.serving.reports[0]}`,
    duration: { state: 'unknown' },
    revision: '1',
  }
  return { kind: 'account', event: ACCOUNT_EVENT, value: report }
}

function costOf(usage: Usage, accounting: RouteAccounting): CallAccountReport['cost'] {
  const { costUnit } = accounting
  if (usage.cost === null) return unreportedCost(accounting)
  const lexeme = plainDecimal(usage.cost)
  if (lexeme !== null) return [{ state: 'known', lexeme, unit: costUnit, source: 'billable' }]
  return [{ state: 'unknown', unit: costUnit, source: 'billable' }]
}

function inBandError(code: string | null, errorType: string | null, words: string | null): Refusal {
  const cause =
    errorType === 'authentication'
      ? 'credential'
      : code === 'server_error' || code === 'rate_limit_exceeded'
        ? 'upstream-unavailable'
        : code === 'invalid_prompt' ||
            code === 'permission_denied' ||
            code === 'image_content_policy_violation'
          ? 'input-rejected'
          : 'unclassified'
  const fault = said({ cause, diagnostic: 'in-band-error', upstreamStatus: null }, words)
  const throttled = cause === 'upstream-unavailable' && code === 'rate_limit_exceeded'
  return { fault: throttled ? { ...fault, throttled: true } : fault }
}

function blockId(index: string): BlockId {
  const judged = judgeBlockIdentity({ id: `b${index}`, visibility: SHOWN })
  if ('rejected' in judged) throw new Error(`block identity b${index} was refused`)
  return judged.ok.id
}

function diagnosticFact(value: ProviderDiagnostic): TransportFact {
  return { kind: 'diagnostic', value }
}

function protocol(diagnostic: string): Refusal {
  return { fault: { cause: 'upstream-protocol', diagnostic, upstreamStatus: null } }
}
