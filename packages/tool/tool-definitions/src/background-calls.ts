import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable, ParameterContract } from '@omne-harness/tool-contract'
import {
  ToolCallError,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  given,
  type CallFailure,
  type ParameterCodec,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import {
  backgroundCallsOf,
  type BackgroundCallItem,
  type BackgroundFailure,
  type BackgroundOutputView,
  type BackgroundReply,
} from './background-calls-port.ts'
import { argumentsReader, oneProblem, refused } from './argument-check.ts'
import { parseConstruction, tree } from './protocol.ts'
import { textReturns } from './returns.ts'
import { bounded, utf8Length } from './text.ts'

export const BKG_TOOL_CALLS = 'BkgToolCalls'
export const backgroundCallsAdoption = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'bkg-tool-calls-protocol',
  revision: '1',
  changes: 'See, read and stop the calls of the current Session that run in the background.',
})
const commandNames = ['help', 'list', 'output', 'terminate'] as const
type CommandName = (typeof commandNames)[number]
export type BackgroundArguments =
  | Readonly<{ kind: 'help'; name?: string }>
  | Readonly<{ kind: 'list' }>
  | Readonly<{ kind: 'output'; id: string; after: string | null }>
  | Readonly<{ kind: 'terminate'; id: string; reason: string }>

const REASON_MAX = 500
const id = { type: 'string', pattern: '^(b[1-9][0-9]*|t[0-9a-f]{8})$' }
const definitions: Readonly<
  Record<
    CommandName,
    Readonly<{
      summary: string
      required: readonly string[]
      properties: object
      descriptions: readonly Readonly<{ path: string; text: string }>[]
    }>
  >
> = {
  help: {
    summary: 'Read command usage.',
    required: [],
    properties: { name: { type: 'string', enum: commandNames } },
    descriptions: [{ path: 'name', text: 'Command name. Omit for the complete menu.' }],
  },
  list: {
    summary: 'List the calls of this Session in the background, with short id, intent and state.',
    required: [],
    properties: {},
    descriptions: [],
  },
  output: {
    summary: 'Read the output of one call; pass the next position to read only what is new.',
    required: ['id'],
    properties: { id, after: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] } },
    descriptions: [
      { path: 'id', text: 'Short id from list, such as b2.' },
      { path: 'after', text: 'The next position of the previous read. Omit to read the latest.' },
    ],
  },
  terminate: {
    summary: 'Request that one call stop. The answer is requested, not stopped.',
    required: ['id', 'reason'],
    properties: { id, reason: { type: 'string', minLength: 1, maxLength: REASON_MAX } },
    descriptions: [
      { path: 'id', text: 'Short id from list, such as b2.' },
      { path: 'reason', text: `Why you stop it, one line, at most ${REASON_MAX} characters.` },
    ],
  },
}

function parametersOf(name: CommandName): ParameterContract {
  const definition = definitions[name]
  return {
    vocabulary: backgroundCallsAdoption,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      required: definition.required,
      properties: definition.properties,
    }),
    descriptions: definition.descriptions,
  }
}

const LIMITS = {
  maxBytes: 65536,
  maxDepth: 4,
  maxItems: 8,
  maxMembers: 8,
  maxStringLength: 4096,
  maxNumberLength: 32,
}
type Fields = Readonly<{ name?: string; id?: string; after?: string | null; reason?: string }>

/** The schema of the command held already, so a required field is there. */
function typed(name: CommandName, { name: topic, id = '', after, reason = '' }: Fields) {
  switch (name) {
    case 'help':
      return succeed<BackgroundArguments>({
        kind: 'help',
        ...(topic === undefined ? {} : { name: topic }),
      })
    case 'list':
      return succeed<BackgroundArguments>({ kind: 'list' })
    case 'output':
      return succeed<BackgroundArguments>({ kind: 'output', id, after: after ?? null })
    case 'terminate':
      return reason.trim() === '' || /[\n\r]/u.test(reason)
        ? fail(refused(oneProblem('reason', given(reason), 'it takes one line that is not blank')))
        : succeed<BackgroundArguments>({ kind: 'terminate', id, reason })
  }
}

function parameterCodec(name: CommandName): ParameterCodec<BackgroundArguments> {
  const { required, properties } = definitions[name]
  const read = argumentsReader(LIMITS, {
    type: 'object',
    additionalProperties: false,
    required,
    properties,
  })
  return {
    adoption: backgroundCallsAdoption,
    parse(input) {
      const answer = read(input)
      return 'failure' in answer ? answer : typed(name, answer.ok.plain as Fields)
    },
  }
}

