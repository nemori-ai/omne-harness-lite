import type { TenantId } from '@omne-harness/legal-identity'
import {
  sourceRequestIdentities,
  type InputId,
  type SessionId,
} from '@omne-harness/session-contract'
import { UNIT_ORIGIN_OWNER, unitOfRecord, type UnitOrigin } from './inputs.ts'
import { NOTIFICATION_INPUT_SOURCE } from './sources.ts'

export type HistoryEntry = Readonly<{ kind: string; payload: unknown }>

export const DEPTH_KINDS: readonly string[] = ['run.started', 'message.system_reminder']
const RUN_STARTED = 'run.started'

function unitIn(entry: HistoryEntry): UnitOrigin | null {
  const source = (entry.payload as { source?: { owner?: unknown; record?: unknown } } | null)
    ?.source
  return source?.owner === UNIT_ORIGIN_OWNER ? unitOfRecord(source.record) : null
}

const initialOf = (entry: HistoryEntry): readonly unknown[] => {
  const initial = (entry.payload as { initial?: unknown } | null)?.initial
  return Array.isArray(initial) ? initial : []
}

/** `complete` false: these entries do not reach back to the turn before the one in progress. */
export type WakeDepth = Readonly<{ depth: number; complete: boolean }>

/** How deep the turn in progress stands, from its session's entries newest first: the deepest unit among the inputs it began with and the ones that came since; 0 without any. */
export function wakeDepthIn(
  entries: readonly HistoryEntry[],
  inputOf: (unit: string) => InputId,
): WakeDepth {
  const began = entries.findIndex(entry => entry.kind === RUN_STARTED)
  if (began === -1) return { depth: 0, complete: false }
  const initial = new Set(initialOf(entries[began]!))
  const before = entries.slice(began + 1)
  const previous = before.findIndex(entry => entry.kind === RUN_STARTED)
  const since = entries.slice(0, began).flatMap(entry => unitIn(entry) ?? [])
  const opening = (previous === -1 ? before : before.slice(0, previous))
    .flatMap(entry => unitIn(entry) ?? [])
    .filter(origin => initial.has(inputOf(origin.unit)))
  const depth = Math.max(0, ...[...since, ...opening].map(origin => origin.depth))
  return { depth, complete: previous !== -1 || opening.length >= initial.size }
}

/** The input a unit is in a session: what Session's intake names it, whoever computes it. */
export const unitInputOf =
  (tenant: TenantId, session: SessionId) =>
  (unit: string): InputId =>
    sourceRequestIdentities({ tenant, source: NOTIFICATION_INPUT_SOURCE, request: unit, session })
      .input
