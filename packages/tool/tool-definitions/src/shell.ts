import type {
  AttachedTerminal,
  ProcessHandle,
  TerminalRef,
} from '@omne-harness/execution-environment-contract'
import { destinationOf } from '@omne-harness/execution-environment-contract'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { REACH_GATE, type ToolReleaseTargeter } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  given,
  isProgramCall,
  type CallFailure,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { createAuthor, type CommandGates } from './author.ts'
import { OUTSIDE, OUTSIDE_HOST, shellCommands } from './commands.ts'
import type { ShellAuthorEnvironment } from './environment.ts'
import { resultMaximumField } from './files.ts'
import {
  BACKGROUND_AFTER_DEFAULT_MS,
  BACKGROUND_AFTER_SETTING,
  FOREGROUND_SETTING,
  foregroundSettings,
} from './foreground-settings.ts'
import { oneProblem } from './argument-check.ts'
import { looksRelative, noPlace, placePath, workingDirectoryOf } from './files-paths.ts'
import { STOPPED } from './media-failures.ts'
import { parseConstruction, type Arguments, type Field } from './protocol.ts'
import type { Answer, Failed } from './program-side.ts'
import {
  commandFailure,
  elsewhere,
  lostTerminal,
  NO_TERMINALS,
  openAnother,
  terminalFailure,
} from './shell-failures.ts'
import { collectProcess } from './shell-output.ts'
import { isPosixShell, precheck } from './shell-precheck.ts'
import { scopeFailure, scopeRefusal } from './scope-refusal.ts'
import {
  OutputStage,
  STAGING_BATCH_MS,
  STAGING_MAX_BYTES,
  STAGING_START_AFTER_MS,
} from './shell-staging.ts'
import { textBody } from './returns.ts'
import { testsRunBy, type TestRunner } from './tests-run.ts'
import { confirmation } from './text.ts'

const constructionFields: readonly Field[] = [
  resultMaximumField,
  {
    name: 'executable',
    kind: 'string',
    required: true,
    description: 'Explicit shell executable for one-shot commands.',
  },
  {
    name: 'argsPrefix',
    kind: 'strings',
    required: true,
    description: 'Arguments before the script, for example ["-c"].',
  },
  {
    name: 'env',
    kind: 'env',
    required: true,
    description: 'Explicit initial environment. The host environment is never inherited.',
  },
]
export const SHELL_BACKGROUND_AFTER_SETTING = BACKGROUND_AFTER_SETTING
export const SHELL_FOREGROUND_SETTING = FOREGROUND_SETTING
export const SHELL_BACKGROUND_AFTER_DEFAULT_MS = BACKGROUND_AFTER_DEFAULT_MS

const shellSettings = foregroundSettings({
  after:
    'Milliseconds a one-shot execute waits in the foreground before it moves to the background. Only a call that may go to the background moves.',
  limit: 'Milliseconds the foreground waits for any execute at most. Absent means no limit.',
  afterItem:
    'How long a one-shot command waits in the foreground before it moves to the background by itself.',
  limitItem:
    'How long the foreground waits for any Shell execute at most. When it passes, the call that may go to the background moves there; any other call ends as interrupted.',
})

const BACKGROUND_LINES = shellCommands
  .flatMap(command =>
    command.background === undefined
      ? []
      : [`background=${command.name} unless=${JSON.stringify(command.background.unless)}\n`],
  )
  .join('')

export function createShellAuthor(
  construction: JsonValue,
): ReturnType<
  ToolImplementationModule<ShellAuthorEnvironment, ToolMessageContentBlock>['createAuthor']
