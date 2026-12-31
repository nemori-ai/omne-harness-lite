import {
  isLoopDetachAction,
  type LoopCall,
  type LoopData,
  type LoopNamedCall,
  type LoopRelayed,
} from '@omne-harness/agent-contract'
import type { ContentReference } from '@omne-harness/content-block'
import { CONVERSATION_REQUEST_PARAMETERS } from '@omne-harness/model-contract'
import { INTENT_MAX_BYTES } from '@omne-harness/tool-contract'
import { canonical } from '../canonical.ts'

// What a decider asks of the driver and how it reads against the record: one call per ordinal.

export type TakeWait = null | 'person' | Readonly<{ sources: readonly string[] }>
export type TakeRequest = Readonly<{ kind: 'take'; wait: TakeWait; most: number | null }>

export type LoopRequest =
  | TakeRequest
  | Readonly<{ kind: 'model'; asked: LoopFields }>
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

export type LoopLive =
  | Readonly<{ act: 'say'; call: string; use: LiveUse; about: string | null; content: string }>
  | Readonly<{ act: 'end'; call: string }>
  | Readonly<{ act: 'relay'; call: string; items: readonly LoopRelayed[] }>

export const liveRequest = (live: LoopLive): LoopData => {
  if (live.act === 'end') return { call: live.call }
  return live.act === 'relay'
    ? { call: live.call, items: live.items as unknown as LoopData }
    : { call: live.call, use: live.use, about: live.about, content: live.content }
}

const LIVE_ASKED = { say: 'a say into', end: 'an end of', relay: 'a relay from' } as const
const NOT_A_CALL = 'call is not the reference of a live call'
const isCall = (call: LoopData | undefined): call is string =>
  typeof call === 'string' && call !== ''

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

const given = (fields: LoopFields): LoopFields =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null))

