import { residentsNow, type WorkSnapshot } from '@omne-harness/session-contract'
import type { PlannedResidents } from './residents.ts'


/** Whether a session under this definition continues the one it was forked from: it named no other definition. */
export const continues = (source: Pick<WorkSnapshot, 'definition'>, definition: string): boolean =>
  source.definition.name === definition

/** What a session forked under the definition of its source keeps resident from the start: what the source keeps, as it took it. Its definition is not evaluated again, so its first request can carry the tool declarations of the call it was forked at. */
export function inheritedResidents(
  source: Parameters<typeof residentsNow>[0],
): PlannedResidents {
  const { residents, residentKeys: keys, segments } = residentsNow(source)
  return {
    residents,
    keys,
    ...(segments.length === 0 ? {} : { segments }),
  }
}

/** How a run that starts stands to a fork: not the first run of a forked session (`no`); the first run of one made under the definition of its source (`continues`: it starts as it was made, what it took stands and nothing is evaluated anew), or under another (`other`: its first request computes its own layers and declares what it keeps); or of one whose source cannot be read now (`unread`: its definition is evaluated). */
export type ForkedStart = 'no' | 'continues' | 'other' | 'unread'
