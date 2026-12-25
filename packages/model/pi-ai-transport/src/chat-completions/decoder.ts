// Derived from pi 1.0.0, commit a13d35a742c6ef8462812a28fbe1d8c8b7431c32 (the chunk loop of
// `stream`, finishBlock, mapStopReason; the source file is named in provenance.json). Copyright
// (c) 2025 Mario Zechner. MIT: ../../LICENSE.pi. See provenance.json.
import { judgeBlockIdentity, type BlockId } from '@omne-harness/content-block'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import type { GrowingContent, ModelBlock, ModelFault } from '@omne-harness/model-contract'
import type {
  CallAccountReport,
  ProviderDiagnostic,
  TransportFact,
  TransportTermination,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { RouteAccounting } from '../config.ts'
import { unreportedCost } from '../cost-lookup.ts'
import type { PiProtocolFrame, PiResponseDecoder, Refusal as RequestRefusal } from '../family.ts'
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
import { said, statusFault } from '../termination.ts'
import {
  readChunk,
  type Chunk,
  type Delta,
  type DetailFragment,
  type ToolFragment,
} from './chunk.ts'
import { plainDecimal } from './decimal.ts'
import {
  detailSize,
  hookDetails,
  joinDetail,
  REDACTED,
  visibleTextOf,
  type JoinedDetail,
} from './details.ts'
import type { ToolNames } from './tool-names.ts'
import type {
  ChatCompletionsLimits,
  ChatCompletionsRecord,
  GatewayUsage,
  VendorHooks,
} from './vocabulary.ts'

export type DecoderInput = Readonly<{
  record: ChatCompletionsRecord
  accounting: RouteAccounting
  hooks: VendorHooks
  limits: ChatCompletionsLimits
  budget: ReplyBudget
  names: ToolNames
}>

const ACCOUNT_EVENT = 'usage'
const NO_USAGE: GatewayUsage = Object.freeze({
  promptTokens: null,
  completionTokens: null,
  cachedTokens: null,
  reasoningTokens: null,
  raw: Object.freeze({}),
})

const SHOWN = Object.freeze({ toHuman: true, toModel: true })
const HIDDEN = Object.freeze({ toHuman: false, toModel: true })

type OpenBlock = Readonly<{ index: string; value: string }>

type ToolCall = Readonly<{
  key: string
  id: string | null
  name: string | null
  pending: string
  block: OpenBlock | null
}>

type VisibleSource = 'plain' | 'reasoning.text' | 'reasoning.summary'

type Serving = Readonly<{ model: string; provider: string }>

type Streaming = Readonly<{
  kind: 'streaming'
  serving: Serving | null
  next: number
  text: OpenBlock | null
  thinking: OpenBlock | null
  source: VisibleSource | null
  details: readonly JoinedDetail[]
  buffered: number
  plain: number
  visible: number
  tools: readonly ToolCall[]
  usage: GatewayUsage | null
}>

type Finished = Readonly<{
  kind: 'finished'
  serving: Serving
  finish: string
  termination: TransportTermination
  tail: number
  usage: GatewayUsage | null
}>

type Faulted = Readonly<{ kind: 'faulted'; finished: Finished; fault: ModelFault }>

type Draining = Readonly<{ kind: 'draining'; serving: Serving; usage: GatewayUsage | null }>

type Ended = Readonly<{ kind: 'ended' }>

type Phase = Streaming | Draining | Finished | Faulted | Ended

type Step = Readonly<{ phase: Phase; facts: readonly TransportFact[] }>

type Refusal = Readonly<{ fault: ModelFault }>

type StepResult = Step | Refusal

const START: Streaming = Object.freeze({
  kind: 'streaming',
  serving: null,
  next: 0,
  text: null,
  thinking: null,
  source: null,
  details: [],
  buffered: 0,
  plain: 0,
  visible: 0,
  tools: [],
  usage: null,
})

const ENDED: Ended = Object.freeze({ kind: 'ended' })

export function createChatCompletionsDecoder(input: DecoderInput): PiResponseDecoder {
  let phase: Phase = START
  let left: Streaming | null = null
  const settle = (
    result: StepResult,
    faulted: (fault: ModelFault) => Phase,
  ): Outcome<readonly TransportFact[], ModelFault> => {
    if ('fault' in result) {
      if (phase.kind === 'streaming') left = phase
      phase = faulted(result.fault)
      return { failure: result.fault }
    }
    phase = result.phase
    return { ok: result.facts }
  }
  return Object.freeze({
    accept: (frame: PiProtocolFrame) => {
      const current = phase
      return settle(accept(input, current, frame), fault => afterFault(current, fault))
    },
    end: () => settle(end(input, phase), () => ENDED),
    frameDropped: () => {
      const current = phase
      return settle(frameDropped(input, current), fault => afterFault(current, fault))
    },
    cutOff: () => {
      const from = phase.kind === 'streaming' ? phase : left
      phase = ENDED
      left = null
      const cut = from === null ? null : cutShort(input, from)
      return cut === null || 'fault' in cut ? [] : cut.facts
    },
    ...(input.hooks.replayRefused === undefined
      ? {}
      : { refused: replayRefusalBy(input.hooks.replayRefused) }),
  })
}

function replayRefusalBy(says: NonNullable<VendorHooks['replayRefused']>) {
  return (status: number, body: string): RequestRefusal | null => {
    const reason = says(status, body)
    if (reason === null) return null
    const fault: ModelFault = {
      cause: 'replay-rejected',
      replayCarried: true,
      diagnostic: 'replay-signature',
      upstreamStatus: String(status),
    }
    return { fault, at: null, reason }
  }
}

function afterFault(phase: Phase, fault: ModelFault): Phase {
  switch (phase.kind) {
    case 'finished':
      return { kind: 'faulted', finished: phase, fault }
    case 'faulted':
      return phase
    case 'streaming':
    case 'draining':
    case 'ended':
      return ENDED
    default: {
      const _exhaustive: never = phase
      return _exhaustive
    }
  }
}

function accept(input: DecoderInput, phase: Phase, frame: PiProtocolFrame): StepResult {
  if (phase.kind === 'ended' || phase.kind === 'faulted') return protocol('frame-after-end')
  if (frame.kind === 'end-marker') return { phase, facts: [] }
  const chunk = readChunk(frame.value)
  if ('failure' in chunk) return protocol(chunk.failure)
  return reduce(input, phase, chunk.ok)
}

function frameDropped(input: DecoderInput, phase: Phase): StepResult {
  if (phase.kind === 'ended' || phase.kind === 'faulted') return protocol('frame-after-end')
  if (phase.kind === 'draining') return { phase, facts: [] }
  if (phase.kind === 'finished') return protocol(FRAME_TOO_LARGE)
  return cutShort(input, phase) ?? protocol(FRAME_TOO_LARGE)
}

function cutShort(input: DecoderInput, phase: Streaming): StepResult | null {
  if (phase.serving === null) return null
  const work: Work = { phase: { ...phase, serving: phase.serving }, facts: [] }
  const answering = phase.text !== null || phase.tools.length > 0
  return truncate(input, work, answering ? CUT_CONTENT : CUT_REASONING)
}

function end(input: DecoderInput, phase: Phase): StepResult {
  switch (phase.kind) {
    case 'streaming':
      return {
        fault: { cause: 'stream-lost', diagnostic: 'ended-without-finish', upstreamStatus: null },
      }
    case 'draining':
      return accounted(input, phase, BUFFER_TRUNCATION)
    case 'finished':
      return accounted(input, phase, phase.termination)
    case 'faulted':
      return accounted(input, phase.finished, { kind: 'failed', fault: phase.fault })
    case 'ended':
      return protocol('decoder-already-ended')
    default: {
      const _exhaustive: never = phase
      return _exhaustive
    }
  }
}

function accounted(
  input: DecoderInput,
  finished: Readonly<{ serving: Serving; usage: GatewayUsage | null }>,
  termination: TransportTermination,
): StepResult {
  const usage = input.hooks.usage(finished.usage ?? NO_USAGE)
  if (!('ok' in usage)) return { fault: usage.failure }
  const report: CallAccountReport = {
    usage: usage.ok.items,
    cost: costOf(finished.usage, input.accounting),
    trimmed: { state: 'unknown', unit: 'token' },
    place: `${input.accounting.place}/${finished.serving.provider}`,
    duration: { state: 'unknown' },
    revision: '1',
  }
  return {
    phase: ENDED,
    facts: [
      { kind: 'account', event: ACCOUNT_EVENT, value: report },
      ...usage.ok.diagnostics.map(diagnosticFact),
      { kind: 'ended', termination },
    ],
  }
}

function reduce(
  input: DecoderInput,
  phase: Streaming | Draining | Finished,
  chunk: Chunk,
): StepResult {
  if (chunk.error !== null) return inBandError(chunk.error.code, chunk.error.words)
  const serving = servingOf(input.record, phase.serving, chunk)
  if ('fault' in serving) return serving
  switch (phase.kind) {
    case 'streaming':
      return stream(input, { ...phase, serving: serving.ok }, chunk)
    case 'draining':
      return { phase: { ...phase, usage: chunk.usage ?? phase.usage }, facts: [] }
    case 'finished':
      return tail(input.record, { ...phase, serving: serving.ok }, chunk)
  }
}

function servingOf(
  record: ChatCompletionsRecord,
  fixed: Serving | null,
  chunk: Chunk,
): Readonly<{ ok: Serving }> | Refusal {
  if (fixed === null) {
    if (chunk.model === null || chunk.provider === null) return protocol('serving-not-reported')
    if (!record.serving.reports.includes(chunk.provider)) return protocol('provider-not-pinned')
    return { ok: { model: chunk.model, provider: chunk.provider } }
  }
  if (chunk.provider !== null && chunk.provider !== fixed.provider)
    return protocol('provider-changed')
  if (chunk.model !== null && chunk.model !== fixed.model) return protocol('model-changed')
  return { ok: fixed }
}

function inBandError(code: number | null, words: string | null): Refusal {
  const diagnostic = 'in-band-error'
  if (code !== null) return { fault: said(statusFault(code, diagnostic), words) }
  return { fault: said({ cause: 'unclassified', diagnostic, upstreamStatus: null }, words) }
}

type Serves = Streaming & Readonly<{ serving: Serving }>

type Work = { phase: Serves; facts: TransportFact[] }

function stream(input: DecoderInput, phase: Serves, chunk: Chunk): StepResult {
  const work: Work = {
    phase: chunk.usage === null ? phase : { ...phase, usage: chunk.usage },
    facts: [],
  }
  const choice = chunk.choice
  if (choice === null) return work
  const applied = applyDelta(input, work, choice.delta)
  if (applied !== null) return 'cut' in applied ? truncate(input, work, applied) : applied
  if (choice.finish === null) return work
  return finish(input, work, choice.finish, choice.atLimit)
}

type Cut = Readonly<{ cut: 'content' | 'reasoning' }>

const CUT_CONTENT: Cut = Object.freeze({ cut: 'content' })
const CUT_REASONING: Cut = Object.freeze({ cut: 'reasoning' })

function applyDelta(input: DecoderInput, work: Work, delta: Delta): Refusal | Cut | null {
  for (const piece of [delta.content, delta.refusal]) {
    if (piece === null) continue
    const kept = fittingStart(piece, input.budget.bufferBytes - countedBytes(work.phase))
    work.phase = { ...work.phase, buffered: work.phase.buffered + bytesOf(kept) }
    if (kept.length > 0) appendText(work, kept)
    if (kept !== piece) return CUT_CONTENT
  }
  for (const fragment of delta.details) {
    const added = addDetail(input, work, fragment)
    if (added !== null) return added
  }
  const pieces = visiblePieces(work, delta)
  for (const piece of pieces) {
    const kept = work.phase.source === 'plain' ? plainTaken(input, work, piece) : piece
    if (kept.length > 0) appendThinking(work, kept)
    if (kept !== piece) return CUT_REASONING
  }
  for (const fragment of delta.toolCalls) {
    const added = addToolFragment(input, work, fragment)
    if (added !== null) return added
  }
  return null
}

const bytesOf = (text: string): number => Buffer.byteLength(text)

function countedBytes(phase: Streaming): number {
  return phase.buffered + Math.max(phase.plain, phase.visible)
}

function plainTaken(input: DecoderInput, work: Work, piece: string): string {
  const { buffered, plain } = work.phase
  const kept = fittingStart(piece, input.budget.bufferBytes - buffered - plain)
  work.phase = { ...work.phase, plain: plain + bytesOf(kept) }
  return kept
}

function truncate(input: DecoderInput, work: Work, cut: Cut): StepResult {
  const sealed = sealAll(input, work, true, cut.cut === 'content')
  if (sealed !== null && 'fault' in sealed) return sealed
  const { serving, usage } = work.phase
  return { phase: { kind: 'draining', serving, usage }, facts: work.facts }
}

function open(work: Work, content: GrowingContent): OpenBlock {
  const index = String(work.phase.next)
  work.phase = { ...work.phase, next: work.phase.next + 1 }
  work.facts.push({ kind: 'block-open', index, mode: 'append', ...content })
  return { index, value: '' }
}

function filled(work: Work, block: OpenBlock, delta: string): OpenBlock {
  work.facts.push({ kind: 'block-delta', index: block.index, delta })
  return { index: block.index, value: block.value + delta }
}

function appendText(work: Work, piece: string): void {
  const block = work.phase.text ?? open(work, { content: 'text' })
  work.phase = { ...work.phase, text: filled(work, block, piece) }
}

function appendThinking(work: Work, piece: string): void {
  const block = work.phase.thinking ?? open(work, { content: 'thinking' })
  work.phase = { ...work.phase, thinking: filled(work, block, piece) }
}

function visiblePieces(work: Work, delta: Delta): readonly string[] {
  const plain = delta.reasoning !== null && delta.reasoning !== REDACTED ? [delta.reasoning] : []
  const fromDetails = (type: DetailFragment['type']): readonly string[] =>
    delta.details.flatMap(fragment => {
      const text = fragment.type === type ? visibleTextOf(fragment) : null
      return text === null ? [] : [text]
    })
  const pieces: Readonly<Record<VisibleSource, readonly string[]>> = {
    plain,
    'reasoning.text': fromDetails('reasoning.text'),
    'reasoning.summary': fromDetails('reasoning.summary'),
  }
  const source =
    work.phase.source ?? VISIBLE_SOURCES.find(candidate => pieces[candidate].length > 0) ?? null
  if (source === null) return []
  work.phase = { ...work.phase, source }
  return pieces[source]
}

const VISIBLE_SOURCES: readonly VisibleSource[] = ['plain', 'reasoning.text', 'reasoning.summary']

function addDetail(input: DecoderInput, work: Work, fragment: DetailFragment): Cut | null {
  const { details } = work.phase
  const joined = joinDetail(details, fragment)
  const after = detailSize(joined.at(-1))
  const before = joined.length > details.length ? detailSize(undefined) : detailSize(details.at(-1))
  const next = {
    ...work.phase,
    buffered: work.phase.buffered + after.rest - before.rest,
    visible: work.phase.visible + after.visible - before.visible,
    details: joined,
  }
  if (countedBytes(next) > input.budget.bufferBytes) return CUT_REASONING
  work.phase = next
  return null
}

function addToolFragment(
  input: DecoderInput,
  work: Work,
  fragment: ToolFragment,
): Refusal | Cut | null {
  const known = work.phase.tools.find(call => call.key === fragment.index)
  let call: ToolCall = known ?? {
    key: fragment.index,
    id: null,
    name: null,
    pending: '',
    block: null,
  }
  if (fragment.id !== null) {
    if (call.id !== null && call.id !== fragment.id) return protocol('tool-call-id-changed')
    call = { ...call, id: fragment.id }
  }
  if (fragment.name !== null) {
    if (call.name !== null && call.name !== fragment.name) return protocol('tool-name-changed')
    call = call.block === null ? named(work, call, fragment.name) : call
  }
  if (fragment.arguments !== null) {
    const next = { ...work.phase, buffered: work.phase.buffered + bytesOf(fragment.arguments) }
    if (countedBytes(next) > input.budget.bufferBytes) return CUT_CONTENT
    work.phase = next
    call =
      call.block === null
        ? { ...call, pending: call.pending + fragment.arguments }
        : { ...call, block: filled(work, call.block, fragment.arguments) }
  }
  const tools =
    known === undefined
      ? [...work.phase.tools, call]
      : work.phase.tools.map(item => (item.key === call.key ? call : item))
  work.phase = { ...work.phase, tools }
  return null
}

function named(work: Work, call: ToolCall, name: string): ToolCall {
  const block = open(work, { content: 'tool-arguments', tool: name })
  return {
    ...call,
    name,
    pending: '',
    block: call.pending.length === 0 ? block : filled(work, block, call.pending),
  }
}

type Ending =
  | Readonly<{ kind: 'completed'; reason: 'stop' | 'tool-suggestions' | 'limit' }>
  | Readonly<{ kind: 'failed' }>

function endingOf(finish: string): Ending {
  switch (finish) {
    case 'stop':
      return { kind: 'completed', reason: 'stop' }
    case 'tool_calls':
      return { kind: 'completed', reason: 'tool-suggestions' }
    case 'length':
      return { kind: 'completed', reason: 'limit' }
    default:
      return { kind: 'failed' }
  }
}

function callCut(input: DecoderInput, work: Work): boolean {
  return work.phase.tools.some(
    call => call.block === null || decodeArguments(input, call.block.value) === null,
  )
}

const AT_LIMIT: Ending = Object.freeze({ kind: 'completed', reason: 'limit' })

const FINISH_WORD = /^[a-z][a-z_]{0,63}$/

function finish(input: DecoderInput, work: Work, value: string, atLimit: boolean): StepResult {
  const said = endingOf(value)
  const ending = said.kind === 'completed' && atLimit && callCut(input, work) ? AT_LIMIT : said
  const limited = ending.kind === 'completed' && ending.reason === 'limit'
  if (!limited && work.phase.tools.some(call => call.block === null))
    return protocol('tool-call-without-name')
  let termination = finishTermination(work.phase, ending, value)
  if (termination.kind === 'completed') {
    const sealed = sealAll(input, work, limited, true)
    if (sealed !== null && 'fault' in sealed) return sealed
    if (sealed !== null) termination = BUFFER_TRUNCATION
  }
  const { serving, usage } = work.phase
  return {
    phase: { kind: 'finished', serving, finish: value, termination, tail: 0, usage },
    facts: work.facts,
  }
}

function finishTermination(phase: Serves, ending: Ending, value: string): TransportTermination {
  if (ending.kind === 'failed')
    return failedFinish(
      'input-rejected',
      `finish-reason-${FINISH_WORD.test(value) ? value : 'other'}`,
    )
  const calls = phase.tools.some(call => call.block !== null)
  const content = calls || phase.text !== null || phase.thinking !== null
  if (ending.reason !== 'limit' && !content)
    return failedFinish('upstream-protocol', 'finish-without-content')
  if (ending.reason === 'tool-suggestions' && !calls)
    return failedFinish('upstream-protocol', 'finish-without-tool-call')
  return ending.reason === 'limit'
    ? { kind: 'completed', reason: 'limit', truncation: 'output-budget' }
    : { kind: 'completed', reason: ending.reason }
}

function failedFinish(
  cause: 'input-rejected' | 'upstream-protocol',
  diagnostic: string,
): TransportTermination {
  return { kind: 'failed', fault: { cause, diagnostic, upstreamStatus: null } }
}

function sealAll(
  input: DecoderInput,
  work: Work,
  truncated: boolean,
  reasoning: boolean,
): Refusal | StateTooLarge | null {
  const { text, thinking, tools } = work.phase
  const thinkingId = thinking === null ? null : blockId(thinking.index)
  const seals: { index: string; block: () => ModelBlock | Refusal | null }[] = []
  if (text !== null) seals.push({ index: text.index, block: () => written('text', text) })
  if (thinking !== null && reasoning)
    seals.push({ index: thinking.index, block: () => written('thinking', thinking) })
  for (const call of tools) {
    const block = call.block
    if (block !== null)
      seals.push({
        index: block.index,
        block: () => (truncated ? wholeCall(input, call, block) : toolCall(input, call, block)),
      })
  }
  for (const seal of seals.toSorted((left, right) => Number(left.index) - Number(right.index))) {
    const block = seal.block()
    if (block === null) continue
    if ('fault' in block) return block
    work.facts.push({ kind: 'block-seal', index: seal.index, block })
  }
  return reasoning ? sealReasoning(input, work, thinkingId) : null
}

function wholeCall(input: DecoderInput, call: ToolCall, block: OpenBlock): ModelBlock | null {
  if (block.value.length === 0) return null
  const sealed = toolCall(input, call, block)
  return 'fault' in sealed || sealed.kind !== 'tool_call' ? null : sealed
}

function written(kind: 'text' | 'thinking', block: OpenBlock): ModelBlock {
  return { kind, id: blockId(block.index), visibility: SHOWN, text: block.value }
}

function toolCall(input: DecoderInput, call: ToolCall, block: OpenBlock): ModelBlock | Refusal {
  if (call.id === null) return protocol('tool-call-without-id')
  if (call.name === null) return protocol('tool-call-without-name')
  const decoded = decodeArguments(input, block.value)
  const head = {
    id: blockId(block.index),
    visibility: SHOWN,
    callId: call.id,
    name: input.names.canonical(call.name),
  }
  return decoded === null
    ? { kind: 'tool_call_unparsed', ...head, raw: block.value }
    : { kind: 'tool_call', ...head, arguments: decoded }
}

function decodeArguments(input: DecoderInput, text: string): JsonValue | null {
  if (text.length === 0) return { kind: 'object', entries: [] }
  const read = readJsonText(text, argumentLimits(input.limits.toolArguments, input.budget))
  return read.kind === 'ok' ? read.value : null
}

function sealReasoning(
  input: DecoderInput,
  work: Work,
  thinkingId: BlockId | null,
): Refusal | StateTooLarge | null {
  const codec = input.hooks.reasoning
  const { details, thinking } = work.phase
  if (codec === null || details.length === 0) return null
  const paired =
    thinking === null || thinkingId === null ? [] : [{ id: thinkingId, text: thinking.value }]
  const sealed = codec.seal(hookDetails(details), paired)
  if (!('ok' in sealed)) return { fault: sealed.failure }
  if (sealed.ok.some(({ payload }) => !payloadFits(input.budget, payload))) return STATE_TOO_LARGE
  for (const { payload } of sealed.ok) {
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
        pairs: thinkingId === null ? [] : [thinkingId],
      },
    })
  }
  return null
}