> {
  const parsed = parseConstruction(construction, constructionFields)
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const config = parsed.ok
  const maximum = config.number('resultMaxBytes', 0)
  return succeed(
    createAuthor<ShellAuthorEnvironment>(
      'Shell',
      'Run shell commands and manage persistent terminals. One-shot commands and new terminals start in the session working directory by default. When a tool for files is among yours, read, search and change files with it, not with cat, sed or a here-document: a change made with it never writes over what others changed meanwhile and is shown to the user as it happens, and only of files you used it on are you told when others change them. One step over many files at once, such as renaming them all, and running programs are for commands.',
      shellCommands,
      ['command', 'terminal'],
      maximum,
      'With Files among your tools, prefer it for file reads, search, and edits. With BkgToolCalls among your tools, its output command reads what a command in the background has printed so far. Terminal sessions require session retention and a fresh authorized attachment for each call. Invalid or closed terminal references never fall back to one-shot execution. cwd and env execution overrides apply to one call. Only the current ProcessHandle receives stop on cancellation. unconfirmed does not mean stopped. Placement facts come from the injected environment. Facility discards and tool byte truncation are reported separately. A terminal completed means the foreground segment ended; it does not prove shell exit or business success. Process lifetime, one-shot execution: a process left running in the background by a one-shot command (for example cmd &) stays running after the call returns as a retained process; info lists retained processes; it runs until it exits, is stopped explicitly, or the execution environment closes its retention scope; a process is stopped when it cannot be retained; the residue line gives the reason. Intent: every execute call carries intent, one line that says why you run it; it decides nothing and names the call later, and a call without it is refused and does not run. Background execution: run_in_background=true runs a one-shot execute in the background: the call returns a placeholder at once and the outcome comes back later as a system reminder; a terminal execution cannot run in the background; a one-shot execute that runs longer than the backgroundAfterMs setting (one minute by default) moves to the background by itself and returns a placeholder; otherwise a one-shot command waits until the main process exits and output is quiet. Terminals: background tasks in a terminal live as long as the terminal; close_session stops every process in the terminal. Long-running services: a service that must run long and is not managed by this tool belongs to the host service manager (for example systemd-run --user); starting it is an external effect of the command itself.',
      (command, args, environment, execution) =>
        executeShell(command, args, environment, execution, config),
      { settings: shellSettings, gates: SHELL_GATES, target: { execute: destinationAsked } },
    ),
  )
}

/** Another text given there is a destination: what runs asks to connect to it, and is released for that one. */
const destinationAsked: ToolReleaseTargeter<Arguments> = async ({ arguments: args }) => {
  const asked = args.optionalText(OUTSIDE)
  if (asked === undefined || asked === OUTSIDE_HOST) return { kind: 'none' }
  const destination = destinationOf(asked)
  return destination === undefined
    ? { kind: 'none' }
    : {
        kind: 'target',
        key: destination.key,
        rows: [{ label: '要连的去处', value: [destination.key] }],
      }
}

const PACKAGE_REGISTRIES = [
  'registry.npmjs.org',
  'registry.npmmirror.com',
  'registry.yarnpkg.com',
  'pypi.org',
  'files.pythonhosted.org',
  'pypi.tuna.tsinghua.edu.cn',
  'index.crates.io',
  'static.crates.io',
  'proxy.golang.org',
  'sum.golang.org',
  'goproxy.cn',
  'rubygems.org',
  'repo.maven.apache.org',
].map(host => `${host}:443`)

const SHELL_GATES: CommandGates = {
  gates: [
    { id: 'read', title: '查看', default: 'auto' },
    {
      id: 'run',
      title: '在沙箱里执行',
      default: 'auto',
      on: { layers: ['stateless_sandbox'], without: 'host' },
    },
    {
      id: REACH_GATE,
      title: '连外面的去处',
      default: 'ask',
      targeted: true,
      known: PACKAGE_REGISTRIES,
      on: { layers: ['stateless_sandbox'], without: 'host' },
    },
    { id: 'host', title: '在宿主机上执行', default: 'ask', on: { layers: ['host_machine'] } },
  ],
  of: {
    help: 'read',
    info: 'read',
    create_session: { gate: 'run', under: 'run' },
    execute: {
      gates: ['host', 'run', REACH_GATE],
      select: {
        field: OUTSIDE,
        cases: [{ value: OUTSIDE_HOST, gate: 'host' }],
        given: REACH_GATE,
        otherwise: 'run',
      },
      under: 'run',
    },
    close_session: { gate: 'run', under: 'run' },
  },
}
export const shellToolModule: ToolImplementationModule<
  ShellAuthorEnvironment,
  ToolMessageContentBlock
> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'Shell',
    revision: '6',
    returns: 'Published raw value, model body and system offloading policy.',
    changes:
      'execute takes outside: what the command needs outside the sandbox. A command and a new terminal start in the working directory of the call, taken from its environment; the construction names no directory. A command that ended and left nothing running is answered without the name of its process.',
    commands: shellCommands,
  }),
  createAuthor: createShellAuthor,
}

