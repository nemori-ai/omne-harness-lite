import type { EventTypeFacts } from './declarations.ts'
import { filterKey } from './filter.ts'
import {
  filterMatches,
  isLive,
  moreSpecific,
  scopeMatches,
  type Selected,
  type Subscription,
} from './model.ts'
import {
  sameRecipient,
  type Cause,
  type EventFacts,
  type Instant,
  type RecipientRef,
} from './values.ts'

/** The objects an event is about: its subject and the others it names, without repeats. */
export function objectsOf(event: Pick<EventFacts, 'subject' | 'alsoAbout'>): readonly string[] {
  const all = [event.subject, ...(event.alsoAbout ?? [])]
  return [...new Set(all.filter(each => each !== null))]
}

/** A subscription hits when it is live, its scope matches any object and its filter holds. */
export function subscriptionHits(
  subscription: Subscription,
  event: Addressing,
  now: Instant,
): boolean {
  if (!isLive(subscription, now) || !filterMatches(subscription.filter, event.attributes))
    return false
  const objects = objectsOf(event)
  if (objects.length === 0) return scopeMatches(subscription.scope, null)
  return objects.some(object => scopeMatches(subscription.scope, object))
}

function mostSpecific(
  recipient: RecipientRef,
  event: Addressing,
  subscriptions: readonly Subscription[],
  now: Instant,
): Subscription | null {
  let best: Subscription | null = null
  for (const candidate of subscriptions) {
    if (!sameRecipient(candidate.recipient, recipient)) continue
    if (!subscriptionHits(candidate, event, now)) continue
    if (best === null || moreSpecific(candidate, best)) best = candidate
  }
  return best
}

/** The parts of an event, or of a standing item, that decide who it is for. */
export type Addressing = Pick<
  EventFacts,
  'subject' | 'alsoAbout' | 'attributes' | 'named' | 'origin'
>

function causeOf(named: boolean, subscription: Subscription | null): Cause {
  if (named) return { kind: 'named' }
  if (subscription === null) return { kind: 'type-default' }
  const { scope, filter, note } = subscription
  return filter === undefined || filterKey(filter) === ''
    ? { kind: 'subscription', scope, note }
    : { kind: 'subscription', scope, filter, note }
}

/** One recipient's answer: selected with a level and a cause, or not selected. */
function selectOne(
  recipient: RecipientRef,
  event: Addressing,
  declared: Pick<EventTypeFacts, 'defaults'>,
  subscriptions: readonly Subscription[],
  now: Instant,
): Selected | null {
  const subscription = mostSpecific(recipient, event, subscriptions, now)
  const value = subscription === null ? declared.defaults[recipient.kind] : subscription.level
  const named = event.named.some(entry => sameRecipient(entry, recipient))
  if (value === 'off')
    return named ? { recipient, level: 'weak', cause: { kind: 'named' }, hit: null } : null
  return {
    recipient,
    level: value,
    cause: causeOf(named, subscription),
    hit: subscription,
  }
}

/** Who gets this event, how urgent, and why. The recipient that emitted it is never selected. */
export function selectRecipients(
  event: Addressing,
  declared: Pick<EventTypeFacts, 'defaults'>,
  recipients: readonly RecipientRef[],
  subscriptions: readonly Subscription[],
  now: Instant,
): readonly Selected[] {
  const emitter = event.origin?.emitter ?? null
  return recipients
    .filter(recipient => emitter === null || !sameRecipient(emitter, recipient))
    .map(recipient => selectOne(recipient, event, declared, subscriptions, now))
    .filter(entry => entry !== null)
}
