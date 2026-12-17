import type { JsonValue } from '@omne-harness/json-text'
import { fail } from '@omne-harness/operation-result'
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
import { resultMaxBytesOf, returns, textResult } from './author.ts'
import { runJobs } from './jobs-calls.ts'
import {
  jobsAdoption,
  jobsCommandNames,
  jobsContract,
  jobsParameterCodec,
  jobsSummaries,
  type JobsArguments,
  type JobsCommandName,
} from './jobs-protocol.ts'
import { jobsOf } from './port.ts'
import { programAccessOf, programOf, returnsOf } from './program.ts'
import { answeredOrFailed } from './text.ts'

const GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看', default: 'auto' },
  { id: 'start', title: '发起', default: 'auto' },
  { id: 'cancel', title: '取消', default: 'auto' },
]
const GATE_OF: Readonly<Record<JobsCommandName, string>> = {
  help: 'read',
  list: 'read',
  show: 'read',
  start: 'start',
  cancel: 'cancel',
}

const ENCODING = 'wrapped' as const
const guide = [
  'A Job is one run: a schedule makes one at each time it accepts, and start makes one outside any schedule. list shows the runs of one schedule, or of all, newest first; a missed stretch is one row with how many times were missed and why.',
  'start makes one Job now from work: agent work {kind: "agent", instruction, session, returnTo?, resultPolicy?} or program work {kind: "program", programRef, input}. instruction is a goal body {purpose, criteria: [{statement, evidence}]} where each criterion has only statement and evidence (for session output, evidence {kind: "activity"}). session is {mode: "existing", sessionRef} ("current" is this session) or {mode: "new"} (inheriting this session\'s Agent definition, modes and workspace for omitted fields). For report-back to this session, set returnTo {kind: "external", targetRef: "current"} with session {mode: "new"}. resultPolicy defaults to silent, published in the Job session, unarchived; pass only overrides such as {archive: {kind: "provider", providerRef: "drb", targetRef: "<drb>:<member>.keep:<file>"}}. show without job lists the Jobs this session carries out or carried out; where.account.since is the position to pass as after to Sessions read. cancel stops a Job: unstarted never starts, running is asked to stop and ends cancelled.',
  'A write that answers unknown may or may not have happened: read with show or list; do not send it again.',
  'Failures are one line, <kind> reason=<why> code=<code>: not_found, conflict, invalid, unavailable.',
].join('\n\n')

const menu: CommandTable = {
  name: 'Jobs',
  encoding: ENCODING,
  guide,
  commands: jobsCommandNames.map(name => ({
    name,
    summary: jobsSummaries[name],
    parameters: { kind: 'declared', value: jobsContract(name) },
    returns: returnsOf('Jobs', name, returns),
  })),
}

async function execute(args: JobsArguments, execution: ToolExecutionContext): Promise<string> {
  if (args.command === 'help')
    return `done Jobs help${args.params.name === undefined ? '' : ` ${args.params.name}`}\n${commandGuide(menu, args.params.name)}`
  const bound = jobsOf(execution)
  if (bound === undefined)
    return 'unavailable reason=the Job services are not attached to this call'
  const faces = await bound.faces()
  if ('kind' in faces)
    return faces.reason === 'forbidden'
      ? 'not_found reason=the call does not act for the owner of these Jobs'
      : 'unavailable reason=the Job services are not available'
  return runJobs(args, faces, bound)
}

export const jobsExecutor = {
  execute: (args: JobsArguments, _environment: null, context: ToolExecutionContext) =>
    answeredOrFailed(execute(args, context)),
}

export function createJobsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const maximum = resultMaxBytesOf(construction)
  if (maximum === undefined)
    return fail({ field: 'construction', reason: 'Jobs takes only resultMaxBytes, at least 64' })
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
  for (const name of jobsCommandNames) {
    const operation = defineToolOperation<
      JobsArguments,
      string,
      null,
      ToolMessageContentBlock,
      Extract<ToolOperationParameters, { kind: 'declared' }>
    >({
      parameters: { kind: 'declared', value: jobsContract(name) },
      returns: returnsOf('Jobs', name, returns),
      author: {
        kind: 'ordinary',
        parameters: jobsParameterCodec(name),
        waits: [],
        executor: jobsExecutor,
        ...textResult('Jobs', maximum),
        program: programOf('Jobs', name),
      },
    })
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: jobsSummaries[name],
      operation: operation.ok,
      release: { gate: GATE_OF[name] },
      program: programAccessOf('Jobs', name),
      readOnly: GATE_OF[name] === 'read',
    }
  }
  const author = defineCommandTool({
    gates: GATES,
    implementation: {
      description:
        'Inspect runs of owner schedules and direct Jobs, start a one-off agent or program Job immediately, or cancel a Job.',
      backgroundAllowed: false,
      declarations: {
        adoption: jobsAdoption,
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

export const jobsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/schedule-tools',
    name: 'Jobs',
    revision: '1',
    changes: 'Commands over an attached Jobs port; one call is one read or one write.',
  }),
  createAuthor: createJobsAuthor,
}