function noStartDirectory(args: Arguments, { noDirectory }: ShellAuthorEnvironment): CallFailure {
  const named = args.optionalText('cwd')
  const takes =
    named === undefined
      ? `it is missing; ${noPlace(noDirectory)}, so cwd must name the one to start in`
      : `it takes an absolute path, because ${noPlace(noDirectory)}`
  const got = named === undefined ? null : given(named)
  return { kind: 'invalid', problems: oneProblem('cwd', got, takes) }
}

/** Where a command or a new terminal starts: the directory the call names, else that of the call. */
function startDirectory(args: Arguments, { directory }: ShellAuthorEnvironment) {
  const named = args.optionalText('cwd')
  if (named === undefined) return directory
  if (directory === undefined && looksRelative(named)) return undefined
  return placePath(named, directory === undefined ? undefined : workingDirectoryOf(directory))
}

/** Why a start would leave the files of the call; undefined: it may start. */
function outsideFiles(
  environment: ShellAuthorEnvironment,
  start: Readonly<{
    cwd: string
    standsThere?: boolean
    script: string
    posix: boolean
    env: Readonly<Record<string, string>>
  }>,
): CallFailure | undefined {
  const { scope } = environment
  if (scope === undefined) return undefined
  const refusal = precheck({ ...start, scope, home: start.env['HOME'] })
  if (refusal === undefined) return undefined
  const { path, cause } = refusal
  const failure = scopeFailure(scope, refusal, `${JSON.stringify(path)}, which this call names,`)
  return cause.kind === 'excluded' && path === start.cwd
    ? {
        ...failure,
        change: `No command starts there: give a cwd outside it. ${failure.change ?? ''}`.trim(),
      }
    : failure
}
const shownDirectory = (environment: ShellAuthorEnvironment): string =>
  JSON.stringify(environment.directory ?? null)

/** A retained terminal runs the shell of its host; a one-shot command the configured one. */
const isPosix = (
  environment: ShellAuthorEnvironment,
  config: Arguments,
  terminal: AttachedTerminal | undefined,
): boolean =>
  terminal === undefined
    ? isPosixShell(config.text('executable'))
    : !/^win/iu.test(environment.facts.os)

function scriptOutsideScope(
  args: Arguments,
  environment: ShellAuthorEnvironment,
  config: Arguments,
  terminal: AttachedTerminal | undefined,
): CallFailure | undefined {
  const standsThere = terminal !== undefined && args.optionalText('cwd') === undefined
  const cwd = standsThere ? terminal.observedCwd : startDirectory(args, environment)
  if (cwd === undefined) return undefined
  return outsideFiles(environment, {
    cwd,
    standsThere,
    script: args.text('script'),
    posix: isPosix(environment, config, terminal),
    env: { ...config.env('env'), ...args.env('env') },
  })
}

async function createTerminal(
  args: Arguments,
  environment: ShellAuthorEnvironment,
  config: Arguments,
): Promise<Answer> {
  if (environment.terminal.retention === undefined) return { failure: NO_TERMINALS }
  if (args.has('columns') !== args.has('rows')) {
    const missing = args.has('columns') ? 'rows' : 'columns'
    const takes = 'it is missing; columns and rows go together'
    return { failure: { kind: 'invalid', problems: oneProblem(missing, null, takes) } }
  }
  const cwd = startDirectory(args, environment)
  if (cwd === undefined) return { failure: noStartDirectory(args, environment) }
  const env = { ...config.env('env'), ...args.env('env') }
  const refused = outsideFiles(environment, { cwd, script: '', posix: false, env })
  if (refused !== undefined) return { failure: refused }
  const opened = await environment.terminal.create({
    retain: 'scope',
    cwd,
    env,
    ...(args.has('columns')
      ? { geometry: { columns: args.number('columns', 0), rows: args.number('rows', 0) } }
      : {}),
  })
  if (opened.kind === 'done')
    return { text: confirmation(opened, value => `terminal=${JSON.stringify(value.terminal)}`) }
  const aboutDirectory =
    opened.kind === 'rejected' && (opened.reason === 'notFound' || opened.reason === 'notDirectory')
  return {
    failure: aboutDirectory
      ? commandFailure(opened, cwd, elsewhere(cwd, environment.directory))
      : terminalFailure(opened, 'open', undefined),
  }
}

