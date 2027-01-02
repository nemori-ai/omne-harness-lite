import {
  LOOP_DEFINITION_CATALOG,
  loopGraphGuide,
  loopNodeWays,
  narrowLoopCatalog,
  type LoopGraph,
  type WorkflowRules,
} from '@omne-harness/agent-contract'
import {
  REASONING_EFFORTS,
  TEXT_CEILING,
  dispatchIdSchema,
  inputShapeDefect,
  loopNameSchema,
  reportShapeDefect,
  type Dispatch,
  type DispatchId,
  type Outcome,
  type WithdrawRefusal,
} from '@omne-harness/dispatch-contract'
import { dispatchReportWait } from '@omne-harness/dispatch-tool'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate } from '@omne-harness/tool-contract'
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
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { constructionSchema, textParts, textReturns, type CommandEntry } from './author.ts'
import { dispatchingExecutor } from './dispatching.ts'
import { agentsOf } from './port.ts'
import { openParts, openReturns, saidExecutor, type Said } from './program.ts'
import { commandCodec, contractOf } from './protocol.ts'
import { reachFrom, takenBackNote, writing } from './results.ts'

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
    'embed',
    'rerank',
    'agent',
    'workflow',
    'finish',
    'fail',
  ],
  without: ['wait', 'detach'],
  required: { finish: ['reply'] },
})

/** A run that holds an input it did not take cannot finish, and the one input of a workflow is held from its start:
 * every finish the run can reach before a take is refused. */
export function workflowGraphDefects(graph: LoopGraph): readonly string[] {
  const reached = new Set([graph.start])
  const untaken: string[] = []
  for (const name of reached) {
    const node = graph.nodes[name]
    if (node === undefined) continue
    if (node.kind === 'call' && node.entry === 'take') continue
    if (node.kind === 'call' && node.entry === 'finish') untaken.push(name)
    for (const way of loopNodeWays(node)) reached.add(way.to)
  }
  return untaken.map(
    name =>
      `node ${name}: the run can reach this finish before it takes its input, and a run that holds an input it did not take cannot finish; take the input with a take node first`,
  )
}

export const WORKFLOW_DEFINITION_RULES: WorkflowRules = Object.freeze({
  catalog: WORKFLOW_NODE_CATALOG,
  graphDefects: workflowGraphDefects,
  shapeDefect: (shape, of) => (of === 'input' ? inputShapeDefect(shape) : reportShapeDefect(shape)),
})

const workflowAdoption = describedAdoption({
  owner: '@omne-harness/dispatch-tools',
  name: 'workflow-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; the session that runs the workflow comes from the call.',
})
const returns = textReturns(workflowAdoption)
const returnsOf = (name: WorkflowCommandName) =>
  name === 'run' ? openReturns('dispatch', returns.body) : returns

export const workflowCommandNames = ['help', 'run', 'stop'] as const
type WorkflowCommandName = (typeof workflowCommandNames)[number]

const shapes = {
  help: z.strictObject({ name: z.enum(workflowCommandNames).optional() }),
  run: z
    .strictObject({
      graph: z
        .record(z.string(), z.json())
        .optional()
        .describe('The graph: { start, vars?, nodes }. help tells how to write one.'),
      name: loopNameSchema
        .optional()
        .describe('The name of a published workflow definition, in place of a graph.'),
      input: z
        .string()
        .min(1)
        .max(TEXT_CEILING)
        .describe('The one input of the run: what its take node takes.'),
      models: z
        .record(
          z.string().min(1).max(200),
          z.strictObject({
            model: z.string().min(1).max(200).exactOptional(),
            effort: z.enum(REASONING_EFFORTS).exactOptional(),
          }),
        )
        .optional()
        .describe(
          'With name: the model and the effort of its steps, each by the name of its node (outer.inner inside a map), in place of what the author wrote.',
        ),
    })
    .refine(asked => (asked.graph === undefined) !== (asked.name === undefined), {
      message: 'give a graph or the name of a workflow definition, one of the two',
    })
    .refine(asked => asked.models === undefined || asked.name !== undefined, {
      path: ['models'],
      message: 'it goes with name; in a graph of your own write model and effort in the node',
    }),
  stop: z.strictObject({
    dispatch: dispatchIdSchema.describe('The dispatch of the workflow, as run answered it.'),
  }),
} as const satisfies Record<WorkflowCommandName, z.ZodType>