function tail(record: ChatCompletionsRecord, phase: Finished, chunk: Chunk): StepResult {
  const count = phase.tail + 1
  if (count > record.wire.usageTail.maxFrames) return protocol('usage-tail-too-long')
  const choice = chunk.choice
  if (choice !== null) {
    if (!isEmptyDelta(choice.delta)) return protocol('content-after-finish')
    if (choice.finish !== null && choice.finish !== phase.finish) return protocol('finish-changed')
  }
  return {
    phase: { ...phase, tail: count, usage: chunk.usage ?? phase.usage },
    facts: [],
  }
}

function isEmptyDelta(delta: Delta): boolean {
  return (
    delta.content === null &&
    delta.refusal === null &&
    delta.reasoning === null &&
    delta.details.length === 0 &&
    delta.toolCalls.length === 0
  )
}

function blockId(index: string): BlockId {
  const judged = judgeBlockIdentity({ id: `b${index}`, visibility: SHOWN })
  if ('rejected' in judged) throw new Error(`block identity b${index} was refused`)
  return judged.ok.id
}

function diagnosticFact(value: ProviderDiagnostic): TransportFact {
  return { kind: 'diagnostic', value }
}

function costOf(
  usage: GatewayUsage | null,
  accounting: RouteAccounting,
): CallAccountReport['cost'] {
  const { costUnit } = accounting
  const cost = usage?.raw['cost']
  if (cost === undefined || cost.kind === 'null') return unreportedCost(accounting)
  const lexeme = cost.kind === 'number' ? plainDecimal(cost.lexeme) : null
  if (lexeme !== null) return [{ state: 'known', lexeme, unit: costUnit, source: 'billable' }]
  return [{ state: 'unknown', unit: costUnit, source: 'billable' }]
}

function protocol(diagnostic: string): Refusal {
  return { fault: { cause: 'upstream-protocol', diagnostic, upstreamStatus: null } }
}