async function closeTerminal(
  { terminal: facility }: ShellAuthorEnvironment,
  terminal: TerminalRef,
  signal: AbortSignal,
): Promise<Answer> {
  const attached = await attachedTo(facility, terminal)
  if ('failure' in attached) return attached
  if (signal.aborted) return { failure: STOPPED }
  const closed = await facility.close({ terminal })
  if (closed.kind !== 'done') return { failure: terminalFailure(closed, 'close', terminal) }
  const text = confirmation(
    closed,
    value => `terminal=${JSON.stringify(terminal)} close=${value.status}`,
  )
  return { text }
}

async function executeShell(
  command: string,
  args: Arguments,
  environment: ShellAuthorEnvironment,
  execution: ToolExecutionContext,
  config: Arguments,
): Promise<Answer> {
  if (execution.signal.aborted) return { failure: STOPPED }
  switch (command) {
    case 'info':
      return {
        text: `done placement\nos=${JSON.stringify(environment.facts.os)} release=${JSON.stringify(environment.facts.release)} architecture=${JSON.stringify(environment.facts.architecture)} facilities=${JSON.stringify(environment.facts.facilities)}\nshell=${JSON.stringify([config.text('executable'), ...config.strings('argsPrefix')])} cwd=${shownDirectory(environment)}\n${placeLine(environment.facts.layer)}process_containment=${environment.command.containment ?? 'undeclared'}\n${BACKGROUND_LINES}${await terminalLines(environment)}${await retainedProcessLines(environment)}`,
      }
    case 'create_session':
      return createTerminal(args, environment, config)
    case 'close_session':
      return closeTerminal(environment, terminalOf(args), execution.signal)
    case 'execute':
      return executeScript(args, environment, execution, config)
    default:
      throw new Error(`Shell has no operation for command ${command}`)
  }
}

function terminalOf(args: Arguments): TerminalRef {
  const terminal = args.terminal()
  if (terminal === undefined) throw new Error('the terminal is a required field')
  return terminal
}

const placeLine = (layer: string | undefined): string =>
  layer === 'stateless_sandbox'
    ? 'runs_in=sandbox: a command writes in its working directory and $TMPDIR, keys and sign-ins are out of its sight, and it connects where the user lets it. What it needs beyond that is said with outside.\n'
    : layer === 'host_machine'
      ? 'runs_in=the computer itself, without a sandbox\n'
      : ''

async function terminalLines(environment: ShellAuthorEnvironment): Promise<string> {
  const listed = await environment.terminal.list({})
  if (listed.kind !== 'done') return 'terminals=unavailable they cannot be listed now\n'
  if (listed.value.length === 0) return 'terminals=none\n'
  return listed.value
    .map(
      item =>
        `terminal=${JSON.stringify(item.terminal)} state=${item.state} observed_cwd=${JSON.stringify(item.observedCwd)}\n`,
    )
    .join('')
}

async function retainedProcessLines(environment: ShellAuthorEnvironment): Promise<string> {
  const retention = environment.command.retention
  if (retention === undefined) return 'retained_processes=unavailable'
  const listed = await retention.list({})
  if (listed.kind !== 'done')
    return `retained_processes=unavailable reason=${listed.kind === 'rejected' ? listed.reason : listed.kind}`
  if (listed.value.length === 0) return 'retained_processes=none'
  return listed.value
    .map(
      item =>
        `retained_process=${JSON.stringify(item.process)} state=${item.state} processes=${item.processes} origin=${JSON.stringify(item.origin)} handed_over_at=${new Date(item.handedOverAtMs).toISOString()}`,
    )
    .join('\n')
}