export type WorkflowArguments = {
  [K in WorkflowCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[WorkflowCommandName]
type RunArguments = Extract<WorkflowArguments, { command: 'run' }>

const summaries: Readonly<Record<WorkflowCommandName, string>> = {
  help: 'Read command usage, graph schema, and allowed workflow node kinds.',
  run: 'Run either a published workflow by name or an inline graph (pass one, not both) once in a background session with string input; outcome arrives later as a reminder.',
  stop: 'Cancel a workflow started by this session and withdraw active nodes.',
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
  'The graph runs once, in a session of its own that nobody attends, under the agent definition of this session and with the permission mode it has now. The input of run is its one input: the take node takes it, and the run cannot finish until it has, so run refuses a graph that can reach a finish before a take. The reply of the finish node is the outcome of the call; a run that fails says the node it stopped at.',
  'run takes a graph, or the name of a published workflow definition: then its graph is the one that runs, and the input is held to the shape the definition declares.',
  'You choose what each step runs on; no step follows the model of this session. In a graph of your own, write model and effort in each agent node, and model and reasoningEffort in each chat node: a cheap model for reading, extracting and sorting, a strong one for the step that judges. An agent node without a model runs on the default of its Agent definition. A published workflow runs on what its author wrote; models puts yours in its place, step by step.',
  'A graph with an agent node or a workflow node needs two layers of sessions below this one, any other graph one.',
  'run is in the background from the start: give it an intent that says what the workflow does, and do not poll. The outcome wakes you as a reminder.',
  'To stop a workflow, use stop with its dispatch, or, with BkgToolCalls among your tools, terminate on its call: either one stops it the same way. After stop, the outcome of the run call says it was interrupted, by whom, which nodes finished and which were stopped; it comes once every node has its end. After terminate the run call has ended and no outcome follows: stop with its dispatch reads the same facts.',
].join('\n')

const menu: CommandTable = {
  name: 'DynamicWorkflow',
  encoding: ENCODING,
  guide,
  commands: workflowCommandNames.map(name => ({
    name,
    summary: summaries[name],
    parameters: { kind: 'declared', value: contractOf(shapes[name]) },
    returns: returnsOf(name),
  })),
}

const RUN_CLOSED_RESULT =
  'The workflow stops with this call: its run is cancelled and every node still at work is withdrawn. No outcome follows this call. Once every node has its end, stop with its dispatch says who stopped it, which nodes finished and which were stopped.'

/** The outcome of a run is that of a dispatch: a workflow node reads its value, as an agent node does. */
export const runExecutor = saidExecutor(
  dispatchingExecutor<RunArguments>({
    command: 'DynamicWorkflow.run',
    closed: RUN_CLOSED_RESULT,
    request: ({ params: { graph, name, input, models } }, call) => {
      const asked = { mode: 'workflow' as const, instruction: input, call }
      return name === undefined
        ? { ...asked, graph: graph ?? null }
        : { ...asked, definition: name, ...(models === undefined ? {} : { models }) }
    },
  }),
)

const STOPPING =
  'The workflow was asked to stop: its run is cancelled and every node still at work is withdrawn. That it stopped is confirmed once every node has its end; its outcome then says which nodes finished and which were stopped.'

async function stopped(dispatch: DispatchId, context: ToolExecutionContext) {
  const called = { command: 'DynamicWorkflow.stop', params: { dispatch } } as const
  const ready = await reachFrom(agentsOf(context))
  if (!('reached' in ready)) return ready
  const { dispatching, context: as } = ready.reached
  const withdrawal = async (): Promise<Outcome<Dispatch, WithdrawRefusal | 'not-a-workflow'>> => {
    const known = await dispatching.show(as, dispatch)
    if (known.kind === 'done' && known.value.mode !== 'workflow')
      return { kind: 'refused', reason: 'not-a-workflow' } as const
    return dispatching.withdraw(as, dispatch)
  }
  return writing(called, withdrawal, (value, recalled) => ({
    dispatch: value.id,
    state: value.state,
    stop: value.stop,
    ...(value.interrupted === null ? {} : { interrupted: value.interrupted }),
    recalled,
    note: takenBackNote(value.stop, STOPPING),
  }))
}

const plainExecutor = {
  async execute(args: WorkflowArguments, _environment: null, context: ToolExecutionContext) {
    if (args.command === 'run') throw new Error('run runs through its checkpoint executor')
    if (args.command === 'help') {
      const { name } = args.params
      return `done DynamicWorkflow help${name === undefined ? '' : ` ${name}`}\n${commandGuide(menu, name)}`
    }
    const answer = await stopped(args.params.dispatch, context)
    if ('failure' in answer) throw new ToolCallError(answer.failure)
    return answer.ok
  },
}

type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>

function operationOf(name: WorkflowCommandName, maximum: number) {
  const parameters = { kind: 'declared', value: contractOf(shapes[name]) } as const
  const common = {
    kind: 'ordinary',
    parameters: commandCodec<WorkflowArguments>(shapes[name], name, workflowAdoption),
  } as const
  if (name === 'run')
    return defineToolOperation<WorkflowArguments, Said, null, ToolMessageContentBlock, Declared>({
      parameters,
      returns: returnsOf(name),
      author: {
        ...common,
        waits: [dispatchReportWait],
        executor: runExecutor as CheckpointedToolExecutor<WorkflowArguments, Said, null>,
        ...openParts('dispatch', maximum),
      },
    })
  return defineToolOperation<WorkflowArguments, string, null, ToolMessageContentBlock, Declared>({
    parameters,
    returns,
    author: {
      ...common,
      waits: [],
      executor: plainExecutor as ToolExecutor<WorkflowArguments, string, null>,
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
        'Run an inline workflow graph or a published workflow definition once in a background session and receive its final reply.',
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
