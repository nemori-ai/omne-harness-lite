import type {
  Failure,
  LoopCutSource,
  LoopDroppedBlock,
  ProducedResult,
} from '@omne-harness/agent-contract'
import type { Message } from '@omne-harness/message'
import type * as M from '@omne-harness/model-contract'
import { faultIsTransient } from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { replyMessageId } from './identities.ts'

type Reply = Extract<Message, { role: 'assistant' }>

type ModelOutcome = Readonly<{
  produced: ProducedResult
  settlement: Pick<M.Settlement, 'termination' | 'source' | 'replay'>
}> &
  (
    | Readonly<{ kind: 'reply'; reply: Reply }>
    | Readonly<{
        kind: 'truncated'
        reply: Reply | null
        source: LoopCutSource
        dropped: readonly LoopDroppedBlock[]
      }>
    | Readonly<{ kind: 'interrupted' }>
    | Readonly<{ kind: 'unusable' }>
  )
export type ModelResult = ModelOutcome &
  Readonly<{
    parts: readonly M.ResultPart[]
  }>

const isReasoning = (block: M.ModelBlock): boolean =>
  block.kind === 'reasoning_state' || block.kind === 'thinking'

type Partial = Extract<M.ResultPart, { kind: 'partial' }>

function droppedOf(part: Partial): LoopDroppedBlock {
  return part.content === 'tool-arguments'
    ? { kind: 'tool-call', name: part.tool }
    : { kind: part.content }
}

// Content that came before a passing fault is kept: Model does not ask again for a reply that began.
function cutBy(terminal: M.Termination, parts: readonly M.ResultPart[]): LoopCutSource | null {
  if (terminal.kind === 'completed') return terminal.reason === 'limit' ? terminal.truncation : null
  if (terminal.kind === 'interrupted' || parts.length === 0) return null
  return faultIsTransient(terminal.fault.cause) ? 'stream-broken' : null
}

const BROKEN: Failure = {
  kind: 'invalid',
  field: 'result',
  reason: 'partial-without-limit',
  disclosed: 'the model result holds a half-written block though the call was not cut at a limit',
}

// A result that carries a replay range keeps its reasoning state, so the next request can carry it
// back; without one the reasoning is left out, as no request could carry it.
export function consumeModelResult(
  input: Parameters<typeof replyMessageId>,
  value: Omit<ModelResult, 'kind'>,
): Outcome<ModelResult, Failure> {
  const range = value.settlement.replay
  const content =
    range === undefined
      ? value.parts.filter(part => part.kind !== 'sealed' || !isReasoning(part.block))
      : value.parts
  const terminal = value.settlement.termination
  if (terminal.kind === 'interrupted') return succeed({ ...value, kind: 'interrupted' })
  const cut = cutBy(terminal, value.parts)
  if (terminal.kind === 'failed' && cut === null) return succeed({ ...value, kind: 'unusable' })
  const blocks = content.flatMap(part => (part.kind === 'sealed' ? [part.block] : []))
  const halves = value.parts.flatMap(part => (part.kind === 'partial' ? [part] : []))
  const [first, ...rest] = blocks
  const reply: Reply | null =
    first === undefined
      ? null
      : {
          id: replyMessageId(...input),
          role: 'assistant',
          blocks: [first, ...rest],
          ...(range === undefined
            ? {}
            : {
                replay: {
                  ...range,
                  at: blocks.flatMap((block, at) => (block.kind === 'reasoning_state' ? [at] : [])),
                },
              }),
        }
  // Upstreams refuse an assistant message that ends in reasoning, so reasoning alone is not a reply.
  if (cut !== null)
    return succeed({
      ...value,
      kind: 'truncated',
      reply: blocks.every(isReasoning) ? null : reply,
      source: cut,
      dropped: halves.map(droppedOf),
    })
  if (halves.length > 0) return fail(BROKEN)
  return succeed(
    reply === null ? { ...value, kind: 'unusable' } : { ...value, kind: 'reply', reply },
  )
}

const DIAGNOSTIC_LIMIT = 120

export function noReplyReason(result: Pick<ModelResult, 'settlement'>): string {
  const terminal = result.settlement.termination
  if (terminal.kind !== 'failed') return 'no-reply'
  const diagnostic = encodeURIComponent(terminal.fault.diagnostic.slice(0, DIAGNOSTIC_LIMIT))
  return `model-failed/${terminal.fault.cause}/${diagnostic === '' ? '-' : diagnostic}`
}
