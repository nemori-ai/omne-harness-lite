import type { HistoryEntry } from './content.ts'
import type { Item } from './conversation.ts'

/** The rows a day starts at, by their key, with a moment of that day: a change of day, and the first day read where it
 * is not today. What the log noted no time for belongs to the day before it. */
export function dayStarts(
  items: readonly Item[],
  entries: readonly HistoryEntry[],
  now: Date,
): ReadonlyMap<string, string> {
  const times = new Map(entries.map(({ entryId, at }) => [entryId, at]))
  const starts = new Map<string, string>()
  let day = now.toDateString()
  for (const { key } of items) {
    const at = times.get(key)
    const next = at === undefined ? day : new Date(at).toDateString()
    if (at !== undefined && next !== day) starts.set(key, at)
    day = next
  }
  return starts
}
