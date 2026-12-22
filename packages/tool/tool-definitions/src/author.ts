import { textBody } from './returns.ts'
import type { Modality } from '@omne-harness/modality'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import {
  bindingKinds,
  environmentNeedAdoption,
  type BindingKind,
  type FacilityKey,
} from '@omne-harness/execution-environment-contract'
import {
  type CommandCallEncoding,
  type CommandTable,
  type ToolCommandRelease,
  type ToolGate,
  type ToolProgramAccess,
  type ToolReleaseDescriber,
  type ToolReleaseTargeter,
  type ToolResult,
  type ToolSettingsDeclaration,
} from '@omne-harness/tool-contract'
import {
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  type CheckpointedToolExecutor,
  type ToolExecutionContext,
  type ToolImplementation,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolWaitContract,
} from '@omne-harness/tool-contract/provider'
import {
  adoption,
  contract,
  parameterCodec,
  tree,
  type Arguments,
  type Command,
} from './protocol.ts'
import {
  checkpointedCommandOperation,
  commandOperation,
  commandReturns,
  programAccess,
  type Answer,
} from './program-side.ts'

export const ENCODING: CommandCallEncoding = 'wrapped'

/** The gates a command may be called under, and the argument that chooses among them; the first is asked when the argument is not there. */
export type GateChoice = Pick<
  Extract<ToolCommandRelease, { gates: readonly string[] }>,
  'gates' | 'select'
>

export type CommandGates = Readonly<{
  gates: readonly ToolGate[]
  of: Readonly<Record<string, string | null | GateChoice>>
}>

function releaseOf(gates: CommandGates, command: string, lands: boolean): ToolCommandRelease {
  const gate = gates.of[command]
  if (gate === undefined) throw new TypeError(`The command ${command} names no gate`)
  const under = typeof gate === 'object' && gate !== null ? gate : { gate }
  return lands ? { ...under, target: true } : under
}

/** A command whose result is blocks, not text: what it adds to the tool's modalities, and its body. */
export type StructuredCommand<E> = Readonly<{ modalities: readonly Modality[] }> &
  (
    | Readonly<{
        execute: (
          args: Arguments,
          environment: E,
          execution: ToolExecutionContext,
        ) => Promise<ToolResult<ToolMessageContentBlock>>
      }>
    | Readonly<{ pausing: PausingCommand<E, ToolResult<ToolMessageContentBlock>> }>
  )

export type AuthorOptions<E> = Readonly<{
  settings?: ToolSettingsDeclaration | null
  encoding?: CommandCallEncoding
  /** The isolation the place of a call must assert, by name, and the layers it may be on. */
  isolation?: readonly string[]
  layers?: readonly BindingKind[]
  /** What `help` answers instead of the usage of the commands. */
  help?: (args: Arguments, environment: E, execution: ToolExecutionContext) => Promise<string>
  gates?: CommandGates
  /** The commands whose result is blocks, by name; every other command returns text. */
  structured?: Readonly<Record<string, StructuredCommand<E>>>
  /** What a person reads before a command runs, by command name. */
  describe?: Readonly<Record<string, ToolReleaseDescriber<Arguments>>>
  target?: Readonly<Record<string, ToolReleaseTargeter<Arguments>>>
  /** The commands that pause on a person, by name, and what a call of them needs where it is made. */
  checkpointed?: Readonly<Record<string, CheckpointedCommand<E>>>
}>

export type CheckpointedCommand<E> = PausingCommand<E, string>

type PausingCommand<E, R> = Readonly<{
  executor: CheckpointedToolExecutor<Arguments, R, E>
  waits: readonly ToolWaitContract<unknown, 'ask' | 'resource'>[]
  conditions?: readonly string[]
}>

type ResultCodec = ReturnType<typeof createToolMessageResultCodec>

const blocksReturns = (codec: ResultCodec) =>
  ({
    kind: 'structured',
    value: { kind: 'tool-result', contract: codec.adoption },
    program: { kind: 'none' },
    body: textBody,
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  }) as const

type ReleaseReaders = Readonly<{
  describeRelease?: ToolReleaseDescriber<Arguments>
  releaseTarget?: ToolReleaseTargeter<Arguments>
}>

function structuredOperation<E>(
  command: Command,
  body: StructuredCommand<E>,
  codec: ResultCodec,
  readers: ReleaseReaders,
) {
  return defineToolOperation({
    parameters: { kind: 'declared', value: contract(command) },
    ...readers,
    returns: blocksReturns(codec),
    author: {
      kind: 'structured',
      parameters: parameterCodec(command),
      waits: 'pausing' in body ? body.pausing.waits : [],
      codec,
      output: {
        adoption,
        check: ({ value }: { value: unknown }) => {
          const encoded = codec.encode(value)
          return 'failure' in encoded ? encoded : codec.decode(encoded.ok)
        },
      },
      program: { kind: 'none' },
      executor: 'pausing' in body ? body.pausing.executor : { execute: body.execute },
    },
  })
}

