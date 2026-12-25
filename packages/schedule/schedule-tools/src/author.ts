import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  CommandTable,
  ToolCommandRelease,
  ToolGate,
  ToolProgramAccess,
} from '@omne-harness/tool-contract'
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
import { read, submit, writeRequestOf, type ReadArguments, type WriteArguments } from './calls.ts'
import { programAccessOf, programOf, returnsOf } from './program.ts'
import { NO_DEFAULTS } from './describe.ts'
import { schedulesOf, type BoundSchedules, type ScheduleFaces } from './port.ts'
import {
  ACTIVATION_KIND,
  activationCommands,
  activationSchema,
  describeActivation,
} from './describe.ts'
import {
  schedulesAdoption,
  schedulesCommandNames,
  schedulesContract,
  schedulesParameterCodec,
  schedulesSummaries,
  tree,
  type SchedulesArguments,
  type SchedulesCommandName,
} from './protocol.ts'
import { unreadFailure } from './refusals.ts'
import { answeredOrThrown, notSetUp, notTheOwner, silent, written, type Answer } from './text.ts'

const SCHEDULES_GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看', default: 'auto' },
  { id: 'draft', title: '起草', default: 'auto' },
  { id: 'activate', title: '让安排生效', default: 'auto' },
]
const SCHEDULES_GATE_OF: Readonly<Record<SchedulesCommandName, string>> = {
  help: 'read',
  preview: 'read',
  list: 'read',
  show: 'read',
  history: 'read',
  recover: 'read',
  features: 'read',
  draft: 'draft',
  revise: 'draft',
  discard: 'draft',
  create: 'activate',
  update: 'activate',
  replace: 'activate',
  promote: 'activate',
  pause: 'activate',
  resume: 'activate',
  stop: 'activate',
  subscribe: 'activate',
}

const ENCODING = 'wrapped' as const
const encoder = new TextEncoder()
const utf8 = (text: string) => encoder.encode(text)

const guide = [
  'A definition has label, recurrence, limits and purpose. It always follows the user time zone and calendar; you cannot pick a calendar. Preview a definition before you create it.',
  'create makes a schedule that takes effect now. draft saves one that does not run until promote; use it when the owner should look first.',
  'A purpose of kind execution carries work; its misfire is null unless the recurrence is once. Agent work is {kind: "agent", instruction, session}. instruction is a goal body: purpose, criteria whose evidence a tool can produce (not a person), exits. The judge reads only that evidence: for a thing the run is to say in the session, write evidence {kind: "activity"}, which is the tool calls of the run and its last reply. A whole one: {purpose: "Write the brief of the day", criteria: [{statement: "The last reply is the brief of the day", evidence: {kind: "activity"}}]}; a criterion has statement and evidence and nothing else. session is {mode: "existing", sessionRef}, where sessionRef "current" is this session, or {mode: "new"}, which takes the Agent definition, modes and workspace of this session for what it leaves out. Each Job succeeds only when that goal is achieved; a session that is busy or has a goal in progress blocks the Job.',
  'To have each Job report back to this session (a timed handoff), write in the agent work returnTo {kind: "external", targetRef: "current"} with session {mode: "new"}: each Job runs in a new child session, and when it ends its report comes back here as a notice. resultPolicy left out is the default: published in the session of the Job, silent, not archived. Write only what differs from it: resultPolicy {archive: {kind: "provider", providerRef: "drb", targetRef: "<drb>:<member>.keep:<file name>"}} keeps each period as a version in a workspace member of a DRB. It is carried out after a Job succeeds, from its last reply: a criterion that asks for the archive can never be met. In a schedule you make, its owner confirms that archive once on the schedule; until then each period waits and the answer says so.',
  'Every change to a saved schedule takes the revision you last read with show or list; a stale one changes nothing, and the answer says which revision stands.',
  'features lists the system features the owner can subscribe to. subscribe {feature, parameters} makes one schedule for it; a parameter left out takes its default, and a second subscription to the same feature is refused. subscribe {schedule, revision, parameters} changes the parameters of that subscription for the times not yet accepted. stop ends a subscription.',
  'Every write is a new one, also when its words are the same: when it is not known whether one happened, call recover with the operation it names, and do not send it again.',
].join('\n\n')

