import {
  LOOP_DEFINITION_CATALOG,
  loopGraphGuide,
  narrowLoopCatalog,
} from '@omne-harness/agent-contract'
import { TEXT_CEILING } from '@omne-harness/dispatch-contract'
import { dispatchReportWait } from '@omne-harness/dispatch-tool'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate } from '@omne-harness/tool-contract'
import {
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type ToolExecutor,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { constructionSchema, textParts, textReturns, type CommandEntry } from './author.ts'
import { dispatchingExecutor } from './dispatching.ts'
import { commandCodec, contractOf } from './protocol.ts'

/** The nodes a workflow has: no model, act or compact node, no point, no live call, no take that waits for a person, no call it does not wait for; a finish says its reply. */
export const WORKFLOW_NODE_CATALOG = narrowLoopCatalog(LOOP_DEFINITION_CATALOG, {
  kinds: [
    'take',
    'tool',
    'code',
    'runtime_context',
    'media',
    'chat',
    'decide',
    'generate',
    'agent',
    'finish',
    'fail',
  ],
  without: ['wait', 'detach'],
  required: { finish: ['reply'] },
})

const workflowAdoption = describedAdoption({
  owner: '@omne-harness/dispatch-tools',
  name: 'workflow-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; the session that runs the workflow comes from the call.',
})
const returns = textReturns(workflowAdoption)

export const workflowCommandNames = ['help', 'run'] as const
type WorkflowCommandName = (typeof workflowCommandNames)[number]

const shapes = {
  help: z.strictObject({ name: z.enum(workflowCommandNames).optional() }),
  run: z.strictObject({
    graph: z
      .record(z.string(), z.json())
      .describe('The graph: { start, vars?, nodes }. help tells how to write one.'),
    input: z
      .string()
      .min(1)
      .max(TEXT_CEILING)
      .describe('The one input of the run: what its take node takes.'),
  }),
} as const satisfies Record<WorkflowCommandName, z.ZodType>

export type WorkflowArguments = {
  [K in WorkflowCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[WorkflowCommandName]
type RunArguments = Extract<WorkflowArguments, { command: 'run' }>

const summaries: Readonly<Record<WorkflowCommandName, string>> = {
  help: 'Read command usage, how to write a graph and the nodes a workflow has.',
  run: 'Run a graph once in a session of its own, in the background. Nothing runs unless the whole graph checks; its outcome comes back later as a reminder.',
}

const ENCODING = 'wrapped' as const
const RUN_IN_BACKGROUND = { unless: [], start: 'launch' } as const
/** A workflow makes sessions below this one: at the deepest layer there is no room for it. */
const RUN_CONDITIONS = ['room-below'] as const
const GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看', default: 'auto' },
  { id: 'run', title: '发起工作流', default: 'auto' },
]

const guide = [
  ...loopGraphGuide(WORKFLOW_NODE_CATALOG),
  '',
  'run checks the whole graph before anything runs: against the nodes above, and whether every tool, agent definition and workflow it names is one this session can use now. If one place is wrong nothing runs, and the failure lists every place.',
  'The graph runs once, in a session of its own that nobody attends, under the agent definition of this session and with the permission mode it has now. The input of run is its one input: the take node takes it. The reply of the finish node is the outcome of the call; a run that fails says the node it stopped at.',
  'A graph with an agent node needs two layers of sessions below this one, any other graph one.',
  'run is in the background from the start: give it an intent that says what the workflow does, and do not poll. The outcome wakes you as a reminder.',
].join('\n')

const menu: CommandTable = {
  name: 'DynamicWorkflow',
  encoding: ENCODING,
  guide,
  commands: workflowCommandNames.map(name => ({
    name,
    summary: summaries[name],
    parameters: { kind: 'declared', value: contractOf(shapes[name]) },
    returns,
  })),
}

const RUN_CLOSED_RESULT =
  'The workflow is still running: this call stopped waiting, the run did not stop. Its outcome will come to this session later as a reminder.'

export const runExecutor = dispatchingExecutor<RunArguments>({
  command: 'DynamicWorkflow.run',
  closed: RUN_CLOSED_RESULT,
  request: ({ params }, call) => ({
    mode: 'workflow',
    graph: params.graph,
    instruction: params.input,
    call,
  }),
})

const helpExecutor = {
  async execute(args: WorkflowArguments) {
    if (args.command === 'run') throw new Error('run runs through its checkpoint executor')
    const { name } = args.params
    return `done DynamicWorkflow help${name === undefined ? '' : ` ${name}`}\n${commandGuide(menu, name)}`
  },
}

type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>

function operationOf(name: WorkflowCommandName, maximum: number) {
  const run = name === 'run'
  return defineToolOperation<WorkflowArguments, string, null, ToolMessageContentBlock, Declared>({
    parameters: { kind: 'declared', value: contractOf(shapes[name]) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: commandCodec<WorkflowArguments>(shapes[name], name, workflowAdoption),
      waits: run ? [dispatchReportWait] : [],
      executor: (run ? runExecutor : helpExecutor) as ToolExecutor<WorkflowArguments, string, null>,
      ...textParts(maximum, workflowAdoption),
    },
  })
}

export function createWorkflowAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({
      field: 'construction',
      reason: 'DynamicWorkflow takes only resultMaxBytes, at least 64',
    })
  const operations: Record<string, CommandEntry> = {}
  for (const name of workflowCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: summaries[name],
      operation: operation.ok,
      release: { gate: name === 'help' ? 'read' : 'run' },
      program: { kind: 'closed' },
      readOnly: name === 'help',
      ...(name === 'run' ? { background: RUN_IN_BACKGROUND, conditions: RUN_CONDITIONS } : {}),
    }
  }
  const author = defineCommandTool({
    gates: GATES,
    implementation: {
      description:
        'Run a graph of nodes once, in a session of its own, and get the reply it ends with.',
      backgroundAllowed: true,
      declarations: {
        adoption: workflowAdoption,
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

export const workflowToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/dispatch-tools',
    name: 'DynamicWorkflow',
    revision: '1',
    changes:
      'Commands over an attached dispatch port; run asks for a workflow and waits for its outcome on a checkpoint.',
  }),
  createAuthor: createWorkflowAuthor,
}