type TableEntry<E> = {
  summary: string
  operation: ToolOperation<E, ToolMessageContentBlock>
  release?: ToolCommandRelease
  program?: ToolProgramAccess
  modalities?: readonly Modality[]
  readOnly?: boolean
  conditions?: readonly string[]
}

const menuEntry = (
  command: Command,
  declared: CommandTable['commands'][number]['returns'],
): CommandTable['commands'][number] => ({
  name: command.name,
  summary: command.summary,
  parameters: { kind: 'declared', value: contract(command) },
  returns: declared,
  ...(command.background === undefined ? {} : { background: command.background }),
  ...(command.program === undefined ? {} : { program: programAccess(command.program) }),
})

function tableEntry<E>(
  command: Command,
  operation: ToolOperation<E, ToolMessageContentBlock>,
  gates: CommandGates | undefined,
  modalities: readonly Modality[] | undefined,
  lands: boolean,
  conditions: readonly string[] | undefined,
): TableEntry<E> {
  return {
    summary: command.summary,
    operation,
    ...(command.background === undefined ? {} : { background: command.background }),
    ...(command.program === undefined ? {} : { program: programAccess(command.program) }),
    ...(gates === undefined ? {} : { release: releaseOf(gates, command.name, lands) }),
    ...(modalities === undefined || modalities.length === 0 ? {} : { modalities }),
    ...(command.readOnly === true ? { readOnly: true } : {}),
    ...(conditions === undefined ? {} : { conditions }),
  }
}

export function createAuthor<E>(
  name: string,
  purpose: string,
  commands: readonly Command[],
  facilities: readonly FacilityKey[],
  maximum: number,
  rules: string,
  execute: (
    command: string,
    args: Arguments,
    environment: E,
    execution: ToolExecutionContext,
  ) => Promise<string | Answer>,
  options: AuthorOptions<E> = {},
): ToolImplementation<E, ToolMessageContentBlock> {
  const { settings = null, gates, structured = {}, encoding = ENCODING, isolation = [] } = options
  const layers = options.layers ?? bindingKinds
  const codec = createToolMessageResultCodec(maximum)
  const menu: CommandTable = {
    name,
    encoding,
    guide: rules,
    commands: commands.map(command =>
      menuEntry(
        command,
        structured[command.name] === undefined
          ? commandReturns(`${name}.${command.name}`, adoption, command.program)
          : blocksReturns(codec),
      ),
    ),
  }
  const releaseReaders = (name: string): ReleaseReaders => ({
    ...(options.describe?.[name] === undefined ? {} : { describeRelease: options.describe[name] }),
    ...(options.target?.[name] === undefined ? {} : { releaseTarget: options.target[name] }),
  })
  const plain = (command: Command) =>
    commandOperation<Arguments, E>({
      entry: `${name}.${command.name}`,
      parameters: contract(command),
      arguments: parameterCodec(command),
      text: adoption,
      side: command.program,
      maximum,
      ...releaseReaders(command.name),
      async run(args, environment, execution) {
        if (command.name === 'help')
          return {
            text: (await options.help?.(args, environment, execution)) ?? help(menu, args),
          }
        const given = await execute(command.name, args, environment, execution)
        return typeof given === 'string' ? { text: given } : given
      },
    })
  const paused = (command: Command, pausing: CheckpointedCommand<E>) =>
    checkpointedCommandOperation<Arguments, E>({
      parameters: contract(command),
      arguments: parameterCodec(command),
      text: adoption,
      maximum,
      ...releaseReaders(command.name),
      executor: pausing.executor,
      waits: pausing.waits,
    })
  const table: Record<string, TableEntry<E>> = {}
  for (const command of commands) {
    const special = structured[command.name]
    const pausing = options.checkpointed?.[command.name]
    const operation =
      special !== undefined
        ? structuredOperation(command, special, codec, releaseReaders(command.name))
        : pausing !== undefined
          ? paused(command, pausing)
          : plain(command)
    if ('failure' in operation) throw new TypeError(JSON.stringify(operation.failure))
    const lands = options.target?.[command.name] !== undefined
    table[command.name] = tableEntry(
      command,
      operation.ok,
      gates,
      special?.modalities,
      lands,
      special !== undefined && 'pausing' in special
        ? special.pausing.conditions
        : pausing?.conditions,
    )
  }
  const result = defineCommandTool({
    implementation: {
      description: purpose,
      backgroundAllowed: commands.some(command => command.background !== undefined),
      declarations: {
        adoption,
        environment: {
          adoption: environmentNeedAdoption,
          value: tree({ facilities, isolation, layers }),
        },
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings,
      },
    },
    encoding,
    guide: rules,
    ...(gates === undefined ? {} : { gates: gates.gates }),
    commands: table,
  })
  if ('failure' in result) throw new TypeError(JSON.stringify(result.failure))
  return result.ok
}
function help(menu: CommandTable, args: Arguments): string {
  const name = args.optionalText('name')
  const done = `done ${menu.name} help${name === undefined ? '' : ` ${name}`}`
  return `${done}\n${commandGuide(menu, name)}`
}
