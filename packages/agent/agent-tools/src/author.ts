import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable } from '@omne-harness/tool-contract'
import {
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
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

const guide = `Loops shows the loop definitions this user can select and the one this session runs on, and changes it. A loop decides how a run goes on: what it asks the model and the tools, and when it ends. ${BUILT_IN} is the built-in loop. use takes effect from the next run of this session; the run under way keeps the loop it started with. clear drops the selection the same way: the next runs take the loop of the Agent definition. A loop definition is published with OmneExtensions first. Failures are one line, <kind> reason=<why>: refused (no such loop, or it is disabled), not-permitted, unavailable (nothing changed; try later), unknown (a change was sent and whether it landed is not known; current tells).`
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

function failureText(failure: LoopsFailure, name?: string): string {
  switch (failure.kind) {
    case 'refused':
      return failure.reason === 'disabled'
        ? `refused reason=the loop definition ${name ?? ''} is disabled`
        : `refused reason=no loop definition named ${name ?? ''} for this user; list gives the ones there are`
    case 'unfit':
      return `refused reason=the loop ${name ?? ''} does not fit the Agent definition of this session: ${failure.missing}`
    case 'not-permitted':
      return 'not-permitted reason=this call cannot read or change the loop of its session'
    case 'unavailable':
      return `unavailable reason=${failure.diagnostic}`
    case 'unknown':
      return 'unknown reason=the change was sent and whether it landed is not known; current tells'
  }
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
    if ('failure' in listed) return failureText(listed.failure)
    return `done Loops list loops=${String(listed.ok.length)}\n${JSON.stringify(listed.ok)}`
  },
  async show(args, loops) {
    const shown = await loops.show(args.name)
    if ('failure' in shown) return failureText(shown.failure, args.name)
    return `done Loops show name=${args.name}\n${JSON.stringify(shown.ok)}`
  },
  async current(_args, loops) {
    const now = await loops.current()
    if ('failure' in now) return failureText(now.failure)
    return `done Loops current loop=${now.ok ?? BUILT_IN}`
  },
}

const failedSaid = (failure: LoopsFailure, loop: string | null): LoopsSaid => ({
  text: failureText(failure, loop ?? undefined),
  data: failedChange(failure, loop),
})

const CHANGES: { readonly [K in Changes]: Change<K> } = {
  async use(args, loops) {
    const loop = args.name
    const used = await loops.use(loop)
    if ('failure' in used) return failedSaid(used.failure, loop)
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
    if ('failure' in cleared) return failedSaid(cleared.failure, null)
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

async function execute(args: LoopsArguments, execution: ToolExecutionContext): Promise<string> {
  if (args.kind === 'help')
    return `done Loops help${args.name === undefined ? '' : ` ${args.name}`}\n${commandGuide(menu, args.name)}`
  const loops = loopsOf(execution)
  if (loops === undefined) return `unavailable reason=${DETACHED}`
  if (args.kind === 'use' || args.kind === 'clear') throw new TypeError(`${args.kind} changes`)
  const run = RUNS[args.kind] as Run<typeof args.kind>
  return run(args as never, loops)
}

async function change(args: LoopsArguments, execution: ToolExecutionContext): Promise<LoopsSaid> {
  if (args.kind !== 'use' && args.kind !== 'clear') throw new TypeError(`${args.kind} reads`)
  const loop = args.kind === 'use' ? args.name : null
  const loops = loopsOf(execution)
  if (loops === undefined) return failedSaid({ kind: 'unavailable', diagnostic: DETACHED }, loop)
  return (CHANGES[args.kind] as Change<typeof args.kind>)(args as never, loops)
}

const utf8 = (text: string) => new TextEncoder().encode(text)

/** A result past the bound is a failure that says so; it is never cut and passed off as whole. */
function bounded(text: string, maximum: number): string {
  const size = utf8(text).byteLength
  return size <= maximum
    ? text
    : `too-large reason=the result has ${String(size)} bytes, more than ${String(maximum)}`
}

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
          const said = await change(args, execution)
          return { ...said, text: bounded(said.text, maximum) }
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
          return bounded(await execute(args, execution), maximum)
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
