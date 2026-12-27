import { mayHandOff } from './compaction-request.ts'
import { entries, invalid, originOf, sourceOf } from './decision-support.ts'
import { encodeEntry } from './entries.ts'
import type { Decision } from './judgments.ts'
import type { SessionCommand } from './ports.ts'
import { segmentOf } from './segment.ts'
import type { WorkSnapshot } from './values.ts'

/** How often a work thread hands off while nobody lifted the limit. */
export const HANDOFF_LIMIT = 5

export const handoffsSoFar = (snapshot: Pick<WorkSnapshot, 'segment'>): number =>
  segmentOf(snapshot) - 1

/** The session would hand its work on, were it not for how often the work was handed on already. */
export const atHandoffLimit = (
  snapshot: Parameters<typeof mayHandOff>[0] & Pick<WorkSnapshot, 'segment'>,
): boolean => mayHandOff(snapshot) && handoffsSoFar(snapshot) >= HANDOFF_LIMIT

export function decideHandoffLimit(
  snapshot: WorkSnapshot,
  { input }: Extract<SessionCommand, { kind: 'noteHandoffLimit' }>,
): Decision {
  if (snapshot.limitTold === true) return invalid('session', 'the limit was told already')
  if (!atHandoffLimit(snapshot)) return invalid('session', 'not at the handoff limit')
  const told = { kind: 'session.handoff-limit-reached', handoffs: handoffsSoFar(snapshot) } as const
  return entries([encodeEntry(told, originOf(sourceOf(input.operation, 'derived')))])
}
