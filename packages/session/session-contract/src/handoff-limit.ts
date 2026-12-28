import { goesOnInTheNext } from './compaction-request.ts'
import { entries, invalid, originOf, sourceOf } from './decision-support.ts'
import { encodeEntry } from './entries.ts'
import type { Decision } from './judgments.ts'
import type { SessionCommand } from './ports.ts'
import { handedOffEnough, handoffsSoFar } from './handoff-count.ts'
import type { WorkSnapshot } from './values.ts'

/** The session would hand its work on, were it not for how often the work was handed on already. */
export const atHandoffLimit = (
  snapshot: Parameters<typeof goesOnInTheNext>[0] & Pick<WorkSnapshot, 'segment'>,
  limit: number,
): boolean => goesOnInTheNext(snapshot) && handedOffEnough(snapshot, limit)

export function decideHandoffLimit(
  snapshot: WorkSnapshot,
  { input }: Extract<SessionCommand, { kind: 'noteHandoffLimit' }>,
): Decision {
  if (snapshot.limitTold === true) return invalid('session', 'the limit was told already')
  if (!Number.isSafeInteger(input.limit) || input.limit < 1)
    return invalid('limit', 'not a number of handoffs')
  if (!atHandoffLimit(snapshot, input.limit)) return invalid('session', 'not at the handoff limit')
  const told = { kind: 'session.handoff-limit-reached', handoffs: handoffsSoFar(snapshot) } as const
  return entries([encodeEntry(told, originOf(sourceOf(input.operation, 'derived')))])
}
