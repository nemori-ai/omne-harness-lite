import type {
  InboxRefusal,
  ParseRefusal,
  SendRefusal,
  StrategyRefusal,
  SubscriptionRefusal,
} from '@omne-harness/notification-contract'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type { NotificationsCommandName } from './protocol.ts'

/** The command that was called and what it was given: a refusal says which value it is about. */
export type Called = Readonly<{ command: NotificationsCommandName; params: object }>
export type Refusal = ParseRefusal | SendRefusal | InboxRefusal | SubscriptionRefusal
type Told = (called: Called, limit: number | undefined) => CallFailure

export const wrong = ({ params }: Called, at: string, takes: string): CallFailure => {
  const value: unknown = Reflect.get(params, at)
  const got = value === undefined ? null : given(value)
  return { kind: 'invalid', problems: [{ at, got, takes }] }
}
const wrongAt =
  (at: string, takes: string): Told =>
  called =>
    wrong(called, at, takes)
const says =
  (failure: CallFailure): Told =>
  () =>
    failure
const closed = (why: string, instead: string | null) => says({ kind: 'closed', why, instead })

const lengthOf = (value: unknown) => (typeof value === 'string' ? value.length : 0)
function tooLong({ params }: Called, limit: number | undefined): CallFailure {
  const got = `${String(lengthOf(Reflect.get(params, 'body')))} characters`
  const most = limit === undefined ? 'fewer characters' : `at most ${String(limit)} characters`
  const takes = `it takes ${most}; put the rest where locator can point to`
  return { kind: 'invalid', problems: [{ at: 'body', got, takes }] }
}

const POSTS_AWAY: CallFailure = {
  kind: 'fault',
  what: 'the notification services do not take the source or the type posts of agents go under',
  effect: 'none',
}
const NO_SOURCE = 'there is no such source; Notifications sources lists them'

/** Every refusal of the domain, as what the caller can do about it. */
const REFUSALS: Readonly<Record<Refusal, Told>> = {
  'invalid-request': called =>
    'source' in called.params
      ? wrong(called, 'source', NO_SOURCE)
      : {
          kind: 'fault',
          what: 'the notification services do not take a value this command let through',
          effect: 'none',
        },
  'invalid-source-name': called =>
    'source' in called.params ? wrong(called, 'source', NO_SOURCE) : POSTS_AWAY,
  'incomplete-identity': wrongAt(
    'event',
    'a notification is named by its source and event, as Notifications inbox lists them',
  ),
  'invalid-scope': wrongAt('scope', 'it is all, one subject, or a subject-prefix'),
  'invalid-term': wrongAt(
    'term',
    'it is standing, once, or until an instant in UTC with milliseconds',
  ),
  'content-too-large': tooLong,
  'too-large': tooLong,
  'not-permitted': says({
    kind: 'denied',
    why: 'this session may not do that with notifications',
    change: null,
  }),
  conflict: wrongAt(
    'id',
    'a post with other content has it already; give this one an id of its own',
  ),
  'unknown-event-type': says(POSTS_AWAY),
  'standing-type': says(POSTS_AWAY),
  'invalid-subject': says(POSTS_AWAY),
  'undeclared-attribute': says(POSTS_AWAY),
  'naming-not-allowed': says(POSTS_AWAY),
  'recipient-not-admissible': closed('the owner cannot be named for this post', null),
  'causal-depth-exceeded': closed(
    'this turn was woken by a chain of notifications that is at its limit, so nothing is posted from it',
    'say it in your reply',
  ),
  'not-found': wrongAt(
    'event',
    'your inbox has no such notification; Notifications inbox lists them',
  ),
  'restore-first': says({
    kind: 'needs',
    why: 'the notification is already done or dismissed',
    first: 'take that back with Notifications restore, if it is not settled after all',
  }),
  superseded: closed(
    'a newer notification replaced this one',
    'Notifications read of this one names the newer in supersededBy; act on that',
  ),
  'term-in-past': wrongAt('term', 'its until instant is already past'),
  'not-subscribable': closed(
    'agents cannot subscribe to this event type',
    'Notifications sources says which types agentsMaySubscribe to',
  ),
  'scope-does-not-fit': wrongAt(
    'scope',
    'it does not fit the subject of this event type; Notifications sources says what subject it has',
  ),
  'filter-does-not-fit': wrongAt(
    'filter',
    'it names an attribute this event type does not have; Notifications sources lists its attributes',
  ),
  'not-own-recipient': says({
    kind: 'denied',
    why: 'you can change only your own subscriptions',
    change: null,
  }),
  'scope-closed': closed(
    'what this scope is about has ended, so it takes no subscription',
    'its closing notice is in your inbox if you were subscribed',
  ),
}

export const refusalOf = (called: Called, reason: Refusal, limit?: number): CallFailure =>
  REFUSALS[reason](called, limit)

/** A refusal of a strategy says in the words of its kind what cannot be used, or the ceiling it goes over. */
export function strategyRefusalOf(called: Called, reason: StrategyRefusal): CallFailure {
  if (reason === 'unknown-kind')
    return wrong(called, 'kind', 'there is no such strategy; notification.tiered is one')
  if (typeof reason !== 'object') return refusalOf(called, reason)
  if (reason.kind === 'not-usable')
    return { kind: 'invalid', problems: [{ at: 'params', got: null, takes: reason.why }] }
  const { max, windowMs } = reason.ceiling
  const ceiling = `${String(max)} per ${String(windowMs / 60_000)} minutes`
  return {
    kind: 'denied',
    why: `this can wake you more often than the ${ceiling} the owner allows`,
    change: 'Put strong ones into a batch, or give a rate within that; only the owner can raise it',
  }
}
