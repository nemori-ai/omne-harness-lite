import { parseArgs } from 'node:util'
import {
  NotSetUpError,
  SERVE_OPTIONS,
  UsageError,
  serveInputs,
  serveUntilStopped,
  setupCommand,
  type ServeRole,
} from '../local/serve-command.ts'
import { endProcess } from '../process-end.ts'
import { withOfficialConfig } from '../official-rows.ts'
import { evalGoalConfig } from './goal.ts'
import { evalServeInputs } from './rows.ts'

const USAGE =
  'usage: harness-server-eval setup [setup options]\n' +
  '       harness-server-eval serve [serve options]'

/** The rows that take the place of the release's in this process; the storage process assembles none of them. */
async function pluginsOf(role: ServeRole | undefined): Promise<Record<string, unknown>> {
  if (role === 'storage') return {}
  const [{ evalSessionAccessRow }, { evalModelToolsRow }] = await Promise.all([
    import('./session-access.ts'),
    import('./model-tools.ts'),
  ])
  return {
    sessionAccessRow: evalSessionAccessRow,
    modelToolsRow: evalModelToolsRow,
  }
}

const { 'install-root': _installRoot, ...EVAL_SERVE_OPTIONS } = SERVE_OPTIONS

async function serve(argv: readonly string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: EVAL_SERVE_OPTIONS,
  })
  if (positionals.length > 0) throw new UsageError(`unexpected ${positionals.join(' ')}`)
  const kept = evalServeInputs(await serveInputs(values))
  const inputs =
    kept.role === undefined
      ? { ...kept, operator: withOfficialConfig(kept.operator, 'goal', evalGoalConfig) }
      : kept
  return serveUntilStopped(inputs, values['stop-on-stdin-close'] === true, {
    extraPlugins: await pluginsOf(inputs.role),
  })
}

async function setup(argv: readonly string[]): Promise<number> {
  try {
    return await setupCommand(argv)
  } catch (error) {
    process.stderr.write(
      `setup: internal error: ${error instanceof Error ? error.name : 'Error'}\n`,
    )
    return 1
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const command = argv[0]
  try {
    if (command === 'setup') return await setup(argv)
    if (command === 'serve') return await serve(argv.slice(1))
    throw new UsageError(`expected setup or serve, got ${command ?? 'nothing'}`)
  } catch (error) {
    if (error instanceof NotSetUpError) {
      process.stderr.write(
        `eval: not set up: ${error.message}\nRun \`harness-server-eval setup\` first.\n`,
      )
      return 2
    }
    if (
      error instanceof UsageError ||
      String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
    ) {
      process.stderr.write(`eval: ${(error as Error).message}\n${USAGE}\n`)
      return 2
    }
    process.stderr.write(
      `eval: internal error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    )
    return 1
  }
}

export async function runEvalCli(argv: readonly string[]): Promise<void> {
  await endProcess(await main(argv))
}
