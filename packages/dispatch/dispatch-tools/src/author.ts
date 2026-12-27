import { dispatchReportWait } from '@omne-harness/dispatch-tool'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  CommandTable,
  ToolCommandBackground,
  ToolGate,
  ToolProgramAccess,
} from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  ToolCallError,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type CheckpointedToolExecutor,
  type ToolExecutionContext,
  type ToolExecutor,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { HANDLERS, type Handler, type Reaching } from './commands.ts'
import { dispatchExecutor } from './dispatching.ts'
import { agentsOf } from './port.ts'
import {
  isOpen,
  openParts,
  openReturns,
  programAccessOf,
  said,
  saidSegment,
  type Said,
} from './program.ts'
import {
  agentsAdoption,
  agentsCommandNames,
  agentsContract,
  agentsParameterCodec,
  agentsSummaries,
  tree,
  type AgentsArguments,
  type AgentsCommandName,
} from './protocol.ts'
import { reachFrom, type Answer } from './results.ts'

const AGENTS_GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看', default: 'auto' },
  { id: 'dispatch', title: '派发与撤回', default: 'auto' },
  { id: 'message', title: '给别的会话发消息', default: 'auto' },
  { id: 'report', title: '交回报告', default: 'auto' },
]
const AGENTS_GATE_OF: Readonly<Record<AgentsCommandName, string>> = {
  help: 'read',
  targets: 'read',
  show: 'read',
  list: 'read',
  dispatch: 'dispatch',
  withdraw: 'dispatch',
  message: 'message',
  report: 'report',
}

const ENCODING = 'wrapped' as const
/** Only a session that work was dispatched to has a report to hand back. */
const REPORT_CONDITIONS = ['dispatched'] as const
/** A dispatch never holds the caller's turn: every call of it starts in the background. */
const DISPATCH_IN_BACKGROUND = { unless: [], start: 'launch' } as const
const encoder = new TextEncoder()
const utf8 = (text: string) => encoder.encode(text)

const guide = [
  'dispatch hands one piece of work to another agent, which works in a session of its own. Write the instruction so that it stands alone: the other agent sees only what you write, except with spawn. See targets for the agent definitions and the modes each takes.',
  'delegate: the agent starts from your instruction alone. spawn: it starts from a copy of this conversation up to the message that makes this call, plus your instruction. The session it works in is unattended, so it cannot ask a person: what you were allowed to do and it will need, as to use an application, name in allow, each as a call you could make yourself. handoff: the work moves to a new main session that a person attends, and there is no report.',
  'Works that change files at the same time each get isolated: true, also when each changes files of its own, with a name that says what each does. Each agent then changes files in a copy of its own, and the system takes them into yours when it is done: you do not merge. What you may do unasked and that work needs, to change files and to run the check of the project, goes with it by itself: allow is for the rest. Works that only read, or that you do one after another, do without it. It keeps files apart and nothing else: services that run side by side still meet at the same ports and databases.',
  'dispatch runs in the background from the start: your turn goes on at once, so you can do other work or dispatch more. Give each dispatch an intent that says what that agent is doing: it names the work wherever the call is listed. When the report comes, it wakes you as a reminder that carries it. Do not poll and do not dispatch the same work again.',
  'With BkgToolCalls among your tools, its terminate only stops waiting for the report: the work goes on and the report still comes, as a reminder. To take the work back, use withdraw before its report. Use show to read a dispatch.',
  'message sends a note to the agent of another session. It is not a report and ends nothing. list gives the session identities, the ones every tool that takes a session uses.',
  'Every dispatch is a new piece of work, also when its words are the same. After a dispatch whose outcome is not known, look with list first. Give message an id when you may have to send it again: the same id is taken once.',
].join('\n\n')

/** What a command of this group returns: text, encoded under the protocol of its tool. */
export const textReturns = (protocol: typeof agentsAdoption) =>
  ({
    kind: 'ordinary',
    value: {
      kind: 'encoded-value',
      codec: protocol,
      value: {
        identity: {
          id: '@omne-harness/dispatch-tools/text',
          revision: '1',
          digest: describedAdoption({
            owner: '@omne-harness/dispatch-tools',
            name: 'text',
            revision: '1',
            schema: { type: 'string' },
          }).digest,
        },
        definition: {
          schema: tree({ type: 'string' }),
          vocabulary: protocol,
          descriptions: [],
        },
      },
    },
    program: { kind: 'none' },
    body: {
      kind: 'text',
      codec: describedAdoption({
        owner: '@omne-harness/dispatch-tools',
        name: 'utf8-text-body',
        revision: '1',
        encoding: 'UTF-8',
      }),
    },
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  }) as const
const returns = textReturns(agentsAdoption)

const returnsOf = (name: AgentsCommandName) =>
  isOpen(name) ? openReturns(name, returns.body) : returns

const menu: CommandTable = {
  name: 'Agents',
  encoding: ENCODING,
  guide,
  commands: agentsCommandNames.map(name => ({
    name,
    summary: agentsSummaries[name],
    parameters: { kind: 'declared', value: agentsContract(name) },
    returns: returnsOf(name),
  })),
}

