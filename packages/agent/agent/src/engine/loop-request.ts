import {
  isLoopDetachAction,
  type LoopCall,
  type LoopData,
  type LoopNamedCall,
} from '@omne-harness/agent-contract'
import type { ContentReference } from '@omne-harness/content-block'
import { judgeDecisionAsk, type DecisionAsk } from '@omne-harness/model-contract'
import { canonical } from '../canonical.ts'

// What a decider asks of the driver and how it reads against the record: one call per ordinal.

export type TakeWait = null | 'person' | Readonly<{ sources: readonly string[] }>
export type TakeRequest = Readonly<{ kind: 'take'; wait: TakeWait; most: number | null }>

export type LoopRequest =
  | TakeRequest
  | Readonly<{ kind: 'model'; route: string | null }>
  | Readonly<{ kind: 'act'; ids: readonly string[] }>
  | Readonly<{ kind: 'tool'; tool: string; arguments: LoopData; detach: boolean }>
  | Readonly<{ kind: 'named'; command: NamedCommand; fields: LoopFields }>
  | Readonly<{ kind: 'compact' }>
  | Readonly<{ kind: 'read'; read: LoopRead }>
  | Readonly<{ kind: 'live'; live: LoopLive }>
  | Readonly<{ kind: 'withdraw'; of: number }>
  | Readonly<{ kind: 'extend'; point: string; object: LoopData }>
  | Readonly<{ kind: 'finish'; reply: string | null }>
  | Readonly<{ kind: 'fail'; reason: string; cannotFit: boolean; vetoable: boolean }>

type NamedCommand = LoopNamedCall['command']

export type LoopRead =
  | Readonly<{ from: 'runtime_context'; blocks: readonly string[] }>
  | Readonly<{ from: 'media'; ref: ContentReference; as: 'original' | 'text' }>

type LiveUse = 'directive' | 'context' | 'speak'
const USES: readonly LoopData[] = ['directive', 'context', 'speak']

export type LiveSpan = Readonly<{ startMs: number; endMs: number }>

export type LoopLive =
  | Readonly<{ act: 'say'; call: string; use: LiveUse; about: string | null; content: string }>
  | Readonly<{
      act: 'decide'
      call: string
      ask: DecisionAsk
      tag: string | null
      at: LiveSpan | null
    }>
  | Readonly<{ act: 'end'; call: string }>

export const liveRequest = (live: LoopLive): LoopData =>
  live.act === 'end'
    ? { call: live.call }
    : live.act === 'decide'
      ? {
          call: live.call,
          ask: JSON.parse(JSON.stringify(live.ask)) as LoopData,
          tag: live.tag,
          at: live.at,
        }
      : { call: live.call, use: live.use, about: live.about, content: live.content }

const NOT_A_CALL = 'call is not the reference of a live call'
const isCall = (call: LoopData | undefined): call is string =>
  typeof call === 'string' && call !== ''
const isCount = (value: LoopData | undefined): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isLiveSpan = (value: LoopData): value is LiveSpan =>
  isRecord(value) &&
  Object.keys(value).length === 2 &&
  isCount(value['startMs']) &&
  isCount(value['endMs'])

export const readRequest = (read: LoopRead): LoopData =>
  read.from === 'media' ? { ref: { ...read.ref }, as: read.as } : { blocks: [...read.blocks] }

export type AskingRequest = Extract<
  LoopRequest,
  { kind: 'model' | 'act' | 'tool' | 'named' | 'compact' }
>
const ACTION_KINDS = new Set<LoopRequest['kind']>(['model', 'act', 'tool', 'named', 'compact'])
export const isAsking = (request: LoopRequest): request is AskingRequest =>
  ACTION_KINDS.has(request.kind)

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

const REFERENCE = ['bytes', 'digest', 'key', 'mediaType', 'storage'].join()
const isReference = (value: LoopData): value is ContentReference & LoopFields =>
  isRecord(value) &&
  Object.keys(value).sort().join() === REFERENCE &&
  Object.values(value).every(item => typeof item === 'string' && item !== '')

