import type {
  AcceptRefusal,
  MessageRefusal,
  ParseRefusal,
  ReportRefusal,
  ShowRefusal,
  WithdrawRefusal,
} from '@omne-harness/dispatch-contract'
import { given, type CallFailure, type CallProblem } from '@omne-harness/tool-contract/provider'
import type { AgentsCommandName } from './protocol.ts'

export type CommandRef = AgentsCommandName | 'DynamicWorkflow.run' | 'DynamicWorkflow.stop'
/** The command that was called and what it was given: a refusal says which value it is about. */
export type Called = Readonly<{ command: CommandRef; params: object }>

export type Refusal =
  | 'not-a-workflow'
  | ParseRefusal
  | AcceptRefusal
  | MessageRefusal
  | WithdrawRefusal
  | ReportRefusal
  | ShowRefusal

export const subjectOf = (command: CommandRef): string =>
  command.includes('.') ? command.replace('.', ' ') : `Agents ${command}`

type Told = (called: Called, detail: string) => CallFailure

const valueOf = ({ params }: Called, at: string): string | null => {
  const value: unknown = Reflect.get(params, at)
  return value === undefined ? null : given(value)
}
const wrong =
  (at: string, takes: (detail: string) => string): Told =>
  (called, detail) => ({
    kind: 'invalid',
    problems: [{ at, got: valueOf(called, at), takes: takes(detail) }],
  })
const closed =
  (why: string, instead: string | null): Told =>
  () => ({ kind: 'closed', why, instead })

const PLACES_TOLD = 8
function graphFailure(detail: string): CallFailure {
  const places = detail.split('\n').map(takes => ({ at: 'graph', got: null, takes }))
  const [first = { at: 'graph', got: null, takes: 'it does not check' }, ...rest] = places
  const more = places.length - PLACES_TOLD
  const problems: [CallProblem, ...CallProblem[]] = [first, ...rest.slice(0, PLACES_TOLD - 1)]
  if (more > 0)
    problems.push({ at: 'and more', got: null, takes: `${String(more)} other places of the graph` })
  return { kind: 'invalid', problems }
}

const ONE_BY_ONE = 'dispatch the works one at a time, without isolated'
const NO_MOMENT = 'this conversation has no moment to fork at now'

