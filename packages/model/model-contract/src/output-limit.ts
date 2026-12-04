import type { ContextLimits } from './profile.ts'
import type { Parameter } from './root.ts'

// The output limit a request carries so that its input and output fit the window together;
// null while the largest output fits, or when the profile counts the input on its own limit.
export function fittingOutputLimit(context: ContextLimits, inputTokens: bigint): bigint | null {
  if (context.input !== null) return null
  const room = BigInt(context.window.provided) - inputTokens
  if (BigInt(context.output.provided) <= room) return null
  return room > 1n ? room : 1n
}

/** The context a request takes: its input and the output limit it carries. */
export function contextTokensOf(context: ContextLimits, inputTokens: bigint): bigint {
  return inputTokens + (fittingOutputLimit(context, inputTokens) ?? BigInt(context.output.provided))
}

export function withOutputLimit(
  parameters: readonly Parameter[],
  limit: bigint | null,
): readonly Parameter[] {
  if (limit === null) return parameters
  const current = parameters.find(parameter => parameter.kind === 'max-output-tokens')
  if (current !== undefined && BigInt(current.value) <= limit) return parameters
  return [
    ...parameters.filter(parameter => parameter.kind !== 'max-output-tokens'),
    { kind: 'max-output-tokens', value: String(limit) },
  ]
}
