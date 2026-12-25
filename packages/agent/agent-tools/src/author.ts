import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable } from '@omne-harness/tool-contract'
import {
  ToolCallError,
  callFailureText,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  given,
  type CallFailure,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { changeParts, changeReturns, failedChange, type LoopsSaid } from './change.ts'
import { loopsOf, type BoundLoops, type LoopsFailure } from './port.ts'
import {
  BUILT_IN,
  loopsAdoption,
  loopsCommands,
  loopsContract,
  loopsParameterCodec,
  tree,
  type LoopsArguments,
  type LoopsCommandName,
} from './protocol.ts'

const ENCODING = 'wrapped' as const
const textBody = {
  kind: 'text',
  codec: describedAdoption({
    owner: '@omne-harness/agent-tools',
    name: 'utf8-text-body',
    revision: '1',
    encoding: 'UTF-8',
  }),
} as const
const stringSchema = describedAdoption({
  owner: '@omne-harness/agent-tools',
  name: 'string-output',
  revision: '1',
  schema: { type: 'string' },
})
const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: loopsAdoption,
    value: {
      identity: {
        id: stringSchema.name,
        revision: stringSchema.revision,
        digest: stringSchema.digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: loopsAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: textBody,
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const guide = `Loops shows the loop definitions this user can select and the one this session runs on, and changes it. A loop decides how a run goes on: what it asks the model and the tools, and when it ends. ${BUILT_IN} is the built-in loop. use takes effect from the next run of this session; the run under way keeps the loop it started with. clear drops the selection the same way: the next runs take the loop of the Agent definition. With OmneExtensions among your tools, publish a loop definition there first; without it, the person adds one.`
const menu: CommandTable = {
  name: 'Loops',
  encoding: ENCODING,
  guide,
  commands: loopsCommands.map(command => ({
    name: command.name,
    summary: command.summary,
    parameters: { kind: 'declared', value: loopsContract(command.name) },
    returns:
      command.name === 'use' || command.name === 'clear' ? changeReturns(returns.body) : returns,
  })),
}

function refusalOf(failure: LoopsFailure, name = ''): CallFailure {
  switch (failure.kind) {
    case 'refused':
      return failure.reason === 'disabled'
        ? {
            kind: 'needs',
            why: `the loop ${name} is disabled`,
            first:
              'if the person wants it, enable it with OmneExtensions among your tools, or ask them to enable it',
          }
        : {
            kind: 'invalid',
            problems: [
              {
                at: 'name',
                got: given(name),
                takes: 'there is no such loop for this user; Loops list gives them',
              },
            ],
          }
    case 'unfit':
      return {
        kind: 'closed',
        why: `the loop ${name} does not fit the Agent definition of this session: ${failure.missing}`,
        instead: 'select another; Loops list gives them',
      }
    case 'not-permitted':
      return {
        kind: 'denied',
        why: 'this session may not read or change its loop',
        change: null,
      }
    case 'unavailable':
      return {
        kind: 'fault',
        what: `the loops cannot be read now (${failure.diagnostic})`,
        effect: 'none',
      }
    case 'unknown':
      return { kind: 'unknown', what: 'the selection was changed', look: 'Loops current' }
  }
}
const refuse = (failure: LoopsFailure, name?: string): never => {
  throw new ToolCallError(refusalOf(failure, name))
}

type Run<K extends LoopsArguments['kind']> = (
  args: Extract<LoopsArguments, { kind: K }>,
  loops: BoundLoops,
) => Promise<string>
type Reads = Exclude<LoopsArguments['kind'], 'help' | Changes>
type Changes = 'use' | 'clear'
type Change<K extends Changes> = (
  args: Extract<LoopsArguments, { kind: K }>,
  loops: BoundLoops,
) => Promise<LoopsSaid>

const RUNS: { readonly [K in Reads]: Run<K> } = {
  async list(_args, loops) {
    const listed = await loops.list()
    if ('failure' in listed) return refuse(listed.failure)
    return `done Loops list loops=${String(listed.ok.length)}\n${JSON.stringify(listed.ok)}`
  },
  async show(args, loops) {
    const shown = await loops.show(args.name)
    if ('failure' in shown) return refuse(shown.failure, args.name)
    return `done Loops show name=${args.name}\n${JSON.stringify(shown.ok)}`
  },
  async current(_args, loops) {
    const now = await loops.current()
    if ('failure' in now) return refuse(now.failure)
    return `done Loops current loop=${now.ok ?? BUILT_IN}`
  },
}

/** A change that did not land still returns: a select_loop node tells its outcomes apart by the data, which a failed call has none of. */
const failedSaid = (
  command: Changes,
  failure: LoopsFailure,
  loop: string | null,
  told = refusalOf(failure, loop ?? undefined),
): LoopsSaid => ({
  text: callFailureText(`Loops ${command}`, told),
  data: failedChange(failure, loop),
})

const CHANGES: { readonly [K in Changes]: Change<K> } = {
  async use(args, loops) {
    const loop = args.name
    const used = await loops.use(loop)
    if ('failure' in used) return failedSaid('use', used.failure, loop)
    return used.ok === 'unchanged'
      ? {
          text: `done Loops use loop=${loop} changed=false\nThis session already runs on it.`,
          data: { outcome: 'unchanged', loop },
        }
      : {
          text: `done Loops use loop=${loop} changed=true\nThe next run of this session takes it; this run keeps the loop it started with.`,
          data: { outcome: 'selected', loop },
        }
  },
  async clear(_args, loops) {
    const cleared = await loops.clear()
    if ('failure' in cleared) return failedSaid('clear', cleared.failure, null)
    return cleared.ok === 'unchanged'
      ? {
          text: 'done Loops clear changed=false\nThis session has no selection.',
          data: { outcome: 'unchanged', loop: null },
        }
      : {
          text: 'done Loops clear changed=true\nThe next run of this session takes the loop of its Agent definition; this run keeps the loop it started with.',
          data: { outcome: 'cleared', loop: null },
        }
  },
}

const DETACHED = 'the loops are not attached to this call'
const NOT_SET_UP: CallFailure = {
  kind: 'closed',
  why: 'loops are not set up for this session',
  instead: 'go on without them, and tell the person',
}

async function execute(args: LoopsArguments, execution: ToolExecutionContext): Promise<string> {
  if (args.kind === 'help')
    return `done Loops help${args.name === undefined ? '' : ` ${args.name}`}\n${commandGuide(menu, args.name)}`
  const loops = loopsOf(execution)
  if (loops === undefined) throw new ToolCallError(NOT_SET_UP)
  if (args.kind === 'use' || args.kind === 'clear') throw new TypeError(`${args.kind} changes`)
  const run = RUNS[args.kind] as Run<typeof args.kind>
  return run(args as never, loops)
}

async function change(args: LoopsArguments, execution: ToolExecutionContext): Promise<LoopsSaid> {
  if (args.kind !== 'use' && args.kind !== 'clear') throw new TypeError(`${args.kind} reads`)
  const loop = args.kind === 'use' ? args.name : null
  const loops = loopsOf(execution)
  if (loops === undefined)
    return failedSaid(args.kind, { kind: 'unavailable', diagnostic: DETACHED }, loop, NOT_SET_UP)
  return (CHANGES[args.kind] as Change<typeof args.kind>)(args as never, loops)
}

const utf8 = (text: string) => new TextEncoder().encode(text)

function resultMaxBytesOf(construction: JsonValue): number | undefined {
  if (construction.kind !== 'object' || construction.entries.length !== 1) return undefined
  const [entry] = construction.entries
  if (entry?.key !== 'resultMaxBytes' || entry.value.kind !== 'number') return undefined
  const value = Number(entry.value.lexeme)
  return Number.isSafeInteger(value) && value >= 1024 ? value : undefined
}

type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>

function changingOf(command: Changes, maximum: number) {
  return defineToolOperation<LoopsArguments, LoopsSaid, null, ToolMessageContentBlock, Declared>({
    parameters: { kind: 'declared', value: loopsContract(command) },
    returns: changeReturns(returns.body),
    author: {
      kind: 'ordinary',
      parameters: loopsParameterCodec(command),
      waits: [],
      executor: {
        async execute(args, _environment, execution) {
          return change(args, execution)
        },
      },
      ...changeParts(maximum),
    },
  })
}

function operationOf(command: LoopsCommandName, maximum: number) {
  if (command === 'use' || command === 'clear') return changingOf(command, maximum)
  return defineToolOperation<
    LoopsArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: loopsContract(command) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: loopsParameterCodec(command),
      waits: [],
      executor: {
        async execute(args, _environment, execution) {
          return execute(args, execution)
        },
      },
      codec: {
        adoption: loopsAdoption,
        encode: (value: unknown) =>
          typeof value === 'string' ? succeed(utf8(value)) : fail({ reason: 'text-required' }),
        decode(bytes) {
          try {
            return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          } catch {
            return fail({ reason: 'invalid-utf8' })
          }
        },
      },
      output: {
        adoption: loopsAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && utf8(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'bounded-text-required' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })
}

export function createLoopsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const maximum = resultMaxBytesOf(construction)
  if (maximum === undefined)
    return fail({ field: 'construction', reason: 'Loops takes only resultMaxBytes, at least 1024' })
  const operations: Record<
    string,
    Readonly<{
      summary: string
      operation: ToolOperation<null, ToolMessageContentBlock>
      release: Readonly<{ gate: string }>
      readOnly: boolean
    }>
  > = {}
  for (const command of loopsCommands) {
    const operation = operationOf(command.name, maximum)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    // use and clear are the actions: a person can be asked before the loop changes and still let the reads through.
    const changes = command.name === 'use' || command.name === 'clear'
    operations[command.name] = {
      summary: command.summary,
      operation: operation.ok,
      release: { gate: changes ? 'select' : 'read' },
      readOnly: !changes,
    }
  }
  const author = defineCommandTool({
    implementation: {
      description:
        'See the loop definitions this user can select and the one this session runs on; select another for the next runs.',
      backgroundAllowed: false,
      declarations: {
        adoption: loopsAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    gates: [
      { id: 'read', title: '看环', default: 'auto' },
      { id: 'select', title: '选环', default: 'auto' },
    ],
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const loopsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/agent-tools',
    name: 'Loops',
    revision: '1',
    changes: 'help, list, show, current, use and clear over an attached port; bounded text.',
  }),
  createAuthor: createLoopsAuthor,
}
