import type { ToolResultView } from './conversation.ts'
import { isRecord, textOf, type Plain } from './plain.ts'

/** How a call in the background ended when no input tells of it. */
export type Settled = 'withdrawn' | 'kept'

function toolReferenceOf(payload: Plain): string | undefined {
  const registration = isRecord(payload) ? payload['registration'] : undefined
  const binding = isRecord(registration) ? registration['binding'] : undefined
  const producer = isRecord(binding) ? binding['producer'] : undefined
  return isRecord(producer) && producer['kind'] === 'tool' ? textOf(producer['call']) : undefined
}

export function noteConsumption(consumed: Map<string, string>, payload: Plain): void {
  const consumption = isRecord(payload) ? textOf(payload['consumption']) : undefined
  const reference = toolReferenceOf(payload)
  if (consumption !== undefined && reference !== undefined) consumed.set(consumption, reference)
}

export function noteSettled(
  settled: Map<string, Settled>,
  consumed: ReadonlyMap<string, string>,
  payload: Plain,
): void {
  if (!isRecord(payload)) return
  const { consumption, disposition } = payload
  const reference = consumed.get(textOf(consumption) ?? '')
  if (reference === undefined || !isRecord(disposition) || disposition['kind'] !== 'kept') return
  settled.set(reference, disposition['reason'] === 'archived' ? 'withdrawn' : 'kept')
}

export function settledResult(
  settled: ReadonlyMap<string, Settled>,
  result: ToolResultView | null,
  reference: string | undefined,
): ToolResultView | null {
  const outcome = reference === undefined ? undefined : settled.get(reference)
  return result?.outcome === 'background' && outcome !== undefined ? { ...result, outcome } : result
}
