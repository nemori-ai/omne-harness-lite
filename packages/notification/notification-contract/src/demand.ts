import { filterKey, type Filter } from './filter.ts'
import { isLive, type Subscription } from './model.ts'
import type { EventTypeName, Instant, SourceName, TenantId } from './values.ts'

/** Which event types of one source some recipient asks for now, and when that may change with no write. */
export type Demand = Readonly<{
  wanted: readonly EventTypeName[]
  sourceSide?: readonly SourceSide[]
  /** The earliest end of a term among the subscriptions counted; null when none of them ends by its term. */
  changesAt: Instant | null
}>

/** Which attributes of a type the source can filter on before it sends. */
export type AtSource = (type: EventTypeName) => readonly string[]

function sideOf(type: EventTypeName, asking: readonly Subscription[], names: readonly string[]) {
  const filters = new Map<string, Filter>()
  let unfiltered = false
  for (const each of asking) {
    if (each.type !== type) continue
    const kept = Object.entries(each.filter ?? {}).filter(([name]) => names.includes(name))
    if (kept.length === 0) unfiltered = true
    else filters.set(filterKey(Object.fromEntries(kept)), Object.fromEntries(kept))
  }
  const sorted = [...filters.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
  return { type, unfiltered, filters: sorted.map(([, filter]) => filter) }
}

/** A type is wanted while one live subscription to it is not `off`. The default of a type asks for nothing. */
export function demandOf(
  subscriptions: readonly Subscription[],
  now: Instant,
  atSource?: AtSource,
): Demand {
  const asking = subscriptions.filter(each => each.level !== 'off' && isLive(each, now))
  const ends = asking.flatMap(each => (each.term.kind === 'until' ? [each.term.at] : []))
  const wanted = [...new Set(asking.map(each => each.type))].sort()
  const changesAt = ends.reduce<Instant | null>(
    (first, at) => (first === null || at < first ? at : first),
    null,
  )
  if (atSource === undefined) return { wanted, changesAt }
  const sourceSide = wanted.map(type => sideOf(type, asking, atSource(type)))
  return { wanted, sourceSide, changesAt }
}

/** What a source that asks its peer only while somebody listens reads: an adapter, or the host of a source that pulls. */
export interface NotificationDemand {
  /** Of these types of the source, the ones wanted now. Unavailable when the subscriptions cannot be read: never none. */
  wanted(
    tenant: TenantId,
    source: SourceName,
    types: readonly EventTypeName[],
  ): Promise<Demand | 'unavailable'>
}

export type SourceSide = Readonly<{
  type: EventTypeName
  unfiltered: boolean
  filters: readonly Filter[]
}>