const ASKING = new Map<string, Asking>(
  Object.entries<Asking>({
    take: ({ wait = null, most = null }) => ({
      kind: 'take',
      wait: wait === true ? 'person' : Array.isArray(wait) ? { sources: wait as string[] } : null,
      most: typeof most === 'number' ? most : null,
    }),
    model: ({ model = null }) =>
      model === null || (typeof model === 'string' && model !== '')
        ? { kind: 'model', route: model }
        : 'model is not the name of a model',
    compact: () => ({ kind: 'compact' }),
    runtime_context: ({ blocks }) =>
      Array.isArray(blocks) &&
      blocks.length > 0 &&
      blocks.every(block => typeof block === 'string' && block !== '')
        ? { kind: 'read', read: { from: 'runtime_context', blocks: blocks as string[] } }
        : 'blocks is not a list of the names of blocks',
    media: ({ ref = null, as: shape }) =>
      isReference(ref) && (shape === 'original' || shape === 'text')
        ? { kind: 'read', read: { from: 'media', ref, as: shape } }
        : 'ref is not a content reference',
    act: ({ actions: ids }) =>
      Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === 'string')
        ? { kind: 'act', ids: ids as readonly string[] }
        : 'actions is not the ids of the actions one model reply proposed',
    tool: ({ name, arguments: given = null, detach }) =>
      typeof name === 'string' && name !== ''
        ? { kind: 'tool', tool: name, arguments: given, detach: detach === true }
        : 'name is not the name of a tool',
    code: ({ program, input }) =>
      typeof program === 'string' && program !== ''
        ? { kind: 'tool', tool: 'Code', arguments: executing(program, input), detach: false }
        : 'program is not the text of a program',
    agent: ({ detach, ...fields }) => {
      const params = dispatchParams(fields)
      return typeof params === 'string'
        ? params
        : { kind: 'tool', tool: 'Agents', arguments: dispatching(params), detach: detach === true }
    },
    select_loop: ({ loop }) =>
      loop === null || isName(loop)
        ? { kind: 'tool', tool: 'Loops', arguments: selecting(loop), detach: false }
        : 'loop is not the name of a loop, or null',
    workflow: ({ name, input, detach }) =>
      typeof name === 'string' && name !== '' && typeof input === 'string'
        ? {
            kind: 'tool',
            tool: 'DynamicWorkflow',
            arguments: running(name, input),
            detach: detach === true,
          }
        : 'name is not the name of a workflow definition, or input is not text',
    live_open: fields =>
      typeof fields['instructions'] !== 'string'
        ? 'instructions is not text'
        : fields['model'] === undefined
          ? { kind: 'named', command: 'live', fields }
          : named('live', fields),
    live_say: ({ call, use, about = null, content }) =>
      !isCall(call)
        ? NOT_A_CALL
        : !USES.includes(use ?? null)
          ? 'use is not directive, context or speak'
          : typeof content !== 'string' || content === ''
            ? 'content is not text'
            : about !== null && typeof about !== 'string'
              ? 'about is not a delegation'
              : { kind: 'live', live: { act: 'say', call, use: use as LiveUse, about, content } },
    live_decide: ({ call, state, questions, tag = null, at = null }) => {
      if (!isCall(call)) return NOT_A_CALL
      const ask = judgeDecisionAsk({ state, questions })
      if (ask === null) return 'state or questions is not a decision ask'
      if (tag !== null && typeof tag !== 'string') return 'tag is not text'
      if (at !== null && !isLiveSpan(at)) return 'at is not { startMs, endMs }'
      const span = at === null ? null : { startMs: at.startMs, endMs: at.endMs }
      return { kind: 'live', live: { act: 'decide', call, ask, tag, at: span } }
    },
    live_end: ({ call }) =>
      isCall(call) ? { kind: 'live', live: { act: 'end', call } } : NOT_A_CALL,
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

const isName = (value: LoopData | undefined): value is string =>
  typeof value === 'string' && value !== ''

function dispatchParams({ mode = 'delegate', ...fields }: LoopFields): LoopFields | string {
  const { agent, instruction, model, effort } = fields
  if (!(agent === undefined ? mode === 'spawn' : isName(agent)) || typeof instruction !== 'string')
    return 'agent is not the name of an agent definition, or instruction is not text'
  if (model !== undefined && !isName(model)) return 'model is not the name of a model'
  if (effort !== undefined && !isName(effort)) return 'effort is not text'
  return { mode, ...fields }
}

const dispatching = (params: LoopFields): LoopData => {
  const { mode, agent } = params
  const intent =
    mode === 'spawn'
      ? `spawn ${typeof agent === 'string' ? agent : 'an agent'}`
      : `delegate to ${String(agent)}`
  return { command: 'dispatch', intent, params }
}

const selecting = (loop: string | null): LoopData =>
  loop === null ? { command: 'clear', params: {} } : { command: 'use', params: { name: loop } }

const running = (name: string, input: string): LoopData => ({
  command: 'run',
  intent: `run workflow ${name}`,
  params: { name, input },
})

const executing = (code: string, input: LoopData | undefined): LoopData =>
  input === undefined ? { command: 'execute', code } : { command: 'execute', code, input }

/** The request a node of this kind makes with these fields, as their expressions came out; or which field is none it can make. */
export function requestOf(entry: string, fields: LoopFields): LoopRequest | string {
  return ASKING.get(entry)?.(fields) ?? `${entry} is not a call a loop can make`
}

type Held = Extract<LoopCall, { kind: 'asked' | 'issued' | 'blocked' }>
const held = (recorded: LoopCall): Held | null =>
  recorded.kind === 'asked' || recorded.kind === 'issued' || recorded.kind === 'blocked'
    ? recorded
    : null

type Against<K extends LoopRequest['kind']> = (
  request: Extract<LoopRequest, { kind: K }>,
  recorded: LoopCall,
) => string | null

const ended: Against<'finish' | 'fail'> = (request, recorded) => {
  const outcome = request.kind === 'finish' ? 'complete' : 'fail'
  return recorded.kind === 'issued' &&
    recorded.target.kind === 'finish' &&
    recorded.target.outcome.kind === outcome
    ? null
    : `the record has ${describe(recorded)}, not a ${request.kind}`
}

const AGAINST: { readonly [K in LoopRequest['kind']]: Against<K> } = {
  take: (_, recorded) =>
    recorded.kind === 'taken' ? null : `the record has ${describe(recorded)}, not a take`,
  model: (request, recorded) => {
    const call = held(recorded)
    if (call?.target.kind !== 'model')
      return `the record has ${describe(recorded)}, not a model call`
    return canonical(call.request ?? null) === canonical(routeRequest(request.route))
      ? null
      : 'the record asked a model call of another model'
  },
  act: (request, recorded) => {
    const asked = recorded.kind === 'asked' ? recorded : null
    const proposed = isRecord(asked?.request ?? null)
      ? (asked?.request as Readonly<{ ids?: LoopData }>)
      : null
    return asked?.target.kind === 'act' &&
      canonical(proposed?.ids ?? null) === canonical(request.ids)
      ? null
      : `the record has ${describe(recorded)}, not act on ${request.ids.join(', ')}`
  },
  tool: (request, recorded) => {
    const call = held(recorded)
    if (call?.target.kind !== 'tool' || call.target.tool !== request.tool)
      return `the record has ${describe(recorded)}, not tool ${request.tool}`
    if (isLoopDetachAction(call.target.action) !== request.detach)
      return `the record ${request.detach ? 'waited for' : 'did not wait for'} tool ${request.tool}`
    const argument = { name: request.tool, arguments: request.arguments }
    return canonical(call.request) === canonical(argument)
      ? null
      : `the record asked tool ${request.tool} with other arguments`
  },
  named: (request, recorded) => {
    const call = held(recorded)
    if (call?.target.kind !== 'model' || call.target.named !== request.command)
      return `the record has ${describe(recorded)}, not a ${request.command} of a named model`
    const written =
      request.command === 'live' && isRecord(call.request ?? null)
        ? Object.fromEntries(
            Object.entries(call.request as Record<string, LoopData>).filter(
              ([k]) => k !== 'opening',
            ),
          )
        : call.request
    return canonical(written) === canonical(request.fields)
      ? null
      : `the record asked a ${request.command} with other fields`
  },
  live: (request, recorded) => {
    const call = held(recorded)
    const { act } = request.live
    const what = act === 'say' ? 'a say into' : act === 'decide' ? 'a decision on' : 'an end of'
    const did = act === 'say' ? 'said into' : act === 'decide' ? 'decided on' : 'ended'
    if (call?.target.kind !== 'live' || call.target.act !== act)
      return `the record has ${describe(recorded)}, not ${what} a live call`
    return canonical(call.request ?? null) === canonical(liveRequest(request.live))
      ? null
      : `the record ${did} a live call with other fields`
  },
  read: (request, recorded) => {
    const call = held(recorded)
    if (call?.target.kind !== 'read' || call.target.from !== request.read.from)
      return `the record has ${describe(recorded)}, not a read of ${request.read.from}`
    return canonical(call.request ?? null) === canonical(readRequest(request.read))
      ? null
      : `the record read ${request.read.from} with other fields`
  },
  compact: (_, recorded) =>
    held(recorded)?.target.kind === 'compact'
      ? null
      : `the record has ${describe(recorded)}, not a compaction`,
  extend: (request, recorded) => {
    if (recorded.kind !== 'pass' || recorded.point !== request.point)
      return `the record has ${describe(recorded)}, not a pass at ${request.point}`
    return canonical(recorded.object) === canonical(request.object)
      ? null
      : `the record passed ${request.point} another object`
  },
  withdraw: (request, recorded) =>
    recorded.kind === 'withdrawal' && recorded.of === request.of
      ? null
      : `the record has ${describe(recorded)}, not a withdrawal of call ${request.of}`,
  finish: (request, recorded) => ended(request, recorded),
  fail: (request, recorded) => ended(request, recorded),
}

/** Whether the request is the call the record holds at its ordinal; a string says how they differ. */
export function differs(request: LoopRequest, recorded: LoopCall): string | null {
  return (AGAINST[request.kind] as Against<LoopRequest['kind']>)(request, recorded)
}

function describe(call: LoopCall): string {
  if (call.kind === 'taken') return 'a take'
  if (call.kind === 'withdrawal') return `a withdrawal of call ${call.of}`
  if (call.kind === 'pass') return `a pass at ${call.point}`
  const { target } = call
  return target.kind === 'tool' ? `tool ${target.tool}` : `${call.kind} ${target.kind}`
}