export const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: schedulesAdoption,
    value: {
      identity: {
        id: '@omne-harness/schedule-tools/text',
        revision: '1',
        digest: describedAdoption({
          owner: '@omne-harness/schedule-tools',
          name: 'text',
          revision: '1',
          schema: { type: 'string' },
        }).digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: schedulesAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: {
    kind: 'text',
    codec: describedAdoption({
      owner: '@omne-harness/schedule-tools',
      name: 'utf8-text-body',
      revision: '1',
      encoding: 'UTF-8',
    }),
  },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const menu: CommandTable = {
  name: 'Schedules',
  encoding: ENCODING,
  guide,
  commands: schedulesCommandNames.map(name => ({
    name,
    summary: schedulesSummaries[name],
    parameters: { kind: 'declared', value: schedulesContract(name) },
    returns: returnsOf('Schedules', name, returns),
  })),
}

const WRITES = new Set([
  'create',
  'draft',
  'update',
  'revise',
  'replace',
  'promote',
  'pause',
  'resume',
  'stop',
  'discard',
  'subscribe',
])
const isWrite = (args: SchedulesArguments): args is WriteArguments => WRITES.has(args.command)

async function reach(
  execution: ToolExecutionContext,
): Promise<Readonly<{ bound: BoundSchedules; faces: ScheduleFaces }> | Answer> {
  const bound = schedulesOf(execution)
  if (bound === undefined) return notSetUp('Schedules')
  const faces = await bound.faces()
  if ('kind' in faces)
    return faces.reason === 'forbidden' ? notTheOwner('Schedules') : silent('Schedules')
  return { bound, faces }
}

/** One call is one read or one write: whatever the domain answers is the result. */
async function execute(args: SchedulesArguments, execution: ToolExecutionContext): Promise<Answer> {
  if (args.command === 'help')
    return succeed(
      `done Schedules help${args.params.name === undefined ? '' : ` ${args.params.name}`}\n${commandGuide(menu, args.params.name)}`,
    )
  const reached = await reach(execution)
  if (!('faces' in reached)) return reached
  const { bound, faces } = reached
  if (!isWrite(args))
    return read(faces, args as ReadArguments, bound.now()).catch(() => silent('Schedules'))
  const carries = 'definition' in args.params
  const defaults = carries ? await faces.defaults() : NO_DEFAULTS
  const meta = { operationKey: bound.operationKey('initial') }
  const request = writeRequestOf(args, meta, defaults)
  if ('unread' in request) return fail(unreadFailure(request.unread))
  const { command, params } = args
  return submit(faces, request).then(
    result => written({ tool: 'Schedules', command, params }, result),
    () => fail({ kind: 'unknown', what: 'the write happened', look: 'Schedules list' }),
  )
}

export const schedulesExecutor = {
  execute: (args: SchedulesArguments, _environment: null, context: ToolExecutionContext) =>
    answeredOrThrown(execute(args, context)),
}

/** A text result: UTF-8 bytes, checked against the tool's resultMaxBytes. */
export function textResult(tool: string, maximum: number) {
  return {
    codec: {
      adoption: schedulesAdoption,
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
      adoption: schedulesAdoption,
      check: ({ value }: { value: unknown }) =>
        typeof value === 'string' && utf8(value).byteLength <= maximum
          ? succeed(value)
          : fail({ reason: `the ${tool} result exceeds resultMaxBytes` }),
    },
    renderer: { render: (value: string) => succeed(value) },
    program: { kind: 'none' as const },
  }
}

export function resultMaxBytesOf(construction: JsonValue): number | undefined {
  if (construction.kind !== 'object' || construction.entries.length !== 1) return undefined
  const [entry] = construction.entries
  if (entry?.key !== 'resultMaxBytes' || entry.value.kind !== 'number') return undefined
  const value = Number(entry.value.lexeme)
  return Number.isSafeInteger(value) && value >= 64 ? value : undefined
}

export function createSchedulesAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const maximum = resultMaxBytesOf(construction)
  if (maximum === undefined)
    return fail({
      field: 'construction',
      reason: 'Schedules takes only resultMaxBytes, at least 64',
    })
  const operations: Record<
    string,
    {
      summary: string
      operation: ToolOperation<null, ToolMessageContentBlock>
      release: ToolCommandRelease
      program: ToolProgramAccess
      readOnly: boolean
    }
  > = {}
  for (const name of schedulesCommandNames) {
    const activates = (activationCommands as readonly string[]).includes(name)
    const operation = defineToolOperation<
      SchedulesArguments,
      string,
      null,
      ToolMessageContentBlock,
      Extract<ToolOperationParameters, { kind: 'declared' }>
    >({
      parameters: { kind: 'declared', value: schedulesContract(name) },
      returns: returnsOf('Schedules', name, returns),
      ...(activates ? { describeRelease: describeActivation as never } : {}),
      author: {
        kind: 'ordinary',
        parameters: schedulesParameterCodec(name),
        waits: [],
        executor: schedulesExecutor,
        ...textResult('Schedules', maximum),
        program: programOf('Schedules', name),
      },
    })
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: schedulesSummaries[name],
      operation: operation.ok,
      release: activates
        ? {
            gate: SCHEDULES_GATE_OF[name],
            detail: { kind: ACTIVATION_KIND, schema: activationSchema },
          }
        : { gate: SCHEDULES_GATE_OF[name] },
      program: programAccessOf('Schedules', name),
      readOnly: SCHEDULES_GATE_OF[name] === 'read',
    }
  }
  const author = defineCommandTool({
    gates: SCHEDULES_GATES,
    implementation: {
      description:
        'Create, change, preview, and read owner schedules that fire at future times or on a recurrence rule under the owner timezone and calendar.',
      backgroundAllowed: false,
      declarations: {
        adoption: schedulesAdoption,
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

export const schedulesToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/schedule-tools',
    name: 'Schedules',
    revision: '3',
    changes: 'Commands over an attached schedules port; one call is one read or one write.',
  }),
  createAuthor: createSchedulesAuthor,
}
