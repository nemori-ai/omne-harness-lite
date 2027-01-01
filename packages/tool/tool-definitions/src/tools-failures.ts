import type { ToolFailure, ToolsExecuteAnswer } from '@omne-harness/tool-contract'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import { oneProblem } from './argument-check.ts'
import type { ParsedToolsCommand } from './tools-protocol.ts'

export type ToolsAsked = Exclude<ParsedToolsCommand, { kind: 'help' }>

const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const SEARCH = 'Tools search lists the tools there are'

function targetOf(asked: ToolsAsked): Readonly<{ name: string; command: string | null }> | null {
  return asked.kind === 'inspect' || asked.kind === 'execute'
    ? { name: asked.arguments.name, command: asked.arguments.command ?? null }
    : null
}

const DENIALS: Readonly<Record<string, (name: string) => CallFailure>> = {
  'resident-tools-require-direct-call': name =>
    closed(
      `${name} is one of the tools in your own list`,
      `call ${name} itself, with the same command and arguments`,
    ),
  'target-not-included': name => closed(`${name} is not given to this session`, SEARCH),
  'target-unavailable': name => closed(`${name} cannot be used in this session`, SEARCH),
  'forward-other-target': name => ({
    kind: 'fault',
    what: `the call made ready for ${name} is not the one that was asked for`,
    effect: 'none',
  }),
  'forward-other-binding': name => ({
    kind: 'fault',
    what: `the call of ${name} that is kept for this one is not the one that was asked for`,
    effect: 'unknown',
  }),
}

function notTaken(
  { field, reason }: Extract<ToolFailure, { kind: 'invalid' }>,
  asked: ToolsAsked,
): CallFailure {
  const target = targetOf(asked)
  if (target !== null && reason === 'unknown-tool')
    return closed(`there is no tool named ${given(target.name)}`, SEARCH)
  if (target !== null && field === 'command')
    return closed(
      `${target.name} has no command ${given(target.command)}`,
      `Tools inspect with name ${given(target.name)} shows its commands`,
    )
  return { kind: 'invalid', problems: oneProblem(field, null, reason) }
}

function notThere(failure: Extract<ToolFailure, { kind: 'not-found' }>): CallFailure {
  return failure.reason === 'missing'
    ? closed(
        'nothing is kept under this reference',
        'copy the reference whole from the answer that gave it',
      )
    : closed(`this ${failure.target} is not kept any more`, null)
}

/** Why a request to the tools of a session was not done, said by what was asked. */
export function toolsFailure(failure: ToolFailure, asked: ToolsAsked): CallFailure {
  const target = targetOf(asked)
  switch (failure.kind) {
    case 'denied':
      return (
        DENIALS[failure.action]?.(target?.name ?? 'the tool') ?? {
          kind: 'denied',
          why: 'this session may not do that',
          change: null,
        }
      )
    case 'invalid':
      return notTaken(failure, asked)
    case 'not-found':
      return notThere(failure)
    case 'invalid-cursor': {
      const takes =
        'it is no cursor of this search, or the tools changed; leave it out to start again'
      return { kind: 'invalid', problems: oneProblem('after', null, takes) }
    }
    case 'stale-revision':
      return { kind: 'busy', why: 'the tools changed while they were read', again: 'now' }
    case 'commit-unknown':
      return { kind: 'unknown', what: `${target?.name ?? 'the tool'} was called`, look: null }
    case 'unsupported':
      return closed(failure.reason, null)
    case 'unavailable':
      return { kind: 'fault', what: failure.diagnostic, effect: 'none' }
    case 'not-settled':
      return { kind: 'needs', why: 'the call it names has not ended', first: 'wait until it ends' }
    case 'conflict':
    case 'stale-instance':
      return { kind: 'fault', what: `the tools answered ${failure.kind}`, effect: 'none' }
  }
}

/** The place of the target was sealed before one took it, so calling again does nothing twice. */
export const notTakenInTime = (name: string): CallFailure => ({
  kind: 'busy',
  why: `${name} was not taken in time, and this call of it never will be`,
  again: 'now',
})

type Completed = Extract<ToolsExecuteAnswer, { kind: 'completed' }>
/** The target ran; only its result cannot be carried by this answer. */
export const uncarried = (name: string, { reference }: Completed): CallFailure => ({
  kind: 'ungiven',
  why: `what ${name} gave is larger than one answer holds, or of a kind that cannot be shown here`,
  read: `Tools read_result, kind "invocation" and reference ${given(reference)}`,
})
export const UNSHOWN: CallFailure = {
  kind: 'ungiven',
  why: 'it is larger than one answer holds, or of a kind that cannot be shown here',
  read: null,
}
