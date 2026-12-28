import { segmentOf } from './segment.ts'
import type { WorkSnapshot } from './values.ts'

type Counted = Pick<WorkSnapshot, 'segment'>
export const handoffsSoFar = (snapshot: Counted): number => segmentOf(snapshot) - 1

export const handedOffEnough = (snapshot: Counted, limit: number): boolean =>
  handoffsSoFar(snapshot) >= limit
