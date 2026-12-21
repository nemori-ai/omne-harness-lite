import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  COMMON_OPTIONS,
  NotSetUpError,
  SERVE_OPTIONS,
  UsageError,
  positiveInt,
  readJson,
  recordWriter,
  serveInputs,
  serveUntilStopped,
  setupCommand,
  stderrWriter,
} from './local/serve-command.ts'
import { SUPERVISE_USAGE, superviseCommand } from './local/supervise-command.ts'
import { refusedByPointer } from './local/install-root.ts'
import { SWAP_USAGE, swapCommand } from './local/swap-command.ts'
import { EXTERNAL_USAGE, externalCommand } from './local/external-command.ts'
import { stateDirOfLine, writeStartOutcome } from './local/start-outcome.ts'
import { STATUS_USAGE, statusCommand } from './local/status-command.ts'
import { SERVICE_USAGE, serviceCommand, serviceDeps } from './local/service-command.ts'
import { VERSIONS_USAGE, versionsCommand } from './local/versions-command.ts'
import { versionCommand } from './local/version-command.ts'
import { endProcess } from './process-end.ts'

const S0_USAGE =
  'usage: s0 --distribution <abs json> [--operator <abs json>] --readiness-timeout-ms <n> --shutdown-deadline-ms <n>'
const SERVE_USAGE =
  'usage: serve [--distribution <abs json>] [--operator <abs json>] [--readiness-timeout-ms <n>] [--shutdown-deadline-ms <n>] [--drain-deadline-ms <n>] [--root-disposal-deadline-ms <n>] [--dependency-deadline-ms <n>] [--state-root <abs dir>] [--stop-on-stdin-close]'

type Common = Readonly<{
  distribution: unknown
  operator?: unknown
  readinessTimeoutMs: number
  shutdownDeadlineMs: number
}>

async function commonOf(
  subcommand: string,
  values: Readonly<{ [K in keyof typeof COMMON_OPTIONS]?: string }>,
  positionals: readonly string[],
): Promise<Common> {
  if (positionals.length !== 1 || positionals[0] !== subcommand)
    throw new UsageError(`expected subcommand ${subcommand}`)
  const readinessTimeoutMs = positiveInt('readiness-timeout-ms', values['readiness-timeout-ms'])
  const shutdownDeadlineMs = positiveInt('shutdown-deadline-ms', values['shutdown-deadline-ms'])
  const distribution = await readJson('distribution', values.distribution, true)
  const operator = await readJson('operator', values.operator, false)
  return {
    distribution,
    ...(operator === undefined ? {} : { operator }),
    readinessTimeoutMs,
    shutdownDeadlineMs,
  }
}

async function mainS0(argv: readonly string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: COMMON_OPTIONS,
  })
  const common = await commonOf('s0', values, positionals)
  const { runS0 } = await import('./run.ts')
  const result = await runS0({ ...common, write: recordWriter, stderr: stderrWriter })
  return result.exitCode
}

async function mainServe(argv: readonly string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: SERVE_OPTIONS,
  })
  if (positionals.length !== 1 || positionals[0] !== 'serve')
    throw new UsageError('expected subcommand serve')
  const root = values['install-root']
  if (root !== undefined) {
    if (!isAbsolute(root)) throw new UsageError('--install-root must be an absolute path')
    // The first step of coming up: a build the pointer does not name takes no lock and reads no state.
    const refused = refusedByPointer(root, process.argv[1] ?? '')
    if (refused !== null) {
      // A build the pointer does not name leaves the state directory as it is, the record of starts too.
      process.stderr.write(`serve: ${refused}\n`)
      return 2
    }
  }
  return serveUntilStopped(await serveInputs(values), values['stop-on-stdin-close'] === true)
}

const isRefusal = (error: unknown): boolean => error instanceof NotSetUpError || isUsageError(error)

/** A `serve` of the state directory that did not come up leaves why where the status reads it. */
function refusedServe(argv: readonly string[], detail: string, exitCode: number): void {
  if (argv.includes('--role') || argv.some(arg => arg.startsWith('--role='))) return
  const stateDir = stateDirOfLine(argv, process.env)
  if (stateDir === undefined) return
  writeStartOutcome(stateDir, { outcome: exitCode === 2 ? 'refused' : 'failed', detail, exitCode })
}

function isUsageError(error: unknown): boolean {
  if (error instanceof UsageError) return true
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS')
}

type Subcommand = 'serve' | 'setup' | 's0'

function selectedSubcommand(argv: readonly string[]): Subcommand {
  try {
    const { positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: false,
      options: SERVE_OPTIONS,
    })
    if (positionals.includes('serve')) return 'serve'
    return positionals.includes('setup') ? 'setup' : 's0'
  } catch {
    return 's0'
  }
}

