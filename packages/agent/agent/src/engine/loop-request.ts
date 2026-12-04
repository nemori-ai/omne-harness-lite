import type { LoopCall, LoopData, LoopNamedCall } from '@omne-harness/agent-contract'
import { canonical } from '../canonical.ts'

// What a decider asks of the driver and how it reads against the record: one call per ordinal.

export type LoopRequest =
  | Readonly<{ kind: 'take'; wait: boolean }>
  | Readonly<{ kind: 'model'; route: string | null }>
  | Readonly<{ kind: 'act'; ids: readonly string[] }>
  | Readonly<{ kind: 'tool'; tool: string; arguments: LoopData }>
  | Readonly<{ kind: 'named'; command: NamedCommand; fields: LoopFields }>
  | Readonly<{ kind: 'compact' }>
  | Readonly<{ kind: 'extend'; point: string; object: LoopData }>
  | Readonly<{ kind: 'finish'; reply: string | null }>
  | Readonly<{ kind: 'fail'; reason: string; cannotFit: boolean; vetoable: boolean }>

type NamedCommand = LoopNamedCall['command']

export type AskedCall = Readonly<{ call: number; request: LoopRequest }>

export type Wake =
  /** The calls asked beyond the record, in the order they were asked. */
  | Readonly<{ kind: 'asked'; calls: readonly AskedCall[] }>
  /** Every recorded answer is delivered and nothing new is asked: the decider waits on open calls. */
  | Readonly<{ kind: 'waiting' }>
  /** The decider asked something else than the record holds at this call. */
  | Readonly<{ kind: 'diverged'; call: number; reason: string }>
  | Readonly<{ kind: 'exceeded'; diagnostic: string }>

export const isRecord = (value: LoopData): value is LoopFields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type LoopFields = Readonly<{ [key: string]: LoopData }>

type Asking = (fields: LoopFields) => LoopRequest | string

const ASKING = new Map<string, Asking>(
  Object.entries<Asking>({
    take: fields => ({ kind: 'take', wait: fields['wait'] === true }),
    model: ({ model = null }) =>
      model === null || (typeof model === 'string' && model !== '')
        ? { kind: 'model', route: model }
        : 'model is not the name of a model',
    compact: () => ({ kind: 'compact' }),
    act: ({ actions: ids }) =>
      Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string')
        ? { kind: 'act', ids: ids as readonly string[] }
        : 'actions is not the ids of the actions one model reply proposed',
    tool: ({ name, arguments: given = null }) =>
      typeof name === 'string' && name !== ''
        ? { kind: 'tool', tool: name, arguments: given }
        : 'name is not the name of a tool',
    code: ({ program, input }) =>
      typeof program === 'string' && program !== ''
        ? { kind: 'tool', tool: 'Code', arguments: executing(program, input) }
        : 'program is not the text of a program',
    chat: fields =>
      typeof fields['prompt'] === 'string' ? named('chat', fields) : 'prompt is not text',
    decide: fields => named('decide', fields),
    generate: fields =>
      isRecord(fields['parameters'] ?? null)
        ? named('generate', fields)
        : 'parameters is not a mapping of names to values',
    extend: ({ point, object = null }) =>
      typeof point === 'string'
        ? { kind: 'extend', point, object }
        : 'point is not the name of a point',
    finish: ({ reply = null }) =>
      reply === null || typeof reply === 'string' ? { kind: 'finish', reply } : 'reply is not text',
    fail: ({ reason, cause, vetoable }) =>
      typeof reason === 'string' && (cause === undefined || cause === 'cannot-fit')
        ? { kind: 'fail', reason, cannotFit: cause !== undefined, vetoable: vetoable === true }
        : 'reason is not text, or cause is not cannot-fit',
  }),
)

const named = (command: NamedCommand, fields: LoopFields): LoopRequest | string =>
  typeof fields['model'] === 'string' && fields['model'] !== ''
    ? { kind: 'named', command, fields }
    : 'model is not the name of a model'

export const routeRequest = (route: string | null): LoopData =>
  route === null ? null : { model: route }

const executing = (code: string, input: LoopData | undefined): LoopData =>
  input === undefined ? { command: 'execute', code } : { command: 'execute', code, input }

/** The request a node of this kind makes with these fields, as their expressions came out; or which field is none it can make. */
export function requestOf(entry: string, fields: LoopFields): LoopRequest | string {
  return ASKING.get(entry)?.(fields) ?? `${entry} is not a call a loop can make`
}

/** Whether the request is the call the record holds at its ordinal; a string says how they differ. */
function namedDiffers(
  request: Extract<LoopRequest, { kind: 'named' }>,
  recorded: LoopCall,
): string | null {
  const asked =
    recorded.kind === 'asked' || recorded.kind === 'issued' || recorded.kind === 'blocked'
  if (!asked || recorded.target.kind !== 'model' || recorded.target.named !== request.command)
    return `the record has ${describe(recorded)}, not a ${request.command} of a named model`
  return canonical(recorded.request) === canonical(request.fields)
    ? null
    : `the record asked a ${request.command} with other fields`
}

export function differs(request: LoopRequest, recorded: LoopCall): string | null {
  switch (request.kind) {
    case 'take':
      return recorded.kind === 'taken' ? null : `the record has ${describe(recorded)}, not a take`
    case 'model':
      if (recorded.kind === 'taken' || recorded.kind === 'pass' || recorded.target.kind !== 'model')
        return `the record has ${describe(recorded)}, not a model call`
      return canonical(recorded.request ?? null) === canonical(routeRequest(request.route))
        ? null
        : 'the record asked a model call of another model'
    case 'act': {
      const asked = recorded.kind === 'asked' ? recorded : null
      const proposed = isRecord(asked?.request ?? null)
        ? (asked?.request as Readonly<{ ids?: LoopData }>)
        : null
      return asked?.target.kind === 'act' &&
        canonical(proposed?.ids ?? null) === canonical(request.ids)
        ? null
        : `the record has ${describe(recorded)}, not act on ${request.ids.join(', ')}`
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
    case 'named':
      return namedDiffers(request, recorded)
    case 'compact':
      return recorded.kind !== 'taken' &&
        recorded.kind !== 'pass' &&
        recorded.target.kind === 'compact'
        ? null
        : `the record has ${describe(recorded)}, not a compaction`
    case 'extend':
      if (recorded.kind !== 'pass' || recorded.point !== request.point)
        return `the record has ${describe(recorded)}, not a pass at ${request.point}`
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
        : `the record has ${describe(recorded)}, not a ${request.kind}`
    }
  }
}

function describe(call: LoopCall): string {
  if (call.kind === 'taken') return 'a take'
  if (call.kind === 'pass') return `a pass at ${call.point}`
  const { target } = call
  return target.kind === 'tool' ? `tool ${target.tool}` : `${call.kind} ${target.kind}`
}
