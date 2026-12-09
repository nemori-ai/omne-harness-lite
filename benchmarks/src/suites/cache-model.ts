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

/** How a request stands to the one it continues, as the scenario makes it happen. */
export type Event =
  | 'first'
  | 'extends'
  | 'rewritten'
  | 'expired'
  | 'tools-changed'
  | 'system-changed'
  | 'spliced'

export type Expected = Readonly<{
  read: number
  declared: number
  expired: number
  unexplained: 0
  from: string
}>

const FROM = 'the cost model of the cache: '
const NOTHING = { read: 0, declared: 0, expired: 0, unexplained: 0 } as const

/**
 * What the cache account of one request holds when the product keeps the beginning of its requests:
 * P is what the continued request left upstream, T all of this one, S its tools and system.
 */
export function expectedOf(
  request: Readonly<{ event: Event; sent: Sent; continued: Sent | null }>,
): Expected {
  const { event, sent, continued } = request
  if (event === 'first') {
    if (continued !== null) throw new Error('a first request continues none')
    return { ...NOTHING, from: `${FROM}the first request of a chain reads a cold upstream` }
  }
  if (continued === null) throw new Error(`a request that ${event} continues one`)
  const readable = Math.min(continued.marked, sent.tokens)
  const partly = (read: number, why: string): Expected => ({
    ...NOTHING,
    read,
    declared: readable - read,
    from: `${FROM}${why}, and the rest of min(P, T) is lost for the reason given`,
  })
  switch (event) {
    case 'extends':
      return {
        ...NOTHING,
        read: continued.marked,
        from: `${FROM}a request that begins with the one it continues reads all that one left, P`,
      }
    case 'expired':
      return {
        ...NOTHING,
        expired: readable,
        from: `${FROM}past the lifetime nothing is read, and what could have been, min(P, T), is lost as expired`,
      }
    case 'rewritten':
      return partly(
        sent.fixed,
        'after a rewrite of the history the tools and the system are read, S',
      )
    case 'tools-changed':
      return partly(0, 'the tools come first, so once they change nothing is read')
    case 'system-changed':
      return partly(sent.tools, 'once the system prompt changes only the tools are read')
    case 'spliced':
      return partly(
        sent.best,
        'once the history is rewritten midway the longest live entry the request still begins with is read',
      )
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