type Plain = Exclude<AgentsArguments, { command: 'dispatch' }>

/** One call is one read or one write: what the domain answers is the answer. The dispatch command has its own two segments. */
export async function answerAgents(
  args: Plain,
  execution: Pick<ToolExecutionContext, 'signal'>,
): Promise<Answer> {
  if (args.command === 'help')
    return succeed(
      `done Agents help${args.params.name === undefined ? '' : ` ${args.params.name}`}\n${commandGuide(menu, args.params.name)}`,
    )
  const ready = await reachFrom(agentsOf(execution))
  if (!('reached' in ready)) return ready
  const handler = HANDLERS[args.command] as Handler<Reaching>
  return handler(ready.reached, args.params, ready.bound)
}

export const agentsExecutor = {
  async execute(args: AgentsArguments, _environment: null, context: ToolExecutionContext) {
    if (args.command === 'dispatch')
      throw new Error('dispatch runs through its checkpoint executor')
    const answer = await answerAgents(args, context)
    if ('failure' in answer) throw new ToolCallError(answer.failure)
    return isOpen(args.command) ? said(answer.ok) : answer.ok
  },
}

type DispatchArgs = Extract<AgentsArguments, { command: 'dispatch' }>

/** The dispatch command as it is open to programs: its outcome is also the value a program gets. */
const dispatchSaid: CheckpointedToolExecutor<DispatchArgs, Said, null> = {
  checkpoint: dispatchExecutor.checkpoint,
  initial: async (args, environment, context) =>
    saidSegment(await dispatchExecutor.initial(args, environment, context)),
  resume: async (input, environment, context) =>
    saidSegment(await dispatchExecutor.resume(input, environment, context)),
}

export const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

type Operation = ToolOperation<null, ToolMessageContentBlock>

export const textParts = (maximum: number, protocol = agentsAdoption) => ({
  codec: {
    adoption: protocol,
    encode: (value: unknown) =>
      typeof value === 'string' ? succeed(utf8(value)) : fail({ reason: 'text-required' }),
    decode(bytes: Uint8Array) {
      try {
        return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      } catch {
        return fail({ reason: 'invalid-utf8' })
      }
    },
  },
  output: {
    adoption: protocol,
    check: ({ value }: { value: unknown }) =>
      typeof value === 'string' && utf8(value).byteLength <= maximum
        ? succeed(value)
        : fail({ reason: 'the result exceeds resultMaxBytes' }),
  },
  renderer: { render: (value: string) => succeed(value) },
  program: { kind: 'none' } as const,
})

function operationOf(name: AgentsCommandName, maximum: number) {
  const waits = name === 'dispatch'
  const common = {
    kind: 'ordinary',
    parameters: agentsParameterCodec(name),
    waits: waits ? [dispatchReportWait] : [],
  } as const
  const parameters = { kind: 'declared', value: agentsContract(name) } as const
  if (isOpen(name))
    return defineToolOperation<AgentsArguments, Said, null, ToolMessageContentBlock, Declared>({
      parameters,
      returns: returnsOf(name),
      author: {
        ...common,
        executor: (waits ? dispatchSaid : agentsExecutor) as ToolExecutor<
          AgentsArguments,
          Said,
          null
        >,
        ...openParts(name, maximum),
      },
    })
  return defineToolOperation<AgentsArguments, string, null, ToolMessageContentBlock, Declared>({
    parameters,
    returns,
    author: {
      ...common,
      executor: agentsExecutor as ToolExecutor<AgentsArguments, string, null>,
      ...textParts(maximum),
    },
  })
}

type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>

export type CommandEntry = Readonly<{
  summary: string
  operation: Operation
  release: Readonly<{ gate: string }>
  conditions?: readonly string[]
  background?: ToolCommandBackground
  program: ToolProgramAccess
  readOnly: boolean
}>

export function createAgentsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({ field: 'construction', reason: 'Agents takes only resultMaxBytes, at least 64' })
  const operations: Record<string, CommandEntry> = {}
  for (const name of agentsCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: agentsSummaries[name],
      operation: operation.ok,
      release: { gate: AGENTS_GATE_OF[name] },
      program: programAccessOf(name),
      readOnly: AGENTS_GATE_OF[name] === 'read',
      ...(name === 'report' ? { conditions: REPORT_CONDITIONS } : {}),
      ...(name === 'dispatch' ? { background: DISPATCH_IN_BACKGROUND } : {}),
    }
  }
  const author = defineCommandTool({
    gates: AGENTS_GATES,
    implementation: {
      description:
        'Hand work to another agent and get its report, hand work over for good, message the agent of another session, and see how your dispatches stand.',
      backgroundAllowed: true,
      declarations: {
        adoption: agentsAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const agentsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/dispatch-tools',
    name: 'Agents',
    revision: '1',
    changes:
      'Commands over an attached dispatch port; the session and the call reference come from the call; dispatch waits for its report on a checkpoint.',
  }),
  createAuthor: createAgentsAuthor,
}
