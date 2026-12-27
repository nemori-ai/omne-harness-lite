import { segmentOf } from './segment.ts'
import type { WorkSnapshot } from './values.ts'

/** How often a work thread hands off while nobody lifted the limit. */
export const HANDOFF_LIMIT = 5

type Counted = Pick<WorkSnapshot, 'segment'>
export const handoffsSoFar = (snapshot: Counted): number => segmentOf(snapshot) - 1

export const handedOffEnough = (snapshot: Counted): boolean =>
  handoffsSoFar(snapshot) >= HANDOFF_LIMIT
