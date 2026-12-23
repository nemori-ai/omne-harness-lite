import type {
  AcceptRefusal,
  MessageRefusal,
  Outcome as DomainOutcome,
  ParseRefusal,
  ReportRefusal,
  ShowRefusal,
  WithdrawRefusal,
} from '@omne-harness/dispatch-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolPrimitiveFailure } from '@omne-harness/tool-contract/provider'
import type { BoundAgents, Reached } from './port.ts'
import type { AgentsCommandName } from './protocol.ts'

/** The text of a completed call, or why it failed. */
export type Answer = Outcome<string, ToolPrimitiveFailure>
export type Failed = Outcome<never, ToolPrimitiveFailure>

export type Refusal =
  | 'not-a-workflow'
  | ParseRefusal
  | AcceptRefusal
  | MessageRefusal
  | WithdrawRefusal
  | ReportRefusal
  | ShowRefusal
type Kind = 'invalid' | 'unsupported' | 'capacity' | 'conflict'

/** Every refusal of the domain is a failed result that names the reason and what to do; the third text is a default detail. */
const REFUSALS: Readonly<Record<Refusal, readonly [Kind, string, string?]>> = {
  'invalid-request': ['invalid', 'the dispatch services refuse a value of this command'],
  'not-permitted': ['unsupported', 'this call may not do that'],
  'dispatcher-archived': ['unsupported', 'this session is archived; it cannot dispatch'],
  'unknown-agent': ['invalid', 'no such agent definition for this tenant; see targets'],
  'agent-not-master': ['unsupported', 'a handoff goes to a master definition only; see targets'],
  'too-deep': [
    'unsupported',
    'there is no room below this session for this work: a session at the deepest layer dispatches nothing, and a workflow with an agent node or a workflow node needs two layers below; do the work here, or use handoff',
  ],
  'no-such-workflow': [
    'invalid',
    'no workflow definition of that name is one this session can use now; publish it first, or hand in a graph',
  ],
  'input-unfit': [
    'invalid',
    'the input does not fit the shape the workflow definition declares: {detail}; give an input that does',
  ],
  'graph-refused': [
    'invalid',
    'the graph does not check, or names what this session cannot use now; fix every place and run it again:\n{detail}',
  ],
  'shape-outside-subset': ['invalid', 'the shape is not one the report can be held to: {detail}'],
  unfit: [
    'invalid',
    'the report does not fit the shape the dispatcher declared: {detail}; hand back a report that does',
  ],
  'loop-unfit': [
    'invalid',
    'the loop does not fit that agent definition: {detail}; name another loop, or leave loop out',
  ],
  'model-unfit': [
    'invalid',
    'the new session cannot start on that model: {detail}; name another model or effort, or leave them out',
  ],
  'place-unusable': [
    'invalid',
    'the place this session works in cannot be used now, and new sessions work in the same one: {detail}; select a workspace or a DRB that can be used, then dispatch again',
  ],
  'media-unreadable': [
    'invalid',
    'a medium the message names cannot go with it: {detail}; name media of this tenant that are stored and ready',
  ],
  'too-many-open': [
    'capacity',
    'this session has as many open dispatches as it may; wait for a report or withdraw one',
  ],
  'context-unavailable': [
    'unsupported',
    '{detail}; use delegate and write the context into the instruction',
    'this conversation has no moment to fork at now',
  ],
  conflict: ['conflict', 'this call already asked for another dispatch'],
  'to-self': ['invalid', 'a message goes to another session, not to your own'],
  'no-such-session': ['invalid', 'no such session for this tenant; see list'],
  archived: ['unsupported', 'that session is archived and takes no message'],
  'no-such-dispatch': ['invalid', 'no such dispatch for this tenant; see list'],
  'not-started': ['conflict', 'the session of the dispatch does not exist yet; try again shortly'],
  'already-reported': ['conflict', 'the dispatch already has its one report'],
  failed: ['conflict', 'the dispatch has failed; see show'],
  withdrawn: ['conflict', 'the dispatch was withdrawn; a report is no longer taken'],
  'no-report-in-this-mode': ['unsupported', 'work that was handed over has no report'],
  'cannot-withdraw-a-handoff': ['unsupported', 'work that was handed over cannot be taken back'],
  unreachable: ['conflict', 'the dispatch is in a state this command does not apply to; see show'],
  'not-dispatched': ['unsupported', 'no work was dispatched to this session, so it has no report'],
  'not-a-workflow': [
    'invalid',
    'that dispatch is not a workflow: stop takes a workflow this session ran; withdraw other work with Agents',
  ],
}

export type CommandRef = AgentsCommandName | `DynamicWorkflow.${string}`
const operationOf = (command: CommandRef) => (command.includes('.') ? command : `Agents.${command}`)

export const completed = (command: CommandRef, value: unknown): Answer =>
  succeed(`done ${operationOf(command).replace('.', ' ')}\n${JSON.stringify(value)}`)

export function refused(reason: Refusal, detail?: string): Failed {
  const [kind, hint, unnamed = 'it does not say what is missing'] = REFUSALS[reason]
  return fail({ kind, reason: `${reason}: ${hint.replace('{detail}', detail ?? unnamed)}` })
}

export const unavailable = (command: CommandRef, why: string): Failed =>
  fail({ kind: 'unavailable', operation: operationOf(command), reason: why })

const NOT_KNOWN =
  'it is not known whether this took effect; send the same command again: what took effect is recalled, not done twice'

export const unknown = (command: CommandRef): Failed =>
  fail({ kind: 'unknown', operation: operationOf(command), reason: NOT_KNOWN })

export const NOW_UNAVAILABLE = 'the dispatch services cannot answer now; nothing was changed'

/** What the domain answered, as the result of the call. */
export function answered<T, R extends Refusal>(
  command: CommandRef,
  outcome: DomainOutcome<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(command, done(outcome.value, outcome.recalled))
    case 'refused':
      return refused(outcome.reason, outcome.detail)
    case 'basis-unavailable':
      return unavailable(command, NOW_UNAVAILABLE)
    case 'unknown':
      return unknown(command)
  }
}

type Call<T, R> = () => Promise<DomainOutcome<T, R>>

/** A read that throws has no basis. */
export async function reading<T, R extends Refusal>(
  command: CommandRef,
  call: Call<T, R>,
  done: (value: T) => unknown,
): Promise<Answer> {
  const outcome = await call().catch(() => ({ kind: 'basis-unavailable' }) as const)
  return answered(command, outcome, done)
}

/** A write that throws has an unknown result. */
export async function writing<T, R extends Refusal>(
  command: CommandRef,
  call: Call<T, R>,
  done: (value: T, recalled: boolean) => unknown,
): Promise<Answer> {
  const outcome = await call().catch(() => ({ kind: 'unknown' }) as const)
  return answered(command, outcome, done)
}

const UNREACHABLE = {
  unattached: 'the dispatch services are not attached to this call',
  unavailable: 'the dispatch services are not available now',
  forbidden: 'this call does not act as a session of the tenant',
} as const

/** The services of a call, or the failed result that says why they cannot be reached from it. */
export async function reachFrom(
  command: CommandRef,
  bound: BoundAgents | undefined,
): Promise<Readonly<{ reached: Reached; bound: BoundAgents }> | Failed> {
  if (bound === undefined) return unavailable(command, UNREACHABLE.unattached)
  const reached = await bound.reach()
  if ('unreachable' in reached) return unavailable(command, UNREACHABLE[reached.unreachable])
  return { reached, bound }
}
