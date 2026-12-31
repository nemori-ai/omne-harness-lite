import type { Dispatch, Outcome as DomainOutcome } from '@omne-harness/dispatch-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { BoundAgents, Reached } from './port.ts'
import { refusalOf, subjectOf, type Called, type CommandRef, type Refusal } from './refusals.ts'

export type Answer = Outcome<string, CallFailure>
export type Failed = Outcome<never, CallFailure>

export const completed = (command: CommandRef, value: unknown): Answer =>
  succeed(`done ${subjectOf(command)}\n${JSON.stringify(value)}`)

/** Nothing was read or written, and why is not known here. */
export const silent = (what: string): Failed => fail({ kind: 'fault', what, effect: 'none' })

export const SERVICES_SILENT = 'the dispatch services do not answer now'
export const noBasis = ({ said, lasting }: Readonly<{ said?: string; lasting?: boolean }>) =>
  silent(
    said === undefined
      ? SERVICES_SILENT
      : `the dispatch was not written: ${said}${lasting === true ? '; asking again does not help' : ''}`,
  )

/** The identity of a dispatch comes from its call, so a second call is a second agent; a message without an id is a second message. */
const UNSETTLED: Partial<Record<CommandRef, (params: object) => CallFailure>> = {
  dispatch: () => ({ kind: 'unknown', what: 'the work was dispatched', look: 'Agents list' }),
  'DynamicWorkflow.run': () => ({
    kind: 'unknown',
    what: 'the workflow was started',
    look: 'Agents list',
  }),
  message: params =>
    'id' in params
      ? { kind: 'resend', what: 'the message was sent' }
      : {
          kind: 'unknown',
          what: 'the message was sent',
          look: 'a read of that session, with Sessions among your tools,',
        },
  report: () => ({ kind: 'resend', what: 'the report was handed back' }),
  withdraw: () => ({ kind: 'resend', what: 'the work was taken back' }),
  'DynamicWorkflow.stop': () => ({ kind: 'resend', what: 'the workflow was asked to stop' }),
}

export const unsettled = ({ command, params }: Called): Failed =>
  fail(UNSETTLED[command]?.(params) ?? { kind: 'fault', what: SERVICES_SILENT, effect: 'none' })

export function answered<T, R extends Refusal>(
  called: Called,
  outcome: DomainOutcome<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(called.command, done(outcome.value, outcome.recalled))
    case 'refused':
      return fail(refusalOf(called, outcome.reason, outcome.detail))
    case 'basis-unavailable':
      return noBasis(outcome)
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
  const outcome = await call().catch(() => ({ kind: 'basis-unavailable' }) as const)
  return answered(called, outcome, done)
}

/** A write that throws has an unknown result. */
export async function writing<T, R extends Refusal>(
  called: Called,
  call: Call<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Promise<Answer> {
  const outcome = await call().catch(() => ({ kind: 'unknown' }) as const)
  return answered(called, outcome, done)
}

const NOT_SET_UP: CallFailure = {
  kind: 'closed',
  why: 'dispatching is not set up for this session',
  instead: 'go on without it, and tell the person',
}
const NO_SESSION: CallFailure = {
  kind: 'denied',
  why: 'this call does not act for a session of this tenant',
  change: null,
}

/** The services of a call, or why they cannot be reached from it. */
export async function reachFrom(
  bound: BoundAgents | undefined,
): Promise<Readonly<{ reached: Reached; bound: BoundAgents }> | Failed> {
  if (bound === undefined) return fail(NOT_SET_UP)
  const reached = await bound.reach()
  if ('unreachable' in reached)
    return reached.unreachable === 'forbidden' ? fail(NO_SESSION) : silent(SERVICES_SILENT)
  return { reached, bound }
}

const NOTHING_TO_STOP = 'Its session was not made yet, so nothing of the work was done.'
const START_NOT_KNOWN =
  'Whether its session was made is not known yet: this is being asked, and the session is stopped if it is there. Do not take it that nothing was done. See show for what came of it.'

/** What to say of work that was taken back, by what is known of its session. */
export const takenBackNote = (stop: Dispatch['stop'], going: string): string => {
  if (stop === 'not-needed') return NOTHING_TO_STOP
  return stop === 'start-not-known' ? START_NOT_KNOWN : going
}
