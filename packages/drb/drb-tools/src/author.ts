import type { Actor, Asker, DrbId } from '@omne-harness/drb-contract'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate } from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  ToolCallError,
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
import { HANDLERS, wakeUsed, type Handler, type Reaching, type Ready } from './commands.ts'
import { drbSourceOf } from './port.ts'
import {
  drbAdoption,
  drbCommandNames,
  drbContract,
  drbParameterCodec,
  drbSummaries,
  tree,
  type DrbArguments,
  type DrbCommandName,
} from './protocol.ts'
import { describeClosing } from './release.ts'
import { SERVICES_THREW, silent, type Answer } from './results.ts'

/** Releasing and deleting are asked of a person at most: no setting lets them pass unasked. */
export const DRB_GATES: readonly ToolGate[] = [
  { id: 'release', title: '释放 DRB', default: 'ask', ceiling: 'ask' },
  { id: 'delete', title: '删除 DRB', default: 'ask', ceiling: 'ask' },
]
const GATED: Readonly<Partial<Record<DrbCommandName, string>>> = {
  release: 'release',
  delete: 'delete',
}
const READ_ONLY: ReadonlySet<DrbCommandName> = new Set([
  'show',
  'find',
  'history',
  'impact',
  'help',
])

const ENCODING = 'wrapped' as const
const encoder = new TextEncoder()
const utf8 = (text: string) => encoder.encode(text)

const guide = [
  'A DRB is what a user put together for one piece of work: members, each with a role, that point to resources. drb names one; without it a command means the DRB this session uses.',
  'With Files and Shell among your tools, work with them in every directory attached to this session, in another than the main one by absolute path: do is for members of other kinds, and for what those two cannot do in a directory; without them, do works in directories too. It names an operation as <member>.<operation>, a member by its id or its role name; inside a nested DRB, <member>/<member>.<operation>. show lists the operations of each member with their input. An operation with an effect outside takes a request: your own key for this one act, the same again to recall it.',
  'adjust takes the revision show gave. Without drb it needs none: it adds, removes, moves, or marks readonly what is attached to this session, and members are named as in do. What is for reading only stays so whatever you take away, attach or use: only the person lets it be written. release and delete take the basis impact gave; when the impact changed since, they change nothing and give the new basis.',
].join('\n\n')

