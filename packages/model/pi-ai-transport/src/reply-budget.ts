import type { JsonLimits } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import type { TransportTermination } from '@omne-harness/model-contract/provider'

// Measured, reasoning that came twice counted once: 5.31 at most over every family's recorded
// streams, 4.89 over eleven real replies of 15,000 to 33,000 tokens; the rest holds untokened summaries.
export const BYTES_PER_OUTPUT_TOKEN = 8

export type ReplyBudget = Readonly<{ outputTokens: number; bufferBytes: number }>

export type JsonStructureLimits = Readonly<Omit<JsonLimits, 'maxBytes' | 'maxStringLength'>>

/** Null when the request carries no output limit and no profile window: its reply cannot be bounded. */
export function replyBudgetOf(request: LlmModelRequest): ReplyBudget | null {
  const explicit = request.parameters.find(parameter => parameter.kind === 'max-output-tokens')
  const tokens = explicit?.value ?? request.contextWindow?.output
  if (tokens === undefined) return null
  const outputTokens = Number(tokens)
  return { outputTokens, bufferBytes: outputTokens * BYTES_PER_OUTPUT_TOKEN }
}

export const FRAME_TOO_LARGE = 'sse-event-too-large'

export const BUFFER_TRUNCATION: TransportTermination = Object.freeze({
  kind: 'completed',
  reason: 'limit',
  truncation: 'buffer-budget',
})

export type StateTooLarge = Readonly<{ tooLarge: true }>

export const STATE_TOO_LARGE: StateTooLarge = Object.freeze({ tooLarge: true })

export function payloadFits(budget: ReplyBudget, payload: string): boolean {
  return Buffer.byteLength(payload, 'utf8') <= budget.bufferBytes
}

export const FRAME_OVERHEAD_BYTES = 65_536

export function frameLimitsOf(
  budget: ReplyBudget,
  json: JsonLimits,
): Readonly<{ maxEventBytes: number; json: JsonLimits }> {
  const maxEventBytes = budget.bufferBytes + FRAME_OVERHEAD_BYTES
  return {
    maxEventBytes,
    json: { ...json, maxBytes: maxEventBytes, maxStringLength: maxEventBytes },
  }
}

export function argumentLimits(structure: JsonStructureLimits, budget: ReplyBudget): JsonLimits {
  return { ...structure, maxBytes: budget.bufferBytes, maxStringLength: budget.bufferBytes }
}

/** The longest start of a text that fits in a number of UTF-8 bytes, cut between code points. */
export function fittingStart(text: string, bytes: number): string {
  if (bytes <= 0) return ''
  if (Buffer.byteLength(text, 'utf8') <= bytes) return text
  let used = 0
  let end = 0
  for (const point of text) {
    const size = Buffer.byteLength(point, 'utf8')
    if (used + size > bytes) break
    used += size
    end += point.length
  }
  return text.slice(0, end)
}
