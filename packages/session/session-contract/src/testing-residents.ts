import type { HistoryEntry, ResidentReference } from './faces.ts'
import type { WorkSnapshot } from './values.ts'

/** The sessions that hold a resident under this key now, one row each. */
export function residentReferences(
  { lifecycle, tenant, session, residents, residentKeys = [] }: WorkSnapshot,
  key: string,
): readonly ResidentReference[] {
  if (lifecycle === 'archived') return []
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

/** Where the entries of one session of the thread lie among them all. Null: there is none. */
export function segmentRange(
  entries: readonly HistoryEntry[],
  segment: number | undefined,
): Readonly<{ lower: number; upper: number }> | null {
  if (segment === undefined) return { lower: 0, upper: entries.length }
  const begins = [0, ...entries.flatMap(({ kind }, at) => (kind === 'session.opened' ? [at] : []))]
  const lower = begins[segment - 1]
  return lower === undefined ? null : { lower, upper: begins[segment] ?? entries.length }
}
