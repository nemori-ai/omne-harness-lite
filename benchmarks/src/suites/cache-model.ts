/**
 * A request on the wire, in tokens: all of it, its tools, its tools and system, what its last mark leaves
 * upstream, and the longest live entry it began with before it wrote any.
 */
export type Sent = Readonly<{
  tokens: number
  tools: number
  fixed: number
  marked: number
  best: number
}>

type Changed = 'rewritten' | 'tools-changed' | 'system-changed' | 'effort-changed' | 'spliced'

/** How a request stands to the one it continues, as the scenario makes it happen. */
export type Event =
  | 'first'
  | 'warm'
  | 'extends'
  | 'expired'
  | Changed
  | `expired+${Exclude<Changed, 'spliced' | 'effort-changed'>}`

/**
 * The two things an event is made of, which vary apart: where the request first differs from the one it continues,
 * and whether the entry that one left ran out. Midway past the lifetime is no cell: no live entry tells where.
 * Another effort past it is none either: the content is the same, so all of it is lost as expired.
 */
export type Standing = Readonly<{
  differs: 'nowhere' | 'tools' | 'system' | 'effort' | 'history' | 'midway'
  expired: boolean
}>

export const STANDINGS: Readonly<Record<Exclude<Event, 'first' | 'warm'>, Standing>> = {
  extends: { differs: 'nowhere', expired: false },
  expired: { differs: 'nowhere', expired: true },
  'tools-changed': { differs: 'tools', expired: false },
  'expired+tools-changed': { differs: 'tools', expired: true },
  'system-changed': { differs: 'system', expired: false },
  'expired+system-changed': { differs: 'system', expired: true },
  'effort-changed': { differs: 'effort', expired: false },
  rewritten: { differs: 'history', expired: false },
  'expired+rewritten': { differs: 'history', expired: true },
  spliced: { differs: 'midway', expired: false },
}

export type Expected = Readonly<{
  read: number
  declared: number
  expired: number
  unexplained: 0
  from: string
}>

const FROM = 'the cost model of the cache: '
const NOTHING = { read: 0, declared: 0, expired: 0, unexplained: 0 } as const
const REST = ', and the rest of min(P, T) is lost for the reason given'
const WHY: Readonly<Record<Standing['differs'], string>> = {
  nowhere: 'a request that begins with the one it continues reads all that one left, P',
  tools: `the tools come first, so once they change nothing is read${REST}`,
  system: `once the system prompt changes only the tools are read${REST}`,
  effort: `under another reasoning effort the tools and the system are read, S${REST}`,
  history: `after a rewrite of the history the tools and the system are read, S${REST}`,
  midway: `once the history is rewritten midway the longest live entry the request still begins with is read${REST}`,
}
const RAN_OUT =
  'past the lifetime nothing is read: what the request still begins with, up to min(P, T), is lost as expired'

/**
 * What the cache account of one request holds when the product keeps the beginning of its requests:
 * P is what the continued request left upstream, T all of this one, S its tools and system.
 */
export function expectedOf(
  request: Readonly<{ event: Event; sent: Sent; continued: Sent | null }>,
): Expected {
  const { event, sent, continued } = request
  if (event === 'first' || event === 'warm') {
    if (continued !== null) throw new Error('a first request continues none')
    return event === 'first'
      ? { ...NOTHING, from: `${FROM}the first request of a chain reads a cold upstream` }
      : {
          ...NOTHING,
          read: sent.fixed,
          from: `${FROM}a first request whose tools and system another chain wrote reads them, S`,
        }
  }
  if (continued === null) throw new Error(`a request that ${event} continues one`)
  const { differs, expired } = STANDINGS[event]
  const readable = Math.min(continued.marked, sent.tokens)
  // What the request still begins with: all the continued one left, or what comes before the place it differs.
  const begins = {
    nowhere: continued.marked,
    tools: 0,
    system: sent.tools,
    effort: sent.fixed,
    history: sent.fixed,
    midway: sent.best,
  }[differs]
  // No account holds more than could have been read: a request that differs somewhere keeps at most min(P, T).
  const kept = differs === 'nowhere' ? begins : Math.min(begins, readable)
  if (!expired) {
    const declared = differs === 'nowhere' ? 0 : readable - kept
    return { ...NOTHING, read: kept, declared, from: `${FROM}${WHY[differs]}` }
  }
  const ranOut = Math.min(begins, readable)
  const rest = differs === 'nowhere' ? '' : ', and what differs after it for the reason given'
  return {
    ...NOTHING,
    expired: ranOut,
    declared: readable - ranOut,
    from: `${FROM}${RAN_OUT}${rest}`,
  }
}

/** What a token costs over an input token that is not cached, for the model the suite names. */
export const PRICES = {
  read: 0.1,
  written: 2,
  uncached: 1,
  from: 'the price list of Anthropic for prompt caching, read on 2026-12-09: a cache read is 0.1 of the base input price, a write kept an hour 2',
} as const

export function relativeCost(
  usage: Readonly<{ input: number; read: number; written: number }>,
): number {
  return usage.input * PRICES.uncached + usage.read * PRICES.read + usage.written * PRICES.written
}