const returns = textReturns(backgroundCallsAdoption)
const guide =
  'BkgToolCalls sees, reads and stops the calls of this Session that run in the background. list shows each call with its short id (b1, b2, ...; t and eight digits for a call made through another tool that goes on), intent, action, state, last output line and, when the tool says it, which way the call goes. output reads one call: pass the next position it gives as after to read only what came since. terminate asks Tool to stop one call and needs a reason; the answer is requested, not stopped, and the outcome still arrives later as a system reminder. Do not poll: you are woken when a background call ends. It starts nothing in the background itself.'
const menu: CommandTable = {
  name: BKG_TOOL_CALLS,
  encoding: 'wrapped',
  guide,
  commands: commandNames.map(name => ({
    name,
    summary: definitions[name].summary,
    parameters: { kind: 'declared', value: parametersOf(name) },
    returns,
  })),
}

type Bound = Exclude<BackgroundArguments, { kind: 'help' }>
const LIST = `${BKG_TOOL_CALLS} list`

function backgroundFailure(failure: BackgroundFailure, args: Bound): CallFailure {
  switch (failure.kind) {
    case 'not-found':
      return {
        kind: 'closed',
        why: `no call ${failure.id} is in the background of this session`,
        instead: `${LIST} shows the short ids`,
      }
    case 'denied':
      return {
        kind: 'denied',
        why: 'this session may not use the calls in its background',
        change: null,
      }
    case 'unavailable':
      return {
        kind: 'fault',
        what: `the calls in the background could not be reached: ${failure.diagnostic}`,
        effect: args.kind === 'terminate' ? 'unknown' : 'none',
      }
    case 'unknown':
      return args.kind === 'terminate'
        ? { kind: 'unknown', what: `${args.id} was asked to stop`, look: LIST }
        : {
            kind: 'fault',
            what: 'the calls in the background gave no clear answer',
            effect: 'none',
          }
  }
}

function unreadable(
  { cause, reason }: Extract<BackgroundOutputView['output'], { kind: 'unreadable' }>,
  { id, after }: Extract<Bound, { kind: 'output' }>,
): CallFailure {
  switch (cause) {
    case 'position': {
      const takes = 'it is not a position that output gave; leave it out to read the latest'
      return { kind: 'invalid', problems: oneProblem('after', given(after), takes) }
    }
    case 'gone':
      return {
        kind: 'closed',
        why: `the output of ${id} is not kept any more`,
        instead: 'its outcome is in the system reminder that said it ended',
      }
    default:
      return {
        kind: 'fault',
        what: `the output of ${id} could not be read: ${reason}`,
        effect: 'none',
      }
  }
}

const STOP_TEXT = { requested: 'stop requested', accepted: 'stop accepted', proven: 'stopped' }

export function listLine(item: BackgroundCallItem): string {
  const stop =
    item.stop === null
      ? ''
      : `  [${STOP_TEXT[item.stop.progress]} by ${item.stop.by}${item.stop.reason === null ? '' : `: ${item.stop.reason}`}]`
  const last = item.lastLine === null ? '' : `  | ${item.lastLine}`
  const note = item.note === null ? '' : `\n    ${item.note}`
  return `${item.id}  ${item.status}  ${item.intent ?? '(no intent)'}  ${item.action}${stop}${last}${note}`
}

const COMING: ReadonlySet<BackgroundOutputView['status']> = new Set([
  'queued',
  'running',
  'stopping',
  'ended-pending',
])
const wakes = (what: string) =>
  `\nYou are woken when ${what} ends. With nothing else to do, end your turn.`

function nextOf(status: BackgroundOutputView['status']): string {
  if (status === 'ended')
    return '\nThe call ended; its outcome is in a system reminder. Do not call it again to get it.'
  return COMING.has(status) ? wakes('it') : ''
}

function listText(items: readonly BackgroundCallItem[]): string {
  if (items.length === 0) return 'No calls in the background.'
  const coming = items.some(item => COMING.has(item.status)) ? wakes('a call') : ''
  return `${items.map(listLine).join('\n')}${coming}`
}

function pagedOutputText(
  head: string,
  text: string,
  kind: 'open' | 'sealed',
  next: string,
  after: string,
  maxBytes: number,
): string {
  const tail = `\nnext: ${next} (${kind}; pass it as after to read only what is new)${after}`
  const full = `${head}\n${text}${tail}`
  if (utf8Length(full) <= maxBytes) return full
  const bodyBudget = maxBytes - utf8Length(`${head}\n`) - utf8Length(tail)
  return bodyBudget >= 64 ? `${head}\n${bounded(text, bodyBudget)}${tail}` : full
}

