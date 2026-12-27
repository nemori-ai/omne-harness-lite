import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate, ToolReleaseDescriber } from '@omne-harness/tool-contract'
import {
  ToolCallError,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { conventionsOf } from './conventions-port.ts'
import { answerConvention, type Answer } from './declaring.ts'
import { resultMaxBytesOf, textResult, textReturns } from './text-results.ts'
import {
  workspaceAdoption,
  workspaceCommandNames,
  workspaceContract,
  workspaceParameterCodec,
  workspaceSummaries,
  type WorkspaceArguments,
  type WorkspaceCommandName,
} from './workspace-protocol.ts'

const NAME = 'Workspace'
const ENCODING = 'wrapped' as const
const GATES: readonly ToolGate[] = [
  { id: 'read', title: '看用法', default: 'auto' },
  { id: 'convention', title: '声明内容约定', default: 'ask' },
]
const returns = textReturns(workspaceAdoption)

const guide =
  'A convention says what a directory of a workspace holds and how it is written, such as obsidian-vault. It is one line in the workspace, so it goes with the files; a plugin interprets it, and until one is installed the directory opens as code does. The nearest declaration above a path counts for it. It gives nobody more to read or write. Declare one when the person says so or agrees.'

const menu: CommandTable = {
  name: NAME,
  encoding: ENCODING,
  guide,
  commands: workspaceCommandNames.map(name => ({
    name,
    summary: workspaceSummaries[name],
    parameters: { kind: 'declared', value: workspaceContract(name) },
    returns,
  })),
}

const NOT_SET_UP: Answer = fail({
  kind: 'closed',
  why: 'the workspaces are not set up for this session',
  instead: 'go on without it, and tell the person',
})

async function answered(
  args: WorkspaceArguments,
  execution: ToolExecutionContext,
): Promise<Answer> {
  if (args.command === 'help') {
    const { name } = args.params
    const about = name === undefined ? '' : ` ${name}`
    return succeed(`done ${NAME} help${about}\n${commandGuide(menu, name)}`)
  }
  const bound = conventionsOf(execution)
  return bound === undefined ? NOT_SET_UP : answerConvention(bound, args)
}

const describeDeclaring: ToolReleaseDescriber<WorkspaceArguments> = async ({ arguments: args }) => {
  if (args.command === 'help') throw new TypeError('help is not asked about')
  const { directory, into } = args.params
  return {
    rows: [
      { label: '目录', value: directory },
      args.command === 'convention set'
        ? { label: '声明成', value: args.params.convention }
        : { label: '要做的', value: '去掉它的声明' },
      ...(into === undefined
        ? []
        : [{ label: '写在', value: into === 'shared' ? '共享的一份' : '只在这台机器' }]),
    ],
  }
}

const operationOf = (name: WorkspaceCommandName, maximum: number) =>
  defineToolOperation<
    WorkspaceArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: workspaceContract(name) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: workspaceParameterCodec(name),
      waits: [],
      executor: {
        async execute(args, _environment, execution) {
          const answer = await answered(args, execution)
          if ('failure' in answer) throw new ToolCallError(answer.failure)
          return answer.ok
        },
      },
      ...textResult(workspaceAdoption, maximum),
      program: { kind: 'none' },
    },
    ...(name === 'help' ? {} : { describeRelease: describeDeclaring }),
  })

export function createWorkspaceAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const maximum = resultMaxBytesOf(construction)
  if (maximum === undefined)
    return fail({ field: 'construction', reason: `${NAME} takes only resultMaxBytes, at least 16` })
  const commands: Parameters<
    typeof defineCommandTool<null, ToolMessageContentBlock>
  >[0]['commands'] = {}
  for (const name of workspaceCommandNames) {
    const operation = operationOf(name, maximum)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    const isHelp = name === 'help'
    Object.assign(commands, {
      [name]: {
        summary: workspaceSummaries[name],
        operation: operation.ok,
        release: { gate: isHelp ? 'read' : 'convention' },
        readOnly: isHelp,
      },
    })
  }
  const author = defineCommandTool<null, ToolMessageContentBlock>({
    gates: GATES,
    implementation: {
      description:
        'Declare what a directory of the workspace is, such as an Obsidian vault, so that you and the app treat its files accordingly.',
      backgroundAllowed: false,
      declarations: {
        adoption: workspaceAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    commands,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const workspaceToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/workspace-tools',
    name: NAME,
    revision: '1',
    changes: 'Commands over the same declaring of conventions that people use.',
  }),
  createAuthor: createWorkspaceAuthor,
}