async function startScript(
  args: Arguments,
  environment: ShellAuthorEnvironment,
  config: Arguments,
  terminal: TerminalRef | undefined,
): Promise<ProcessHandle | Failed> {
  const input = args.optionalText('stdin')
  const stdin = input === undefined ? {} : { stdin: new TextEncoder().encode(input) }
  const script = args.text('script')
  if (terminal !== undefined) {
    const started = await environment.terminal.execute({
      terminal,
      script,
      ...(args.has('cwd') ? { cwd: args.text('cwd') } : {}),
      ...(args.has('env') ? { env: args.env('env') } : {}),
      ...stdin,
    })
    return started.kind === 'done'
      ? started.value
      : { failure: terminalFailure(started, 'execute', terminal) }
  }
  const cwd = startDirectory(args, environment)
  if (cwd === undefined) return { failure: noStartDirectory(args, environment) }
  const started = await environment.command.start({
    executable: config.text('executable'),
    args: [...config.strings('argsPrefix'), script],
    cwd,
    env: { ...config.env('env'), ...args.env('env') },
    outputMode: 'separate',
    ...stdin,
  })
  return started.kind === 'done'
    ? started.value
    : { failure: commandFailure(started, cwd, elsewhere(cwd, environment.directory)) }
}

/** Only a one-shot command says what it needs outside; a terminal stands where it was opened. */
function outsideRefusal(args: Arguments): CallFailure | undefined {
  const asked = args.optionalText(OUTSIDE)
  if (asked === undefined) return undefined
  if (args.terminal() !== undefined)
    return {
      kind: 'invalid',
      problems: oneProblem(
        OUTSIDE,
        given(asked),
        'it does not go with terminal; leave terminal out',
      ),
    }
  if (asked === OUTSIDE_HOST || destinationOf(asked) !== undefined) return undefined
  const takes = `it takes "${OUTSIDE_HOST}", or one destination as host:port, for example "api.example.com:443" or "localhost:5432"`
  return { kind: 'invalid', problems: oneProblem(OUTSIDE, given(asked), takes) }
}

const NO_TESTS: ReadonlySet<TestRunner> = new Set()

async function executeScript(
  args: Arguments,
  environment: ShellAuthorEnvironment,
  execution: ToolExecutionContext,
  config: Arguments,
): Promise<Answer> {
  const terminal = args.terminal()
  const { signal } = execution
  const misnamed = outsideRefusal(args)
  if (misnamed !== undefined) return { failure: misnamed }
  const attached =
    terminal === undefined ? undefined : await attachedTo(environment.terminal, terminal)
  if (attached !== undefined && 'failure' in attached) return attached
  if (signal.aborted) return { failure: STOPPED }
  const refused =
    (attached && terminalClosed(environment, attached)) ??
    scriptOutsideScope(args, environment, config, attached)
  if (refused !== undefined) return { failure: refused }
  const started = await startScript(args, environment, config, terminal)
  if ('failure' in started) return started
  const stage = new OutputStage({
    writer: execution.body,
    representation: textBody,
    startAfterMs: STAGING_START_AFTER_MS,
    batchMs: STAGING_BATCH_MS,
    maxBytes: STAGING_MAX_BYTES,
  })
  const program = isProgramCall(execution)
  const tests = isPosix(environment, config, attached) ? testsRunBy(args.text('script')) : NO_TESTS
  const maximum = config.number('resultMaxBytes', 0)
  return collectProcess(started, signal, maximum, { stage, program, tests })
}

async function attachedTo(
  { retention }: ShellAuthorEnvironment['terminal'],
  terminal: TerminalRef,
): Promise<AttachedTerminal | Failed> {
  if (retention === undefined) return { failure: NO_TERMINALS }
  const attached = await retention.attach({ terminal })
  return attached.kind === 'done'
    ? attached.value
    : { failure: terminalFailure(attached, 'execute', terminal) }
}

/** Why a terminal opened earlier takes no command now: where it was opened may not be worked in any more. */
function terminalClosed(
  { scope, terminal: facility }: ShellAuthorEnvironment,
  { terminal, startedIn }: AttachedTerminal,
): CallFailure | undefined {
  const refusal = scope && scopeRefusal(scope, { path: startedIn, effect: 'write', whole: false })
  if (refusal?.cause.kind !== 'excluded' && facility.isLost(terminal))
    return lostTerminal(terminal, startedIn)
  if (scope === undefined || refusal === undefined) return undefined
  const named = `terminal ${JSON.stringify(terminal.id)}, opened in ${JSON.stringify(startedIn)},`
  return openAnother(scopeFailure(scope, refusal, named))
}
