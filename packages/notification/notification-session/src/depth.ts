import type { TenantId } from '@omne-harness/legal-identity'
import {
  sourceRequestIdentities,
  type InputId,
  type SessionId,
} from '@omne-harness/session-contract'
import { UNIT_ORIGIN_OWNER, unitOfRecord, type UnitOrigin } from './inputs.ts'
import { NOTIFICATION_INPUT_SOURCE } from './sources.ts'

export type HistoryEntry = Readonly<{ kind: string; payload: unknown }>

const RUN_STARTED = 'run.started'
const HANDED_OFF = 'session.handed-off'
export const DEPTH_KINDS: readonly string[] = [RUN_STARTED, 'message.system_reminder', HANDED_OFF]

function unitIn(entry: HistoryEntry): UnitOrigin | null {
  const source = (entry.payload as { source?: { owner?: unknown; record?: unknown } } | null)
    ?.source
  return source?.owner === UNIT_ORIGIN_OWNER ? unitOfRecord(source.record) : null
}

const initialOf = (entry: HistoryEntry): readonly unknown[] => {
  const initial = (entry.payload as { initial?: unknown } | null)?.initial
  return Array.isArray(initial) ? initial : []
}

/** `earlier`: these entries reach back to the turn before the one in progress. `complete`: they hold every unit the turn stands on. */
export type WakeDepth = Readonly<{ depth: number; complete: boolean; earlier: boolean }>

/** How deep the turn in progress stands, from its session's entries newest first: the deepest unit among the inputs it began with and the ones that came since; 0 without any. */
export function wakeDepthIn(
  entries: readonly HistoryEntry[],
  inputsOf: (unit: string) => readonly InputId[],
): WakeDepth {
  const began = entries.findIndex(entry => entry.kind === RUN_STARTED)
  if (began === -1) return { depth: 0, complete: false, earlier: false }
  const initial = new Set(initialOf(entries[began]!))
  const before = entries.slice(began + 1)
  const earlier = before.some(entry => entry.kind === RUN_STARTED)
  const since = entries.slice(0, began).flatMap(entry => unitIn(entry) ?? [])
  const opening = before
    .flatMap(entry => unitIn(entry) ?? [])
    .filter(origin => inputsOf(origin.unit).some(input => initial.has(input)))
  const depth = Math.max(0, ...[...since, ...opening].map(origin => origin.depth))
  return { depth, complete: earlier || opening.length >= initial.size, earlier }
}

/** The input a unit is in a session: what Session's intake names it, whoever computes it. */
export const unitInputOf =
  (tenant: TenantId, session: SessionId) =>
  (unit: string): InputId =>
    sourceRequestIdentities({ tenant, source: NOTIFICATION_INPUT_SOURCE, request: unit, session })
      .input

/** The history of a session page by page, each page newest first, until there is no more. Undefined: it cannot be read on. */
export type HistoryPages = (
  session: SessionId,
) => AsyncIterable<readonly HistoryEntry[] | undefined>

async function lastTurnIn(
  pages: AsyncIterable<readonly HistoryEntry[] | undefined>,
  inputsOf: (unit: string) => readonly InputId[],
  part: Readonly<{ handedOff: boolean; continues: boolean }>,
): Promise<WakeDepth | undefined> {
  const entries: HistoryEntry[] = []
  let found: WakeDepth = { depth: 0, complete: false, earlier: false }
  for await (const page of pages) {
    if (page === undefined) return undefined
    entries.push(...page)
    const end = part.handedOff ? entries.findIndex(entry => entry.kind === HANDED_OFF) : -1
    if (part.handedOff && end === -1) continue
    found = wakeDepthIn(entries.slice(end + 1), inputsOf)
    if (part.continues ? found.earlier : found.complete) break
  }
  return found
}

/** How deep the turn in progress of the last segment stands. The first turn of a session that continues another goes on with the turn that handed off, so it stands as deep as that one. Undefined: it cannot be read now. */
export async function turnDepthAlong(
  tenant: TenantId,
  segments: readonly SessionId[],
  pages: HistoryPages,
): Promise<number | undefined> {
  const last = segments.length - 1
  let depth = 0
  for (let at = last; at >= 0; at -= 1) {
    const inputsOf = (unit: string) =>
      segments.slice(0, at + 1).map(session => unitInputOf(tenant, session)(unit))
    const part = { handedOff: at < last, continues: at > 0 }
    const turn = await lastTurnIn(pages(segments[at]!), inputsOf, part)
    if (turn === undefined) return undefined
    depth = Math.max(depth, turn.depth)
    if (turn.earlier) break
  }
  return depth
}
