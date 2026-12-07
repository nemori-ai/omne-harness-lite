import type {
  InboxRefusal,
  Outcome as DomainOutcome,
  ParseRefusal,
  SendRefusal,
  StrategyRefusal,
  SubscriptionRefusal,
} from '@omne-harness/notification-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolPrimitiveFailure } from '@omne-harness/tool-contract/provider'
import type { NotificationsCommandName } from './protocol.ts'

/** The text of a completed call, or why it failed. */
export type Answer = Outcome<string, ToolPrimitiveFailure>

export type Refusal = ParseRefusal | SendRefusal | InboxRefusal | SubscriptionRefusal
type Kind = 'invalid' | 'unsupported' | 'too-large' | 'conflict'

/** Every refusal of the domain is a failed result that names the reason and what to do about it. */
const REFUSALS: Readonly<Record<Refusal, readonly [Kind, string]>> = {
  'invalid-request': ['invalid', 'the notification services refuse a value of this command'],
  'invalid-source-name': ['invalid', 'the source name is not one; see sources'],
  'incomplete-identity': ['invalid', 'the source or the event is missing'],
  'invalid-scope': ['invalid', 'the scope is not one'],
  'invalid-term': ['invalid', 'the term is not one; an until instant is UTC with milliseconds'],
  'content-too-large': ['too-large', 'the title or the body is over the hard limit'],
  'too-large': ['too-large', 'the body is over the limit; shorten it or give a locator'],
  'not-permitted': ['unsupported', 'this call may not do that'],
  conflict: ['conflict', 'this id was used for a post with other content; use a new id'],
  'unknown-event-type': ['invalid', 'the source is not registered now or has no such event type'],
  'standing-type': ['invalid', 'a standing item is published by its source and cannot be sent'],
  'invalid-subject': ['invalid', 'the subject does not fit this event type'],
  'undeclared-attribute': ['invalid', 'an attribute is not one this event type declares'],
  'naming-not-allowed': ['unsupported', 'this event type does not take named recipients'],
  'recipient-not-admissible': ['invalid', 'a named recipient is not one of this tenant'],
  'causal-depth-exceeded': [
    'unsupported',
    'this turn was woken by a chain of notifications that is at its limit; a post from it is not accepted',
  ],
  'not-found': ['invalid', 'no such notification in your inbox'],
  'restore-first': ['conflict', 'the notification is already done or dismissed; restore it first'],
  superseded: ['conflict', 'a newer notification replaced this one; read the newer one'],
  'term-in-past': ['invalid', 'the until instant is in the past'],
  'not-subscribable': ['unsupported', 'agents cannot subscribe to this event type'],
  'scope-does-not-fit': ['invalid', 'the scope does not fit the subject this event type takes'],
  'filter-does-not-fit': [
    'invalid',
    'the filter names an attribute this event type does not declare; see sources',
  ],
  'not-own-recipient': ['unsupported', 'you can only change your own subscriptions'],
  'scope-closed': [
    'conflict',
    'this scope is closed and takes no subscription; you get its closing notice',
  ],
}

const completed = (command: NotificationsCommandName, value: unknown): Answer =>
  succeed(`done Notifications ${command}\n${JSON.stringify(value)}`)

const OVER =
  'put strong ones into a batch, or give a rate within the ceiling; the owner sets the ceiling'

/** A refusal of a strategy says in the words of its kind what cannot be used, or the ceiling it goes over. */
export function strategyRefused(reason: StrategyRefusal): Answer {
  if (typeof reason !== 'object')
    return reason === 'unknown-kind'
      ? fail({
          kind: 'invalid',
          reason: `${reason}: no such strategy kind; notification.tiered is one`,
        })
      : refused(reason)
  if (reason.kind === 'not-usable')
    return fail({ kind: 'invalid', reason: `not-usable: ${reason.why}` })
  const { max, windowMs } = reason.ceiling
  const ceiling = `${String(max)} per ${String(windowMs / 60_000)} minutes`
  return fail({
    kind: 'unsupported',
    reason: `over-ceiling: this can wake you more often than your wake ceiling of ${ceiling}; ${OVER}`,
  })
}

export function refused(reason: Refusal): Answer {
  const [kind, hint] = REFUSALS[reason]
  return fail({ kind, reason: `${reason}: ${hint}` })
}

const operationOf = (command: NotificationsCommandName) => `Notifications.${command}`

export const unavailable = (command: NotificationsCommandName, why: string): Answer =>
  fail({ kind: 'unavailable', operation: operationOf(command), reason: why })

const NOT_KNOWN =
  'it is not known whether this took effect; send the same command again: what took effect is recalled, not done twice'

export const unknown = (command: NotificationsCommandName): Answer =>
  fail({ kind: 'unknown', operation: operationOf(command), reason: NOT_KNOWN })

const NOW_UNAVAILABLE = 'the notification services cannot answer now; nothing was changed'

/** What the domain answered, as the result of the call. */
export function answered<T, R extends Refusal>(
  command: NotificationsCommandName,
  outcome: DomainOutcome<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(command, done(outcome.value, outcome.recalled))
    case 'refused':
      return refused(outcome.reason)
    case 'basis-unavailable':
      return unavailable(command, NOW_UNAVAILABLE)
    case 'unknown':
      return unknown(command)
  }
}

type Call<T, R> = () => Promise<DomainOutcome<T, R>>

/** A read that throws has no basis. */
export async function reading<T, R extends Refusal>(
  command: NotificationsCommandName,
  call: Call<T, R>,
  done: (value: T) => unknown,
): Promise<Answer> {
  let outcome: DomainOutcome<T, R>
  try {
    outcome = await call()
  } catch {
    return unavailable(command, NOW_UNAVAILABLE)
  }
  return answered(command, outcome, done)
}

/** A write that throws has an unknown result. */
export async function writing<T, R extends Refusal>(
  command: NotificationsCommandName,
  call: Call<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Promise<Answer> {
  let outcome: DomainOutcome<T, R>
  try {
    outcome = await call()
  } catch {
    return unknown(command)
  }
  return answered(command, outcome, done)
}