const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: drbAdoption,
    value: {
      identity: {
        id: '@omne-harness/drb-tools/text',
        revision: '1',
        digest: describedAdoption({
          owner: '@omne-harness/drb-tools',
          name: 'text',
          revision: '1',
          schema: { type: 'string' },
        }).digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: drbAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: {
    kind: 'text',
    codec: describedAdoption({
      owner: '@omne-harness/drb-tools',
      name: 'utf8-text-body',
      revision: '1',
      encoding: 'UTF-8',
    }),
  },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const menu: CommandTable = {
  name: 'DRB',
  encoding: ENCODING,
  guide,
  commands: drbCommandNames.map(name => ({
    name,
    summary: drbSummaries[name],
    parameters: { kind: 'declared', value: drbContract(name) },
    returns,
  })),
}

const NOT_SET_UP: Answer = fail({
  kind: 'closed',
  why: 'DRBs are not set up for this session',
  instead: 'go on without them, and tell the person',
})
const NO_AGENT: Answer = fail({
  kind: 'denied',
  why: 'this call does not act for the agent of a session of this tenant',
  change: null,
})

async function readyOf(execution: Pick<ToolExecutionContext, 'signal'>): Promise<Ready | Answer> {
  const source = drbSourceOf(execution)
  if (source === undefined) return NOT_SET_UP
  const services = source.services()
  if (services === undefined) return silent(SERVICES_THREW)
  const caller = await (async () => source.caller())().catch(() => undefined)
  if (caller === undefined) return silent('which session this call acts for cannot be read now')
  if (caller.kind === 'denied') return NO_AGENT
  if (caller.kind === 'unavailable') return silent(caller.reason)
  const asker: Asker = { tenant: source.tenant, principal: source.principal }
  const by: Actor = { kind: 'agent', principal: caller.agent, consumer: caller.session }
  return { services, source, asker, by, session: caller.session }
}

const TAKES_MEMBERS: ReadonlySet<string | undefined> = new Set([
  undefined,
  'create',
  'adjust',
  'derive',
])

/** How a member of each kind is written here now: read at the call, since a Plugin can bring a kind. */
async function memberKinds(execution: Pick<ToolExecutionContext, 'signal'>): Promise<string> {
  const source = drbSourceOf(execution)
  const services = source?.services()
  if (source === undefined || services === undefined) return ''
  const asker: Asker = { tenant: source.tenant, principal: source.principal }
  const kinds = await services.manage.kinds(asker).catch(() => undefined)
  if (kinds?.kind !== 'done') return '\nMember kinds: cannot be read now.'
  const lines = kinds.value.map(each => `- ${each.kind} (${each.title}): ${each.reference}`)
  return `\nA member ref is {kind, identity, scope?}. Kinds here now:\n${lines.join('\n')}`
}

/** One call is one request to the DRB services: what they answer is the answer. */
export async function answerDrb(
  args: DrbArguments,
  execution: Pick<ToolExecutionContext, 'signal'>,
): Promise<Answer> {
  if (args.command === 'help') {
    const { name } = args.params
    const head = `done DRB help${name === undefined ? '' : ` ${name}`}\n${commandGuide(menu, name)}`
    return succeed(TAKES_MEMBERS.has(name) ? `${head}${await memberKinds(execution)}` : head)
  }
  const ready = await readyOf(execution)
  if (!('services' in ready)) return ready
  await wakeUsed(ready, args.command, (args.params as Readonly<{ drb?: DrbId }>).drb)
  const handler = HANDLERS[args.command] as Handler<Reaching>
  return handler(ready, args.params as never)
}

export const drbExecutor = {
  async execute(args: DrbArguments, _environment: null, context: ToolExecutionContext) {
    const answer = await answerDrb(args, context)
    if ('failure' in answer) throw new ToolCallError(answer.failure)
    return answer.ok
  },
}

/** One result too large to give: how large, how much one result holds, and how to ask for less. */
const tooLarge = (bytes: number, maximum: number) =>
  `the DRB result has ${String(bytes)} bytes; one result holds at most ${String(maximum)}. Ask for less: find and history take limit, and an operation of a member takes its own narrower input`

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

type Operation = ToolOperation<null, ToolMessageContentBlock>

function operationOf(name: DrbCommandName, maximum: number) {
  return defineToolOperation<
    DrbArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: drbContract(name) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: drbParameterCodec(name),
      waits: [],
      executor: drbExecutor,
      codec: {
        adoption: drbAdoption,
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
        adoption: drbAdoption,
        check: ({ value }: { value: unknown }) => {
          const bytes = typeof value === 'string' ? utf8(value).byteLength : -1
          return typeof value === 'string' && bytes <= maximum
            ? succeed(value)
            : fail({ reason: tooLarge(bytes, maximum) })
        },
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
    ...(GATED[name] === undefined ? {} : { describeRelease: describeClosing }),
  })
}

export function createDrbAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({ field: 'construction', reason: 'DRB takes only resultMaxBytes, at least 64' })
  const operations: Record<
    string,
    {
      summary: string
      operation: Operation
      release: Readonly<{ gate: string | null }>
      readOnly: boolean
    }
  > = {}
  for (const name of drbCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: drbSummaries[name],
      operation: operation.ok,
      release: { gate: GATED[name] ?? null },
      readOnly: READ_ONLY.has(name),
    }
  }
  const author = defineCommandTool({
    gates: DRB_GATES,
    implementation: {
      description:
        'Make, use, follow, hand over, and end a DRB: the resources a user grouped for one piece of work. Attach more workspaces to this session, or take them away. Operate on the members of an attached DRB through do.',
      backgroundAllowed: false,
      declarations: {
        adoption: drbAdoption,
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

export const drbToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/drb-tools',
    name: 'DRB',
    revision: '2',
    changes:
      'Commands over the attached DRB services; who acts and the session come from the call.',
  }),
  createAuthor: createDrbAuthor,
}