async function mainSupervise(argv: readonly string[]): Promise<number> {
  const binPath = fileURLToPath(
    new URL(`./bin.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url),
  )
  try {
    return await superviseCommand(argv, binPath)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    process.stderr.write(`supervise: ${error.message}\n${SUPERVISE_USAGE}\n`)
    return 2
  }
}

async function mainSwap(argv: readonly string[]): Promise<number> {
  const line = (stream: NodeJS.WriteStream) => (text: string) => void stream.write(`${text}\n`)
  try {
    return await swapCommand(argv, line(process.stdout), line(process.stderr))
  } catch (error) {
    if (!isUsageError(error)) throw error
    process.stderr.write(`swap: ${(error as Error).message}\n${SWAP_USAGE}\n`)
    return 2
  }
}

async function mainService(argv: readonly string[]): Promise<number> {
  const line = (stream: NodeJS.WriteStream) => (text: string) => void stream.write(`${text}\n`)
  try {
    return await serviceCommand(
      argv,
      line(process.stdout),
      line(process.stderr),
      serviceDeps(realpathSync(process.argv[1] ?? '')),
    )
  } catch (error) {
    if (!isUsageError(error)) throw error
    process.stderr.write(`service: ${(error as Error).message}\n${SERVICE_USAGE}\n`)
    return 2
  }
}

async function mainStatus(argv: readonly string[]): Promise<number> {
  const line = (stream: NodeJS.WriteStream) => (text: string) => void stream.write(`${text}\n`)
  try {
    return await statusCommand(argv, line(process.stdout), line(process.stderr))
  } catch (error) {
    if (!isUsageError(error)) throw error
    process.stderr.write(`status: ${(error as Error).message}\n${STATUS_USAGE}\n`)
    return 2
  }
}

async function mainExternal(argv: readonly string[]): Promise<number> {
  const line = (stream: NodeJS.WriteStream) => (text: string) => void stream.write(`${text}\n`)
  try {
    return await externalCommand(argv, line(process.stdout), line(process.stderr))
  } catch (error) {
    if (!isUsageError(error)) throw error
    process.stderr.write(`external: ${(error as Error).message}\n${EXTERNAL_USAGE}\n`)
    return 2
  }
}

function mainVersions(argv: readonly string[]): number {
  const line = (stream: NodeJS.WriteStream) => (text: string) => void stream.write(`${text}\n`)
  try {
    return versionsCommand(argv, line(process.stdout), line(process.stderr))
  } catch (error) {
    if (!isUsageError(error)) throw error
    process.stderr.write(`versions: ${(error as Error).message}\n${VERSIONS_USAGE}\n`)
    return 2
  }
}

async function main(argv: readonly string[]): Promise<number> {
  // The supervisor is named first: the rest of the line belongs to the `serve` it starts.
  if (argv[0] === 'supervise') return mainSupervise(argv.slice(1))
  if (argv[0] === 'swap') return mainSwap(argv.slice(1))
  if (argv[0] === 'external') return mainExternal(argv.slice(1))
  if (argv[0] === 'status') return mainStatus(argv.slice(1))
  if (argv[0] === 'service') return mainService(argv.slice(1))
  if (argv[0] === 'versions') return mainVersions(argv.slice(1))
  if (argv[0] === '--version') {
    const line = (stream: NodeJS.WriteStream) => (text: string) => void stream.write(`${text}\n`)
    return versionCommand(argv.slice(1), line(process.stdout), line(process.stderr))
  }
  const subcommand = selectedSubcommand(argv)
  if (subcommand === 'setup') {
    try {
      return await setupCommand(argv)
    } catch (error) {
      process.stderr.write(
        `setup: internal error: ${error instanceof Error ? error.name : 'Error'}\n`,
      )
      return 1
    }
  }
  const serve = subcommand === 'serve'
  const prefix = serve ? 'serve' : 's0'
  try {
    return serve ? await mainServe(argv) : await mainS0(argv)
  } catch (error) {
    if (serve) refusedServe(argv, (error as Error).message, isRefusal(error) ? 2 : 1)
    if (error instanceof NotSetUpError) {
      process.stderr.write(`serve: not set up: ${error.message}
Run \`harness-server setup\` first.
`)
      return 2
    }
    if (isUsageError(error)) {
      process.stderr.write(`${prefix}: ${(error as Error).message}
${serve ? SERVE_USAGE : S0_USAGE}
`)
      return 2
    }
    process.stderr.write(
      `${prefix}: internal error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}
`,
    )
    return 1
  }
}

export async function runCli(argv: readonly string[]): Promise<void> {
  await endProcess(await main(argv))
}
