import type {
  LoopCall,
  LoopData,
  LoopProgramCall,
  LoopProgramOutcome,
} from '@omne-harness/agent-contract'
import { canonical } from '../canonical.ts'

// What a decider may ask and how it reads against the record: one call per ordinal, one argument each.

export const LOOP_ENTRIES = [
  'take',
  'model',
  'act',
  'tool',
  'compact',
  'extend',
  'finish',
  'fail',
] as const

export type ScriptRequest =
  | Readonly<{ kind: 'take'; wait: boolean }>
  | Readonly<{ kind: 'model' }>
  | Readonly<{ kind: 'act'; ids: readonly string[] }>
  | Readonly<{ kind: 'tool'; tool: string; arguments: LoopData }>
  | Readonly<{ kind: 'compact' }>
  | Readonly<{ kind: 'extend'; point: string; object: LoopData }>
  | Readonly<{ kind: 'finish'; reply: string | null }>
  | Readonly<{ kind: 'fail'; reason: string; cannotFit: boolean; vetoable: boolean }>

export const isRecord = (value: LoopData): value is Readonly<{ [key: string]: LoopData }> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The request a call makes, or why the vocabulary has no such request. */
export function requestOf(call: LoopProgramCall): ScriptRequest | string {
  const { entry, argument } = call
  switch (entry) {
    case 'take':
      if (argument === null) return { kind: 'take', wait: false }
      return isRecord(argument) && argument['wait'] === true && Object.keys(argument).length === 1
        ? { kind: 'take', wait: true }
        : 'take() takes nothing or { wait: true }'
    case 'model':
      return argument === null ? { kind: 'model' } : 'model() takes no argument'
    case 'act': {
      const ids = isRecord(argument) ? argument['ids'] : null
      return Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string')
        ? { kind: 'act', ids: ids as readonly string[] }
        : 'act() takes { ids } of the actions one model reply proposed'
    }
    case 'tool': {
      if (!isRecord(argument) || typeof argument['name'] !== 'string' || argument['name'] === '')
        return 'tool() takes { name, arguments }'
      return { kind: 'tool', tool: argument['name'], arguments: argument['arguments'] ?? null }
    }
    case 'compact':
      return argument === null ? { kind: 'compact' } : 'compact() takes no argument'
    case 'extend':
      return isRecord(argument) && typeof argument['point'] === 'string'
        ? { kind: 'extend', point: argument['point'], object: argument['object'] ?? null }
        : 'extend() takes { point, object }'
    case 'finish':
      return argument === null || typeof argument === 'string'
        ? { kind: 'finish', reply: argument }
        : 'finish() takes the reply text or nothing'
    case 'fail':
      if (typeof argument === 'string')
        return { kind: 'fail', reason: argument, cannotFit: false, vetoable: true }
      return isRecord(argument) &&
        typeof argument['reason'] === 'string' &&
        argument['cause'] === 'cannot-fit' &&
        Object.keys(argument).length === 2
        ? { kind: 'fail', reason: argument['reason'], cannotFit: true, vetoable: true }
        : "fail() takes a reason or { reason, cause: 'cannot-fit' }"
    default:
      return `${entry} is not a call a loop can make`
  }
}

/** How the program ended as the request it amounts to: return is finish, throw is fail. */
export function endingOf(outcome: LoopProgramOutcome): ScriptRequest {
  switch (outcome.kind) {
    case 'returned':
      return {
        kind: 'finish',
        reply:
          outcome.value === null || typeof outcome.value === 'string'
            ? outcome.value
            : JSON.stringify(outcome.value),
      }
    case 'threw':
      return {
        kind: 'fail',
        reason: `${outcome.name}: ${outcome.message}`,
        cannotFit: false,
        vetoable: true,
      }
    case 'stopped':
      return { kind: 'fail', reason: outcome.reason, cannotFit: false, vetoable: true }
  }
}

/** Whether the request is the call the record holds at its ordinal; a string says how they differ. */
export function differs(request: ScriptRequest, recorded: LoopCall): string | null {
  switch (request.kind) {
    case 'take':
      return recorded.kind === 'taken' ? null : `the record has ${describe(recorded)}, not take()`
    case 'model':
      return recorded.kind !== 'taken' &&
        recorded.kind !== 'pass' &&
        recorded.target.kind === 'model'
        ? null
        : `the record has ${describe(recorded)}, not model()`
    case 'act': {
      const asked = recorded.kind === 'asked' ? recorded : null
      const proposed = isRecord(asked?.request ?? null)
        ? (asked?.request as Readonly<{ ids?: LoopData }>)
        : null
      return asked?.target.kind === 'act' &&
        canonical(proposed?.ids ?? null) === canonical(request.ids)
        ? null
        : `the record has ${describe(recorded)}, not act(${request.ids.join(', ')})`
    }
    case 'tool': {
      const asked =
        recorded.kind === 'asked' || recorded.kind === 'issued' || recorded.kind === 'blocked'
      if (!asked || recorded.target.kind !== 'tool' || recorded.target.tool !== request.tool)
        return `the record has ${describe(recorded)}, not tool ${request.tool}`
      const argument = { name: request.tool, arguments: request.arguments }
      return canonical(recorded.request) === canonical(argument)
        ? null
        : `the record asked tool ${request.tool} with other arguments`
    }
    case 'compact':
      return recorded.kind !== 'taken' &&
        recorded.kind !== 'pass' &&
        recorded.target.kind === 'compact'
        ? null
        : `the record has ${describe(recorded)}, not compact()`
    case 'extend':
      if (recorded.kind !== 'pass' || recorded.point !== request.point)
        return `the record has ${describe(recorded)}, not extend(${request.point})`
      return canonical(recorded.object) === canonical(request.object)
        ? null
        : `the record passed ${request.point} another object`
    case 'finish':
    case 'fail': {
      const outcome = request.kind === 'finish' ? 'complete' : 'fail'
      return recorded.kind === 'issued' &&
        recorded.target.kind === 'finish' &&
        recorded.target.outcome.kind === outcome
        ? null
        : `the record has ${describe(recorded)}, not ${request.kind}()`
    }
  }
}

function describe(call: LoopCall): string {
  if (call.kind === 'taken') return 'take()'
  if (call.kind === 'pass') return `a pass at ${call.point}`
  const { target } = call
  return target.kind === 'tool' ? `tool ${target.tool}` : `${call.kind} ${target.kind}`
}
