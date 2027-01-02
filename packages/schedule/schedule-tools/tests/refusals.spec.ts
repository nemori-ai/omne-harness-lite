import { describe, expect, it } from 'vitest'
import type { ScheduleDomainError } from '@omne-harness/schedule-contract'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { refusalOf, type Called } from '../src/refusals.ts'

const CREATE: Called = { tool: 'Schedules', command: 'create', params: { definition: { a: 1 } } }
const RESUME: Called = {
  tool: 'Schedules',
  command: 'resume',
  params: { schedule: 's', revision: 5 },
}
const LIST: Called = { tool: 'Schedules', command: 'list', params: { after: 'c' } }
const SHOW: Called = { tool: 'Schedules', command: 'show', params: { schedule: 's' } }
const SUBSCRIBE: Called = {
  tool: 'Schedules',
  command: 'subscribe',
  params: { feature: 'digest', parameters: { hour: 99 } },
}
const CANCEL: Called = { tool: 'Jobs', command: 'cancel', params: { job: 'j' } }

type Code = ScheduleDomainError['code']
const ONE = 'did not run: one thing to correct.'
const NEVER = 'Sending it again will not help.'
const FAULT =
  'broke inside: what this rests on cannot be read now (why). This is a fault of the tool, not of your call. Nothing was done.'
const SETUP = 'Instead: ask the person to set it, or write a rule that needs no calendar.'
const NO_SCHEDULE = `${ONE} schedule: there is no such schedule here; Schedules list gives them; you gave "s".`

const TABLE: readonly (readonly [Code, Called, object, string])[] = [
  ['not_found', RESUME, {}, NO_SCHEDULE],
  ['forbidden', RESUME, {}, NO_SCHEDULE],
  [
    'not_found',
    CANCEL,
    {},
    `${ONE} job: there is no such Job here; Jobs list gives them; you gave "j".`,
  ],
  [
    'forbidden',
    CREATE,
    {},
    'did not run: this session may not do that with Schedules. Nothing in this call changes that: take another way, or tell the person.',
  ],
  ['invalid_input', CREATE, {}, `${ONE} definition: why; you gave an object with a.`],
  ['unsupported_rule', CREATE, {}, `${ONE} definition: why; you gave an object with a.`],
  ['invalid_timezone', CREATE, {}, `${ONE} definition: why; you gave an object with a.`],
  ['no_future_slot', CREATE, {}, `${ONE} definition: why; you gave an object with a.`],
  [
    'no_future_slot',
    RESUME,
    {},
    `did not run: why. ${NEVER} Instead: give it another rule with Schedules replace.`,
  ],
  [
    'search_limit',
    RESUME,
    {},
    `did not run: why. ${NEVER} Instead: write a rule that comes more often.`,
  ],
  [
    'deadline_exceeded',
    CREATE,
    {},
    'did not run: the answer was not worked out in time. Nothing was done; send the same call again.',
  ],
  ['missing_environment', CREATE, {}, `did not run: why. ${NEVER} ${SETUP}`],
  ['environment_incoherent', CREATE, {}, `did not run: why. ${NEVER} ${SETUP}`],
  ['unknown_calendar_version', CREATE, {}, `did not run: why. ${NEVER} ${SETUP}`],
  [
    'coverage_insufficient',
    CREATE,
    {},
    `did not run: why. ${NEVER} Instead: end the rule before that, or write one that needs no calendar.`,
  ],
  [
    'invalid_transition',
    RESUME,
    { control: 'stopped' },
    `did not run: resume does not apply to a schedule that is stopped. ${NEVER} Instead: Schedules show gives its state; promote takes a draft, pause and resume one that is in effect.`,
  ],
  [
    'invalid_transition',
    RESUME,
    { feature: 'digest' },
    `did not run: this schedule is a subscription to the system feature digest, so only its parameters change. ${NEVER} Instead: give Schedules subscribe its schedule, revision and the new parameters.`,
  ],
  [
    'invalid_transition',
    RESUME,
    {},
    `did not run: why. ${NEVER} Instead: Schedules show gives its state; promote takes a draft, pause and resume one that is in effect.`,
  ],
  [
    'revision_conflict',
    RESUME,
    { revision: 7 },
    'changed nothing: the schedule changed since you read it. Now: revision 7, you gave 5. Read it again with Schedules show, then decide.',
  ],
  [
    'revision_conflict',
    CANCEL,
    {},
    'changed nothing: the Job changed meanwhile. Read it again with Jobs show, then decide.',
  ],
  [
    'stale_basis',
    CREATE,
    {},
    'did not run: the calendar or the settings it rests on changed while it was being written. Nothing was done; send the same call again.',
  ],
  [
    'stale_cursor',
    LIST,
    {},
    `${ONE} after: it is of an older list; leave it out to start again; you gave "c".`,
  ],
  [
    'stale_basis',
    SHOW,
    { reason: 'kept_changing' },
    'did not run: what it reads kept changing while it was read. Nothing was done; send the same call again.',
  ],
  [
    'operation_key_conflict',
    CREATE,
    {},
    `did not run: this call already carried another write. ${NEVER} Instead: send it as a call of its own.`,
  ],
  ['preparation_conflict', CREATE, {}, FAULT],
  ['dependency_blocked', CREATE, {}, FAULT],
  ['authority_unavailable', CREATE, {}, FAULT],
  ['provider_failure', CREATE, {}, FAULT],
  ['feature_unavailable', SUBSCRIBE, {}, FAULT],
  [
    'capacity_exceeded',
    CREATE,
    {},
    'did not run: there are as many schedules as there may be. First ask the person which one to stop, and stop it with Schedules stop. Then send the same call again.',
  ],
  [
    'unknown_feature',
    SUBSCRIBE,
    {},
    `${ONE} feature: there is no such system feature; Schedules features lists them; you gave "digest".`,
  ],
  ['invalid_parameters', SUBSCRIBE, {}, `${ONE} parameters: why; you gave an object with hour.`],
  ['not_controllable', SUBSCRIBE, {}, `did not run: why. ${NEVER}`],
  [
    'already_subscribed',
    SUBSCRIBE,
    {},
    `did not run: there is a subscription to this feature already. ${NEVER} Instead: change it: Schedules subscribe with its schedule, revision and parameters; Schedules list shows it.`,
  ],
]

describe('a refusal of the schedule services as the model reads it', () => {
  it.each(TABLE)('%s, of %j with %j', (code, called, details, text) => {
    const error = { code, message: 'why', retryable: false, requestId: 'r', details } as never
    expect(callFailureText(called.command, refusalOf(called, error))).toBe(
      `${called.command} ${text}`,
    )
  })
})
