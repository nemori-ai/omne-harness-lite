import type { SubscriptionState } from '@omne-harness/mcp-contract'

/** Why one kind is looked at now. `quiet`: nothing of its own changed. `elsewhere`: the tenant committed in some process, and it is `endpoint` only if a source came out different. */
export type Cause = 'start' | 'endpoint' | 'demand' | 'elsewhere' | 'quiet'

export type Step = 'subscribe' | 'unsubscribe' | 'resubscribe' | 'keep'

export type Standing = Readonly<{
  wanted: boolean
  /** The adapter knows itself a subscriber: it subscribed since it started and has not left. */
  mine: boolean
  /** The subscription as MCP shows it; null when it shows none. */
  state: SubscriptionState | null
}>

/** What the adapter does about one kind. A subscription the peer ended is asked for again only when the endpoint or the
 * demand changed, or once at the start: a verdict of the peer is not argued with each time an event comes. */
export function stepOf({ wanted, mine, state }: Standing, cause: Cause): Step {
  if (!wanted) return mine || cause === 'start' ? 'unsubscribe' : 'keep'
  if (!mine || state === null) return 'subscribe'
  if (state !== 'terminated') return 'keep'
  return cause === 'quiet' ? 'keep' : 'resubscribe'
}

/** Whether a kind somebody asks for is not coming: the item 「信源断了」 stands while this holds. */
export function down({ wanted, mine, state }: Standing): boolean {
  return wanted && (!mine || state !== 'receiving')
}
