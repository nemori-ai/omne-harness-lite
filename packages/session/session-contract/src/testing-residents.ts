import type { HistoryEntry, ResidentReference } from './faces.ts'
import { residentsNow } from './segment.ts'
import type { WorkSnapshot } from './values.ts'

/** The sessions that hold a resident under this key now, one row each. */
export function residentReferences(
  { lifecycle, tenant, session, ...held }: WorkSnapshot,
  key: string,
): readonly ResidentReference[] {
  if (lifecycle === 'archived') return []
  const { residentKeys, residents } = residentsNow(held)
  return residentKeys.flatMap(pair => {
    const resident = residents.find(item => item.capability === pair.capability)
    return pair.key === key && resident !== undefined
      ? [{ tenant, session, capability: pair.capability, shape: resident.shape }]
      : []
  })
}

/** Which session of the thread this entry is of, as a page of its history says it: nothing for the first one. */
export function pageSegment(
  entries: readonly HistoryEntry[],
  earliest: HistoryEntry | undefined,
): Readonly<{ segment?: number }> {
  const written = earliest === undefined ? [] : entries.slice(0, entries.indexOf(earliest) + 1)
  const opened = written.filter(entry => entry.kind === 'session.opened').length
  return opened === 0 ? {} : { segment: opened + 1 }
}
