import type { ModelFault } from '@omne-harness/model-contract'

/** The bytes of a request its upstream refused for its size; null for any other failure, a refusal of this side included. */
export function refusedBytes(fault: ModelFault): number | null {
  if (fault.cause !== 'input-over-limit' || fault.upstreamStatus === null) return null
  const { metric, actual } = fault.reported
  if (metric !== 'request-bytes' || actual === null) return null
  const bytes = Number(actual)
  return Number.isSafeInteger(bytes) && bytes > 1 ? bytes : null
}