/** Every refusal of the domain, as what the caller can do about it. */
const REFUSALS: Readonly<Record<Refusal, Told>> = {
  'invalid-request': () => ({
    kind: 'fault',
    what: 'the dispatch services do not take a value this command let through',
    effect: 'none',
  }),
  'not-permitted': () => ({
    kind: 'denied',
    why: 'this session may not do that with dispatches',
    change: null,
  }),
  'dispatcher-archived': closed('this session is archived, so it dispatches nothing', null),
  'unknown-agent': wrong(
    'agent',
    () => 'no agent definition of that name is open to you; Agents targets lists them',
  ),
  'agent-not-master': wrong(
    'mode',
    () =>
      'a handoff goes to a master definition only; take delegate, or an agent Agents targets lists as master',
  ),
  'too-deep': closed(
    'there is no room below this session for this work: a session at the deepest layer dispatches nothing, and a workflow with an agent node or a workflow node needs two layers below',
    'do the work here, or hand it over with Agents dispatch in mode handoff',
  ),
  'no-such-workflow': wrong(
    'name',
    () =>
      'no published workflow definition of that name is open to this session; publish it first, or give a graph in place of the name',
  ),
  'input-unfit': wrong(
    'input',
    detail => `it does not fit the shape the workflow declares: ${detail}`,
  ),
  'graph-refused': (_called, detail) => graphFailure(detail),
  'shape-outside-subset': wrong('shape', detail => `a report cannot be held to it: ${detail}`),
  unfit: wrong('text', detail => `it does not fit the shape the dispatcher declared: ${detail}`),
  'loop-unfit': wrong(
    'loop',
    detail => `it does not fit that agent definition: ${detail}; name another, or leave it out`,
  ),
  'model-unfit': (called, detail) => {
    const at = Reflect.get(called.params, 'model') === undefined ? 'effort' : 'model'
    const takes = `the new session cannot start on it: ${detail}; name another model or effort, or leave them out`
    return { kind: 'invalid', problems: [{ at, got: valueOf(called, at), takes }] }
  },
  'allow-unfit': wrong(
    'allow',
    detail =>
      `only what you may do unasked yourself: ${detail}. Get it approved here first, by doing it once and having it approved for this session, or leave it out`,
  ),
  'place-unusable': (_called, detail) => ({
    kind: 'needs',
    why: `new sessions work where this one does, and that place cannot be used now: ${detail}`,
    first: 'switch to a workspace or a DRB that can be used, or ask the person to',
  }),
  'name-taken': wrong(
    'name',
    () => 'another of your works in a copy has it and is still open; name what this one does',
  ),
  'isolation-unsaid': wrong(
    'isolated',
    () =>
      'you have other work open in this place, so say which is meant: true, when it changes any file, also one that no other work touches: it does so in a copy of its own, and the system takes that into yours; false, when it changes no file, or must work on what the others have not finished',
  ),
  'isolation-not-here': closed('no copies can be laid here', ONE_BY_ONE),
  'main-place-unusable': (_called, detail) => ({
    kind: 'needs',
    why: `a relative path of the work would lead nowhere, because ${detail}`,
    first: 'attach a main workspace that can be used, or ask the person to',
  }),
  'nothing-to-copy': (_called, detail) => ({
    kind: 'closed',
    why: detail,
    instead: 'leave isolated out',
  }),
  'source-not-writable': (_called, detail) => ({
    kind: 'closed',
    why: `what it changes could not be taken into the source: ${detail}`,
    instead: null,
  }),
  'asks-a-person': (_called, detail) => ({
    kind: 'needs',
    why: `nobody attends that session, so nobody could be asked there, and this needs a person to allow it: ${detail}`,
    first:
      'do that once here yourself, so that the person is asked and can allow it for this session, which then holds for the work as well; once only does not. Where they do not allow it, dispatch the works one at a time without isolated instead',
  }),
  'copies-not-laid': (_called, detail) => ({
    kind: 'closed',
    why: `its copy could not be laid, and nothing was started: ${detail}`,
    instead: ONE_BY_ONE,
  }),
  'media-unreadable': wrong(
    'media',
    detail =>
      `one of them cannot go with the message: ${detail}; copy every field of the reference as the receipt has it`,
  ),
  'too-many-open': () => ({
    kind: 'needs',
    why: 'this session has as many open dispatches as it may',
    first: 'wait until one of them reports, or take one back with Agents withdraw',
  }),
  'context-unavailable': (_called, detail) => ({
    kind: 'closed',
    why: detail === '' ? NO_MOMENT : detail,
    instead: 'use mode delegate and write what the agent must know into instruction',
  }),
  conflict: closed('this call already asked for another dispatch', 'make a new call'),
  'to-self': wrong('to', () => 'a message goes to another session, and this is your own'),
  'no-such-session': wrong('to', () => 'you have no such session; Agents list gives them'),
  archived: closed('that session is archived and takes no message', null),
  'no-such-dispatch': wrong(
    'dispatch',
    () => 'no dispatch of that id is known here; Agents list shows yours',
  ),
  'not-started': () => ({
    kind: 'busy',
    why: 'the session of this dispatch is not made yet',
    again: 'later',
  }),
  'already-reported': called =>
    called.command === 'report'
      ? {
          kind: 'closed',
          why: 'this work has handed back its one report',
          instead: 'end your turn; what is still to say goes with Agents message',
        }
      : {
          kind: 'closed',
          why: 'the dispatch has already reported',
          instead: 'read the report with Agents show',
        },
  failed: closed('the dispatch has already ended as failed', 'read why with Agents show'),
  withdrawn: closed(
    'the dispatch was withdrawn, so no report of it is taken any more',
    'end your turn',
  ),
  'no-report-in-this-mode': closed(
    'this work was handed over to this session, so nobody waits for a report of it',
    'say it to the person here, in your reply',
  ),
  'cannot-withdraw-a-handoff': closed(
    'work that was handed over cannot be taken back',
    'ask that session to stop, with Agents message',
  ),
  unreachable: () => ({
    kind: 'stale',
    why: 'the dispatch is in a state this command does not apply to',
    now: null,
    read: 'Agents show',
  }),
  'not-dispatched': closed(
    'no work was dispatched to this session, so it has no report to hand back',
    'say it in your reply',
  ),
  'not-a-workflow': wrong(
    'dispatch',
    () => 'this dispatch is no workflow; Agents withdraw takes back other work',
  ),
}

export const refusalOf = (called: Called, reason: Refusal, detail = ''): CallFailure =>
  REFUSALS[reason](called, detail)
