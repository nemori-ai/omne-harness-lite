import type { Failure, LoopFacts, ProducedResult } from '@omne-harness/agent-contract'
import type * as M from '@omne-harness/model-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { replyMessageId } from './identities.ts'

type Message = LoopFacts['inputs'][number]
export type ModelOutcome = Readonly<{
  produced: ProducedResult
  settlement: Pick<M.Settlement, 'termination' | 'source' | 'replay'>
}> &
  (
    | Readonly<{ kind: 'reply'; reply: Extract<Message, { role: 'assistant' }> }>
    | Readonly<{ kind: 'interrupted' }>
    | Readonly<{ kind: 'unusable' }>
  )
export type ModelResult = ModelOutcome &
  Readonly<{
    parts: readonly M.ResultPart[]
  }>

function sealedReasoning(part: M.ResultPart): boolean {
  return (
    part.kind === 'sealed' &&
    (part.block.kind === 'reasoning_state' || part.block.kind === 'thinking')
  )
}

function truncated(parts: readonly M.ResultPart[]): boolean {
  return parts.some(part => part.kind === 'partial')
}

// A result that carries a replay range keeps its reasoning state, so the next request can carry it
// back; without one the reasoning is left out, as no request could carry it.
export function consumeModelResult(
  input: Parameters<typeof replyMessageId>,
  value: Omit<ModelResult, 'kind'>,
): Outcome<ModelResult, Failure> {
  const range = value.settlement.replay
  const content =
    range === undefined ? value.parts.filter(part => !sealedReasoning(part)) : value.parts
  const terminal = value.settlement.termination
  if (terminal.kind === 'interrupted') return succeed({ ...value, kind: 'interrupted' })
  if (terminal.kind === 'failed') return succeed({ ...value, kind: 'unusable' })
  const blocks: M.ModelBlock[] = []
  for (const part of content) {
    if (part.kind === 'sealed') blocks.push(part.block)
  }
  const [first, ...rest] = blocks
  if (first === undefined || truncated(content)) return succeed({ ...value, kind: 'unusable' })
  const all = [first, ...rest]
  const at = all.flatMap((block, index) => (block.kind === 'reasoning_state' ? [index] : []))
  return succeed({
    ...value,
    kind: 'reply',
    reply: {
      id: replyMessageId(...input),
      role: 'assistant',
      blocks: [first, ...rest],
      ...(range === undefined ? {} : { replay: { ...range, at } }),
    },
  })
}

const DIAGNOSTIC_LIMIT = 120

export function noReplyReason(result: Pick<ModelResult, 'settlement' | 'parts'>): string {
  const terminal = result.settlement.termination
  if (terminal.kind !== 'failed') return truncated(result.parts) ? 'model-truncated' : 'no-reply'
  const diagnostic = encodeURIComponent(terminal.fault.diagnostic.slice(0, DIAGNOSTIC_LIMIT))
  return `model-failed/${terminal.fault.cause}/${diagnostic === '' ? '-' : diagnostic}`
}
