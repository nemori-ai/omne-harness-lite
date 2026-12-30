import type { GoalRefusal, Outcome as DomainOutcome } from '@omne-harness/goal-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { BoundGoal, Reached } from './port.ts'
import type { GoalCommandName } from './protocol.ts'
import { refusalOf } from './refusals.ts'

/** The text of a completed call, or why it failed. */
export type Answer = Outcome<string, CallFailure>
export type Failed = Outcome<never, CallFailure>

export const completedText = (command: GoalCommandName, text: string): string =>
  `done Goal ${command}\n${text}`
export const completed = (command: GoalCommandName, text: string): Answer =>
  succeed(completedText(command, text))

export const SILENT: CallFailure = {
  kind: 'fault',
  what: 'the goal services do not answer now',
  effect: 'none',
}

const unwritten = ({
  said,
  lasting,
}: Readonly<{ said?: string; lasting?: boolean }>): CallFailure => ({
  kind: 'fault',
  what: `the goal was not written: ${said}${lasting === true ? '; asking again does not help' : ''}`,
  effect: 'none',
})

const UNSETTLED: Readonly<Record<GoalCommandName, CallFailure>> = {
  help: SILENT,
  show: SILENT,
  brief: SILENT,
  propose: { kind: 'unknown', what: 'the goal was set', look: 'Goal show' },
  track: { kind: 'unknown', what: 'the progress list was written', look: 'Goal show' },
  submit: { kind: 'resend', what: 'the readings were handed in' },
}

/** What the domain answered, as the result of the call. */
export function answered<T>(
  command: GoalCommandName,
  outcome: DomainOutcome<T, GoalRefusal>,
  done: (value: T) => string,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(command, done(outcome.value))
    case 'refused':
      return fail(refusalOf(command, outcome.reason))
    case 'basis-unavailable':
      return fail(outcome.said === undefined ? SILENT : unwritten(outcome))
    case 'unknown':
      return fail(UNSETTLED[command])
  }
}

const NOT_SET_UP: CallFailure = {
  kind: 'closed',
  why: 'goals are not set up for this session',
  instead: 'go on without one, and tell the person',
}
const NO_SESSION: CallFailure = {
  kind: 'denied',
  why: 'this call does not act for a session of this tenant',
  change: null,
}

/** The services of a call, or why they cannot be reached from it. */
export async function reachFrom(
  bound: BoundGoal | undefined,
): Promise<Readonly<{ reached: Reached; bound: BoundGoal }> | Failed> {
  if (bound === undefined) return fail(NOT_SET_UP)
  const reached = await bound.reach()
  if ('unreachable' in reached)
    return fail(reached.unreachable === 'forbidden' ? NO_SESSION : SILENT)
  return { reached, bound }
}
