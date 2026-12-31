import type { Outcome as DomainOutcome } from '@omne-harness/notification-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { NotificationsCommandName } from './protocol.ts'
import { refusalOf, type Called, type Refusal } from './refusals.ts'

/** The text of a completed call, or why it failed. */
export type Answer = Outcome<string, CallFailure>

const completed = (command: NotificationsCommandName, value: unknown): Answer =>
  succeed(`done Notifications ${command}\n${JSON.stringify(value)}`)

/** Nothing was read or written, and why is not known here. */
export const silent = (what: string): Answer => fail({ kind: 'fault', what, effect: 'none' })

export const SERVICES_SILENT = 'the notification services do not answer now'
const unwritten = ({ said, lasting }: Readonly<{ said?: string; lasting?: boolean }>) =>
  `it was not written: ${said}${lasting === true ? '; asking again does not help' : ''}`
const SOURCE_AWAY =
  'this source and type are not registered now, or the notification services do not answer; Notifications sources lists what is there'

const unanswered = ({ command }: Called): Answer =>
  silent(command === 'subscribe' ? SOURCE_AWAY : SERVICES_SILENT)

const WRITTEN: Partial<Record<NotificationsCommandName, string>> = {
  send: 'the post was accepted',
  done: 'the notification was marked done',
  dismiss: 'the notification was dismissed',
  restore: 'the notification was restored',
  subscribe: 'the subscription was set',
  unsubscribe: 'the subscription was reset',
  strategy: 'the strategy was set',
}
const SNOOZE_UNSETTLED: CallFailure = {
  kind: 'unknown',
  what: 'the notification was snoozed',
  look: 'Notifications read',
}

/** Every write but a snooze is recalled when it is sent again: a snooze counts its minutes from the call. */
export function unsettled(called: Called): Answer {
  const what = WRITTEN[called.command]
  if (what !== undefined) return fail({ kind: 'resend', what })
  return called.command === 'snooze' ? fail(SNOOZE_UNSETTLED) : unanswered(called)
}

/** What the domain answered, as the result of the call. */
export function answered<T, R extends Refusal>(
  called: Called,
  outcome: DomainOutcome<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(called.command, done(outcome.value, outcome.recalled))
    case 'refused':
      return fail(refusalOf(called, outcome.reason, outcome.limit))
    case 'basis-unavailable':
      return outcome.said === undefined ? unanswered(called) : silent(unwritten(outcome))
    case 'unknown':
      return unsettled(called)
  }
}

type Call<T, R> = () => Promise<DomainOutcome<T, R>>

/** A read that throws has no basis. */
export async function reading<T, R extends Refusal>(
  called: Called,
  call: Call<T, R>,
  done: (value: T) => unknown,
): Promise<Answer> {
  let outcome: DomainOutcome<T, R>
  try {
    outcome = await call()
  } catch {
    return unanswered(called)
  }
  return answered(called, outcome, done)
}

/** A write that throws has an unknown result. */
export async function writing<T, R extends Refusal>(
  called: Called,
  call: Call<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Promise<Answer> {
  let outcome: DomainOutcome<T, R>
  try {
    outcome = await call()
  } catch {
    return unsettled(called)
  }
  return answered(called, outcome, done)
}
