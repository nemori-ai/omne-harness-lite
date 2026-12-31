import type { WireBlocks } from './wire-prefix.ts'

/** A cache mark: the block position it ends at and the seconds its entry is kept. */
export type SimulatedMark = Readonly<{ at: number; lifetime: number }>

export type SimulatedRequest = Readonly<{
  wire: WireBlocks
  now: number
  /** When the request is answered: no request that starts before then reads an entry this one made. Unstated: at once. */
  answeredAt?: number
  marks?: readonly SimulatedMark[]
  effort?: string | null
  automatic?: number
}>

/** Block positions: `written` are the marks past what was read, `best` the longest live prefix whatever a mark reached. */
export type SimulatedReading = Readonly<{
  read: number
  written: readonly SimulatedMark[]
  best: number
}>

export type UpstreamCache = Readonly<{ send(request: SimulatedRequest): SimulatedReading }>

type Entry = { from: number; until: number; lifetime: number }

const REACH = 20
const SECOND = 1000

function marksOf(request: SimulatedRequest): readonly SimulatedMark[] {
  if (request.marks !== undefined) return request.marks
  return request.wire.summary.marks.flatMap(mark =>
    mark.lifetime === null ? [] : [{ at: mark.at, lifetime: Number(mark.lifetime) }],
  )
}

// One upstream key. `now` is the start of the request in milliseconds; `automatic` is the seconds an upstream that
// caches every prefix by itself keeps one. `renewOnRead: false` and `readableAtOnce: true` are the upstreams the measurements ruled out.
export function createUpstreamCache(
  options: Readonly<{
    reach?: number
    minimumBytes?: number
    renewOnRead?: boolean
    readableAtOnce?: boolean
  }> = {},
): UpstreamCache {
  const reach = options.reach ?? REACH
  const minimumBytes = options.minimumBytes ?? 0
  const renewOnRead = options.renewOnRead ?? true
  const entries = new Map<string, Entry>()

  function send(request: SimulatedRequest): SimulatedReading {
    const { wire, now } = request
    const answeredAt = options.readableAtOnce === true ? now : (request.answeredAt ?? now)
    if (answeredAt < now) throw new RangeError('a request is not answered before it starts')
    const digestOf = (at: number): string => {
      const digest = wire.digestAt(at)
      if (digest === null) throw new RangeError(`the request has no block ${String(at)}`)
      const sharedByEfforts = at <= wire.summary.system.blocks
      return sharedByEfforts || !request.effort ? digest : `${request.effort} ${digest}`
    }
    const aliveAt = (at: number): Entry | undefined => {
      const entry = entries.get(digestOf(at))
      return entry !== undefined && entry.until > now ? entry : undefined
    }
    const entryAt = (at: number): Entry | undefined => {
      const entry = aliveAt(at)
      return entry !== undefined && entry.from <= now ? entry : undefined
    }
    const cacheable = (at: number): boolean => Number(wire.bytesAt(at)) >= minimumBytes
    const keep = (at: number, lifetime: number): void => {
      const held = aliveAt(at)
      entries.set(digestOf(at), {
        from: Math.min(held?.from ?? answeredAt, answeredAt),
        until: Math.max(held?.until ?? 0, now + lifetime * SECOND),
        lifetime: Math.max(held?.lifetime ?? 0, lifetime),
      })
    }
    const positions = Array.from({ length: wire.summary.blocks }, (_, index) => index + 1)
    const best = positions.findLast(at => entryAt(at) !== undefined) ?? 0
    const renew = (read: number): void => {
      for (const at of positions.slice(0, read)) {
        const entry = entryAt(at)
        if (entry !== undefined) entry.until = now + entry.lifetime * SECOND
      }
    }
    if (request.automatic !== undefined) {
      for (const at of positions.filter(cacheable)) keep(at, request.automatic)
      return { read: best, written: [], best }
    }
    const marks = marksOf(request).filter(mark => cacheable(mark.at))
    // A mark of a longer lifetime does not read an entry of a shorter one.
    const found = (mark: SimulatedMark): number => {
      for (let at = mark.at; at > Math.max(0, mark.at - reach); at -= 1) {
        const entry = entryAt(at)
        if (entry !== undefined && entry.lifetime >= mark.lifetime) return at
      }
      return 0
    }
    const read = marks.reduce((most, mark) => Math.max(most, found(mark)), 0)
    if (renewOnRead) renew(read)
    for (const mark of marks) keep(mark.at, mark.lifetime)
    const written = marks.filter(mark => mark.at > read).toSorted((one, other) => one.at - other.at)
    return { read, written, best }
  }

  return { send }
}