type Readable = Exclude<BackgroundOutputView['output'], { kind: 'unreadable' }>
function outputText(view: BackgroundOutputView, output: Readable, maxBytes: number): string {
  const head = `${view.id} ${view.status}`
  const after = nextOf(view.status)
  return output.kind === 'none'
    ? `${head}\nNo output body: the call has written no output that can be read.${after}`
    : pagedOutputText(head, output.text, output.kind, output.next, after, maxBytes)
}

function answered<T>(reply: BackgroundReply<T>, args: Bound): T {
  if ('failure' in reply) throw new ToolCallError(backgroundFailure(reply.failure, args))
  return reply.ok
}
const done = (command: string, said: string) => `done ${BKG_TOOL_CALLS} ${command}\n${said}`
const OUTPUT_PREFIX_BYTES = utf8Length(done('output', ''))

async function executeBound(
  args: Bound,
  calls: NonNullable<ReturnType<typeof backgroundCallsOf>>,
  maximum: number,
): Promise<string> {
  switch (args.kind) {
    case 'list':
      return done('list', listText(answered(await calls.list(), args)))
    case 'output': {
      const view = answered(await calls.output({ id: args.id, after: args.after }), args)
      const { output } = view
      if (output.kind === 'unreadable') throw new ToolCallError(unreadable(output, args))
      return done('output', outputText(view, output, Math.max(0, maximum - OUTPUT_PREFIX_BYTES)))
    }
    case 'terminate': {
      const stop = answered(await calls.terminate({ id: args.id, reason: args.reason }), args)
      return done(
        'terminate',
        stop.kind === 'ended'
          ? `${stop.id} already ended; nothing to stop.`
          : `${stop.id} stop requested. It has not stopped yet; its outcome arrives later as a system reminder that says you stopped it.`,
      )
    }
  }
}

const tooLarge = ({ kind }: Bound): CallFailure => ({
  kind: 'ungiven',
  why: 'it is larger than one result may be',
  read: kind === 'list' ? null : `${BKG_TOOL_CALLS} output and a later after`,
})

async function execute(
  args: BackgroundArguments,
  context: ToolExecutionContext,
  maximum: number,
): Promise<string> {
  if (args.kind === 'help')
    return `done ${BKG_TOOL_CALLS} help${args.name === undefined ? '' : ` ${args.name}`}\n${commandGuide(menu, args.name)}`
  const calls = backgroundCallsOf(context)
  if (calls === undefined)
    throw new ToolCallError(
      backgroundFailure({ kind: 'unavailable', diagnostic: 'this call has no session' }, args),
    )
  const text = await executeBound(args, calls, maximum)
  if (utf8Length(text) > maximum) throw new ToolCallError(tooLarge(args))
  return text
}

function operationOf(name: CommandName, maximum: number) {
  return defineToolOperation<
    BackgroundArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: parametersOf(name) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: parameterCodec(name),
      waits: [],
      executor: {
        execute: (args, _environment, context) => execute(args, context, maximum),
      },
      codec: {
        adoption: backgroundCallsAdoption,
        encode: (value: unknown) =>
          typeof value === 'string'
            ? succeed(new TextEncoder().encode(value))
            : fail({ reason: 'text-required' }),
        decode(bytes) {
          try {
            return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          } catch {
            return fail({ reason: 'invalid-utf8' })
          }
        },
      },
      output: {
        adoption: backgroundCallsAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && new TextEncoder().encode(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'unavailable: output exceeds resultMaxBytes' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })
}

export function createBackgroundCallsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const parsed = parseConstruction(construction, [
    {
      name: 'resultMaxBytes',
      kind: 'positive',
      required: true,
      description: 'Maximum complete UTF-8 output bytes.',
    },
  ])
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const maximum = parsed.ok.number('resultMaxBytes', 0)
  const commands: Record<
    string,
    { summary: string; operation: ToolOperation<null, ToolMessageContentBlock>; readOnly: boolean }
  > = {}
  for (const name of commandNames) {
    const operation = operationOf(name, maximum)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    const readOnly = name !== 'terminate'
    commands[name] = { summary: definitions[name].summary, operation: operation.ok, readOnly }
  }
  const author = defineCommandTool({
    implementation: {
      description:
        'List, read staged output from, and stop background tool calls of this Session (one started with run_in_background=true, or moved there by itself). Does not start background calls or track unmanaged OS processes.',
      backgroundAllowed: false,
      declarations: {
        adoption: backgroundCallsAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: 'wrapped',
    guide,
    gates: [{ id: 'invoke', title: '后台调用', default: 'auto' }],
    commands,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const backgroundCallsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: BKG_TOOL_CALLS,
    revision: '1',
    returns: 'Text answers for the model: the list, a part of one output, or a stop request.',
    changes: 'Four commands over the calls of the current Session in the background.',
  }),
  createAuthor: createBackgroundCallsAuthor,
}