const ASKING = new Map<string, Asking>(
  Object.entries<Asking>({
    take: ({ wait = null, most = null }) => ({
      kind: 'take',
      wait: wait === true ? 'person' : Array.isArray(wait) ? { sources: wait as string[] } : null,
      most: typeof most === 'number' ? most : null,
    }),
    model: fields => {
      const asked = given(fields)
      const read = CONVERSATION_REQUEST_PARAMETERS.safeParse(asked)
      const issue = read.success ? undefined : read.error.issues[0]
      if (issue === undefined) return { kind: 'model', asked }
      return issue.path[0] === 'model'
        ? 'model is not the name of a model'
        : `${issue.path.join('.')} is not what a model takes: ${issue.message}`
    },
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
    live_end: ({ call }) =>
      isCall(call) ? { kind: 'live', live: { act: 'end', call } } : NOT_A_CALL,
    live_relay: relayRequest,
    chat: fields =>
      typeof fields['prompt'] === 'string' ? named('chat', fields) : 'prompt is not text',
    decide: decideRequest,
    generate: fields =>
      isRecord(fields['parameters'] ?? null)
        ? named('generate', fields)
        : 'parameters is not a mapping of names to values',
    embed: fields =>
      Array.isArray(fields['items']) ? named('embed', fields) : 'items is not a list',
    rerank: fields =>
      fields['query'] === undefined || fields['query'] === null
        ? 'query is not given'
        : Array.isArray(fields['documents'])
          ? named('rerank', fields)
          : 'documents is not a list',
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

function errandOf(value: LoopData): LoopRelayed | null {
  if (!isRecord(value)) return null
  const { id, text = null, media, seq = null } = value
  const refs = media ?? []
  return isName(id) &&
    (text === null || typeof text === 'string') &&
    (seq === null || typeof seq === 'number') &&
    Array.isArray(refs) &&
    refs.every(isReference)
    ? { kind: 'errand', id, text, media: refs, seq }
    : null
}

function relayRequest({
  call,
  heard = [],
  wake = false,
  errand = null,
}: LoopFields): LoopRequest | string {
  if (!isCall(call)) return NOT_A_CALL
  if (!Array.isArray(heard) || !heard.every(isRecord)) return 'heard is not a list of live values'
  if (typeof wake !== 'boolean') return 'wake is not true or false'
  const work = errand === null ? [] : [errandOf(errand)]
  const items = [...heard.map(said => ({ kind: 'heard' as const, said, wake })), ...work]
  if (items.length === 0) return 'neither heard nor errand gives anything'
  return items.every(item => item !== null)
    ? { kind: 'live', live: { act: 'relay', call, items } }
    : 'errand is not {id, text, media, seq}'
}

const QUESTION_NAME = /^[a-z][a-z0-9_]{0,63}$/u

const NOT_QUESTIONS = 'questions is not a mapping of question names to typed questions'
const isQuestionEntry = ([key, asked]: readonly [string, LoopData]): boolean =>
  QUESTION_NAME.test(key) && isRecord(asked) && typeof asked['type'] === 'string'

function questionsProblem(questions: LoopData | undefined, choice: string): string | null {
  if (questions === undefined) return null
  if (!isRecord(questions)) return NOT_QUESTIONS
  const entries = Object.entries(questions)
  if (entries.length === 0 || !entries.every(isQuestionEntry)) return NOT_QUESTIONS
  return Object.hasOwn(questions, choice)
    ? `questions cannot also use the question name "${choice}"`
    : null
}

function decideRequest(fields: LoopFields): LoopRequest | string {
  const { model, name, instructions, questions } = fields
  if (instructions !== undefined && typeof instructions !== 'string')
    return 'instructions is not text'
  if (name !== undefined && (typeof name !== 'string' || !QUESTION_NAME.test(name)))
    return 'name is not a question name'
  const problem = questionsProblem(questions, typeof name === 'string' ? name : 'choice')
  if (problem !== null) return problem
  return model === undefined || model === null
    ? { kind: 'named', command: 'decide', fields }
    : named('decide', fields)
}

const named = (command: NamedCommand, fields: LoopFields): LoopRequest | string =>
  typeof fields['model'] === 'string' && fields['model'] !== ''
    ? { kind: 'named', command, fields }
    : 'model is not the name of a model'

export const conversationRequest = (asked: LoopFields): LoopData =>
  Object.keys(asked).length === 0 ? null : asked

const isName = (value: LoopData | undefined): value is string =>
  typeof value === 'string' && value !== ''

function dispatchParams({ mode = 'delegate', ...fields }: LoopFields): LoopFields | string {
  const { agent, instruction, model, effort, name } = fields
  if (!(agent === undefined ? mode === 'spawn' : isName(agent)) || typeof instruction !== 'string')
    return 'agent is not the name of an agent definition, or instruction is not text'
  if (model !== undefined && !isName(model)) return 'model is not the name of a model'
  if (effort !== undefined && !isName(effort)) return 'effort is not text'
  if (name !== undefined && !isName(name)) return 'name is not text'
  return { mode, ...fields }
}

const UTF8 = new TextEncoder()

function firstWordsOf(command: string, ...texts: readonly (LoopData | undefined)[]): string {
  const lines = texts.flatMap(text =>
    typeof text === 'string' ? text.split(/[\r\n\u2028\u2029]/u) : [],
  )
  let kept = ''
  let room = INTENT_MAX_BYTES
  for (const char of lines.map(line => line.trim()).find(line => line !== '') ?? command) {
    room -= UTF8.encode(char).length
    if (room < 0) break
    kept += char
  }
  return kept
}

const dispatching = (params: LoopFields): LoopData => {
  const { mode, name, instruction, agent } = params
  return {
    command: 'dispatch',
    intent: firstWordsOf(String(mode), name, instruction, agent),
    params,
  }
}

const selecting = (loop: string | null): LoopData =>
  loop === null ? { command: 'clear', params: {} } : { command: 'use', params: { name: loop } }

const running = (name: string, input: string): LoopData => ({
  command: 'run',
  intent: firstWordsOf('run', name),
  params: { name, input },
})

const executing = (code: string, input: LoopData | undefined): LoopData => {
  const call = { command: 'execute', intent: firstWordsOf('execute', code), code }
  return input === undefined ? call : { ...call, input }
}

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

const COMMANDED: ReadonlySet<LoopData | undefined> = new Set(['Agents', 'DynamicWorkflow', 'Code'])

function withoutIntent(request: LoopData): LoopData {
  if (!isRecord(request) || !COMMANDED.has(request['name'])) return request
  const given = request['arguments']
  if (given === undefined || !isRecord(given)) return request
  const { intent: _words, ...said } = given
  return { ...request, arguments: said }
}

const AGAINST: { readonly [K in LoopRequest['kind']]: Against<K> } = {
  take: (_, recorded) =>
    recorded.kind === 'taken' ? null : `the record has ${describe(recorded)}, not a take`,
  model: (request, recorded) => {
    const call = held(recorded)
    if (call?.target.kind !== 'model')
      return `the record has ${describe(recorded)}, not a model call`
    return canonical(call.request ?? null) === canonical(conversationRequest(request.asked))
      ? null
      : 'the record asked a model call with other settings'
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
    return canonical(withoutIntent(call.request ?? null)) === canonical(withoutIntent(argument))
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
    if (call?.target.kind !== 'live' || call.target.act !== act)
      return `the record has ${describe(recorded)}, not ${LIVE_ASKED[act]} a live call`
    return canonical(call.request ?? null) === canonical(liveRequest(request.live))
      ? null
      : `the record has ${LIVE_ASKED[act]} a live call with other fields`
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
