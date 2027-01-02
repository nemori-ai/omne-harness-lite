import type { ScheduleDomainError } from '@omne-harness/schedule-contract'
import {
  argumentProblems,
  given,
  type CallFailure,
  type CallProblem,
} from '@omne-harness/tool-contract/provider'

/** The command that was called and what it was given: a refusal says which value it is about. */
export type Called = Readonly<{
  tool: 'Schedules' | 'Jobs'
  command: string
  params: object
}>
type Told = (called: Called, error: ScheduleDomainError) => CallFailure

const wrong = ({ params }: Called, path: readonly string[], message: string): CallFailure => ({
  kind: 'invalid',
  problems: argumentProblems([{ path, message }], params),
})
const said = ({ message }: ScheduleDomainError): string => message.replace(/\.$/u, '')
const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const silent: Told = (_called, error) => ({
  kind: 'fault',
  what: `what this rests on cannot be read now (${said(error)})`,
  effect: 'none',
})

const ruleOf = ({ params }: Called): readonly string[] | undefined =>
  'definition' in params ? ['definition'] : 'work' in params ? ['work'] : undefined

/** What is wrong with a rule, or with a saved schedule whose rule the call does not carry. */
const rule =
  (instead: string): Told =>
  (called, error) => {
    const path = ruleOf(called)
    return path === undefined ? closed(said(error), instead) : wrong(called, path, said(error))
  }

const LISTS = {
  schedule: 'there is no such schedule here; Schedules list gives them',
  job: 'there is no such Job here; Jobs list gives them',
  operation: 'there is no such operation here; a write that is not known names it',
} as const

/** What is not there and what may not be seen are one answer. */
const notThere: Told = called => {
  const at = (['schedule', 'job', 'operation'] as const).find(name => name in called.params)
  return at === undefined
    ? { kind: 'denied', why: `this session may not do that with ${called.tool}`, change: null }
    : wrong(called, [at], LISTS[at])
}

const changedMeanwhile: Told = ({ tool, params }, { details }) => {
  const revision = details['revision']
  const read: unknown = Reflect.get(params, 'revision')
  return {
    kind: 'stale',
    why: tool === 'Jobs' ? 'the Job changed meanwhile' : 'the schedule changed since you read it',
    now:
      revision === undefined
        ? null
        : `revision ${String(revision)}, you gave ${given(read ?? null)}`,
    read: `${tool} show`,
  }
}

const notInThisState: Told = ({ command }, error) => {
  const { control, feature } = error.details
  if (feature !== undefined)
    return closed(
      `this schedule is a subscription to the system feature ${String(feature)}, so only its parameters change`,
      'give Schedules subscribe its schedule, revision and the new parameters',
    )
  return closed(
    control === undefined
      ? said(error)
      : `${command} does not apply to a schedule that is ${String(control)}`,
    'Schedules show gives its state; promote takes a draft, pause and resume one that is in effect',
  )
}

const REPLACE = 'give it another rule with Schedules replace'
const ASK_SETUP = 'ask the person to set it, or write a rule that needs no calendar'

const REFUSALS: Readonly<Record<ScheduleDomainError['code'], Told>> = {
  unauthenticated: notThere,
  forbidden: notThere,
  not_found: notThere,
  invalid_input: (called, error) => wrong(called, ruleOf(called) ?? [], said(error)),
  unsupported_rule: rule(REPLACE),
  invalid_timezone: rule(REPLACE),
  search_limit: rule('write a rule that comes more often'),
  deadline_exceeded: () => ({
    kind: 'busy',
    why: 'the answer was not worked out in time',
    again: 'now',
  }),
  no_future_slot: rule(REPLACE),
  missing_environment: (_called, error) => closed(said(error), ASK_SETUP),
  environment_incoherent: (_called, error) => closed(said(error), ASK_SETUP),
  unknown_calendar_version: (_called, error) => closed(said(error), ASK_SETUP),
  coverage_insufficient: (_called, error) =>
    closed(said(error), 'end the rule before that, or write one that needs no calendar'),
  invalid_transition: notInThisState,
  revision_conflict: changedMeanwhile,
  stale_basis: (_called, { details }) => ({
    kind: 'busy',
    why:
      details['reason'] === 'kept_changing'
        ? 'what it reads kept changing while it was read'
        : 'the calendar or the settings it rests on changed while it was being written',
    again: 'now',
  }),
  stale_cursor: called =>
    wrong(called, ['after'], 'it is of an older list; leave it out to start again'),
  operation_key_conflict: () =>
    closed('this call already carried another write', 'send it as a call of its own'),
  preparation_conflict: silent,
  dependency_blocked: silent,
  authority_unavailable: silent,
  provider_failure: silent,
  feature_unavailable: silent,
  capacity_exceeded: () => ({
    kind: 'needs',
    why: 'there are as many schedules as there may be',
    first: 'ask the person which one to stop, and stop it with Schedules stop',
  }),
  unknown_feature: called =>
    wrong(called, ['feature'], 'there is no such system feature; Schedules features lists them'),
  invalid_parameters: (called, error) => wrong(called, ['parameters'], said(error)),
  not_controllable: (_called, error) => closed(said(error), null),
  already_subscribed: () =>
    closed(
      'there is a subscription to this feature already',
      'change it: Schedules subscribe with its schedule, revision and parameters; Schedules list shows it',
    ),
}

export const refusalOf = (called: Called, error: ScheduleDomainError): CallFailure =>
  REFUSALS[error.code](called, error)

/** What was written as agent work or a definition and does not read, or the session it leaves open that cannot be read. */
export type Unread =
  | Readonly<{ kind: 'refused'; problems: readonly [CallProblem, ...CallProblem[]] }>
  | Readonly<{ kind: 'basis-unavailable' }>

export const unreadFailure = (stop: Unread): CallFailure =>
  stop.kind === 'refused'
    ? { kind: 'invalid', problems: stop.problems }
    : {
        kind: 'fault',
        what: 'this session, or the workspace the work names by its directory, cannot be read now, so the new session cannot be filled in',
        effect: 'none',
      }
