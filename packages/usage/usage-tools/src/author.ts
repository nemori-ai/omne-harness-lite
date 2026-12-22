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
import { usageOf, type BoundUsage, type UsageToolFailure, type UsageToolRead } from './port.ts'
import {
  tree,
  usageAdoption,
  usageCommands,
  usageContract,
  usageParameterCodec,
  type UsageArguments,
  type UsageCommandName,
} from './protocol.ts'

const ENCODING = 'wrapped' as const
const textBody = {
  kind: 'text',
  codec: describedAdoption({
    owner: '@omne-harness/usage-tools',
    name: 'utf8-text-body',
    revision: '1',
    encoding: 'UTF-8',
  }),
} as const
const stringSchema = describedAdoption({
  owner: '@omne-harness/usage-tools',
  name: 'string-output',
  revision: '1',
  schema: { type: 'string' },
})
const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: usageAdoption,
    value: {
      identity: {
        id: stringSchema.name,
        revision: stringSchema.revision,
        digest: stringSchema.digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: usageAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: textBody,
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const guide =
  'Usage reads what a session used and what it cost: its model requests and tool calls, summed (query) or one by one (records). It changes nothing. Without session it reads the session this call runs in. The usage of a session covers the sessions it dispatched (Agents, DynamicWorkflow), at any depth: group_by session splits it by session. The session it was handed from is another session; find it with Sessions (show gives handed_from) and read it. A sum holds the known amounts only: unknown counts the units whose amount is not known, and cost is kept apart by unit and never converted. Where a producer estimated a cost it does not know, from published prices and without discounts, cost.estimated counts those units and each cost sum gives their estimate as estimated, apart from known; a record carries its estimate as estimate. coverage names the sources that answered and counts the units with no known cost. Results are numbers and ids: no request, reply or argument is in them. Failures are one line, <kind> reason=<why>: not-found (no such session for this user), invalid, too-large (give a shorter range or a coarser bucket), unavailable (a source of usage cannot answer now; it does not mean nothing was used).'
const menu: CommandTable = {
  name: 'Usage',
  encoding: ENCODING,
  guide,
  commands: usageCommands.map(command => ({
    name: command.name,
    summary: command.summary,
    parameters: { kind: 'declared', value: usageContract(command.name) },
    returns,
  })),
}

function failureText(failure: UsageToolFailure, session: string | null): string {
  switch (failure.kind) {
    case 'not-found':
      return `not-found reason=no session ${session ?? 'of this call'} for this user`
    case 'denied':
      return 'denied reason=reading usage is not allowed for this call'
    case 'invalid':
      return `invalid reason=${failure.field}: ${failure.reason}`
    case 'too-large':
      return `too-large reason=the read passes the limit of ${failure.limit}; give a shorter range or a coarser bucket`
    case 'unavailable':
      return `unavailable reason=${failure.diagnostic}`
  }
}

const readOf = ({ session, from, to }: UsageToolRead) => `session=${session} from=${from} to=${to}`

type Read<K extends UsageArguments['kind']> = (
  args: Extract<UsageArguments, { kind: K }>,
  usage: BoundUsage,
) => Promise<string>

/** One reader per command; each says its failure in one line and its answer in a head line and JSON. */
const READS: { readonly [K in Exclude<UsageArguments['kind'], 'help'>]: Read<K> } = {
  async query(args, usage) {
    const answer = await usage.query(args.input)
    if ('failure' in answer) return failureText(answer.failure, args.input.session)
    return `done Usage query ${readOf(answer.ok)}\n${JSON.stringify(answer.ok.result)}`
  },
  async records(args, usage) {
    const answer = await usage.records(args.input)
    if ('failure' in answer) return failureText(answer.failure, args.input.session)
    const { entries, next } = answer.ok.page
    return `done Usage records ${readOf(answer.ok)} entries=${String(entries.length)} next=${next ?? 'none'}\n${JSON.stringify(entries)}`
  },
}

async function execute(args: UsageArguments, execution: ToolExecutionContext): Promise<string> {
  if (args.kind === 'help')
    return `done Usage help${args.name === undefined ? '' : ` ${args.name}`}\n${commandGuide(menu, args.name)}`
  const usage = usageOf(execution)
  if (usage === undefined) return 'unavailable reason=the usage reads are not attached to this call'
  const read = READS[args.kind] as Read<typeof args.kind>
  return read(args as never, usage)
}

const utf8 = (text: string) => new TextEncoder().encode(text)

/** A result past the bound is a failure that says so; it is never cut and passed off as whole. */
function bounded(text: string, maximum: number): string {
  if (utf8(text).byteLength <= maximum) return text
  const failure = `too-large reason=the result has ${String(utf8(text).byteLength)} bytes, more than ${String(maximum)}; ask for a shorter range, a coarser bucket or fewer records`
  return utf8(failure).byteLength <= maximum ? failure : 'too-large'
}

function resultMaxBytesOf(construction: JsonValue): number | undefined {
  if (construction.kind !== 'object' || construction.entries.length !== 1) return undefined
  const [entry] = construction.entries
  if (entry?.key !== 'resultMaxBytes' || entry.value.kind !== 'number') return undefined
  const value = Number(entry.value.lexeme)
  return Number.isSafeInteger(value) && value >= 1024 ? value : undefined
}

function operationOf(name: UsageCommandName, maximum: number) {
  return defineToolOperation<
    UsageArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: usageContract(name) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: usageParameterCodec(name),
      waits: [],
      executor: {
        async execute(args, _environment, execution) {
          return bounded(await execute(args, execution), maximum)
        },
      },
      codec: {
        adoption: usageAdoption,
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
        adoption: usageAdoption,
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

export function createUsageAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const maximum = resultMaxBytesOf(construction)
  if (maximum === undefined)
    return fail({
      field: 'construction',
      reason: 'Usage takes only resultMaxBytes, at least 1024',
    })
  const operations: Record<
    string,
    { summary: string; operation: ToolOperation<null, ToolMessageContentBlock>; readOnly: boolean }
  > = {}
  for (const command of usageCommands) {
    const operation = operationOf(command.name, maximum)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[command.name] = {
      summary: command.summary,
      operation: operation.ok,
      readOnly: true,
    }
  }
  const author = defineCommandTool({
    implementation: {
      description:
        'Read what a session used and cost: its model requests and tool calls, summed or one by one. Read-only; numbers and ids only.',
      backgroundAllowed: false,
      declarations: {
        adoption: usageAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    gates: [{ id: 'invoke', title: '读用量', default: 'auto' }],
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const usageToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/usage-tools',
    name: 'Usage',
    revision: '1',
    changes: 'help, query and records over an attached read port; bounded text.',
  }),
  createAuthor: createUsageAuthor,
}
