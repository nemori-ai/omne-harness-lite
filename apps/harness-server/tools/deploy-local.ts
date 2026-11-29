import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { stageArtifact } from '../../../tools/artifact-builder/src/index.ts'
import { SERVER_ARTIFACT } from './package.ts'

export const DEPLOY_USAGE =
  'usage: pnpm run deploy:local -- server --install-root <abs dir> [--no-switch | --rollback | --list | --prune]'

type Answer = Readonly<Record<string, unknown>>

export type DeployIo = Readonly<{
  /** Builds a server with its dependencies into a new directory beside the install root; the caller removes its parent. */
  stage(root: string): Promise<string>
  /** `versions …` run with the server at `bin`: its exit code and the one record it printed. */
  versions(bin: string, args: readonly string[]): Readonly<{ status: number; answer?: Answer }>
  /** The server of this checkout, for what builds nothing. */
  checkoutBin: string
  remove(path: string): Promise<void>
  out(line: string): void
  err(line: string): void
}>

type Shown = Readonly<{
  pointer: Readonly<{ current: string; previous: string }> | null
  versions: readonly Readonly<{ version: string }>[]
}>

/** What a prune removes: every installed version but the one in use and the one to fall back to. */
export function prunable(shown: Shown): string[] {
  const kept = new Set([shown.pointer?.current, shown.pointer?.previous])
  return shown.versions.map(each => each.version).filter(version => !kept.has(version))
}

const MODES = ['no-switch', 'rollback', 'list', 'prune'] as const
type Mode = (typeof MODES)[number]

/** The install root and the one mode asked for; undefined when the line is not a use of the command. */
function asked(
  argv: readonly string[],
): Readonly<{ root: string; mode: Mode | undefined }> | undefined {
  // `pnpm run deploy:local -- server …` hands the separator on as the first argument.
  const { values, positionals } = parseArgs({
    args: argv[0] === '--' ? argv.slice(1) : [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      'install-root': { type: 'string' },
      ...Object.fromEntries(MODES.map(mode => [mode, { type: 'boolean' as const }])),
    },
  })
  const root = values['install-root']
  const modes = MODES.filter(mode => Reflect.get(values, mode) === true)
  if (
    positionals.join(' ') !== 'server' ||
    root === undefined ||
    !isAbsolute(root) ||
    modes.length > 1
  )
    return undefined
  return { root, mode: modes[0] }
}

function versionsOn(io: DeployIo, root: string) {
  return (bin: string, args: readonly string[]) => {
    const done = io.versions(bin, [...args, '--install-root', root])
    if (done.answer !== undefined) io.out(JSON.stringify(done.answer))
    return done
  }
}

/** What builds nothing reads the install root with the server of this checkout. */
async function onInstalled(
  mode: Exclude<Mode, 'no-switch'>,
  root: string,
  io: DeployIo,
): Promise<number> {
  const shown = io.versions(io.checkoutBin, ['show', '--install-root', root])
  if (shown.status !== 0 || shown.answer === undefined) return shown.status === 0 ? 1 : shown.status
  if (mode === 'list') {
    io.out(JSON.stringify(shown.answer))
    return 0
  }
  const read = shown.answer as unknown as Shown
  if (mode === 'prune') {
    const removed = prunable(read)
    for (const version of removed) await io.remove(join(root, 'versions', version))
    io.out(JSON.stringify({ kind: 'versions-pruned', removed }))
    return 0
  }
  const { current, previous } = read.pointer ?? { current: undefined, previous: undefined }
  if (previous === undefined || previous === current) {
    io.err('deploy:local: there is no version to go back to')
    return 3
  }
  return versionsOn(io, root)(io.checkoutBin, ['switch', previous]).status
}

/** Builds a server, installs it with its own versions command and, when asked, switches to it; the staging goes. */
async function install(root: string, switching: boolean, io: DeployIo): Promise<number> {
  const versions = versionsOn(io, root)
  const app = await io.stage(root)
  try {
    const bin = join(app, 'dist', 'bin.js')
    const installed = versions(bin, ['install', '--from', app, '--label', SERVER_ARTIFACT.version])
    const version = installed.answer?.['version']
    if (installed.status !== 0 || typeof version !== 'string') return installed.status || 1
    return switching ? versions(bin, ['switch', version]).status : 0
  } finally {
    await io.remove(dirname(app))
  }
}

/** Exit 0: done. 3: refused, with the reason. 2: usage. Another: what the versions command answered. */
export async function deployLocal(argv: readonly string[], io: DeployIo): Promise<number> {
  const ask = asked(argv)
  if (ask === undefined) {
    io.err(DEPLOY_USAGE)
    return 2
  }
  if (ask.mode === undefined || ask.mode === 'no-switch')
    return install(ask.root, ask.mode === undefined, io)
  return onInstalled(ask.mode, ask.root, io)
}

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))

const machine: DeployIo = {
  async stage(root) {
    mkdirSync(root, { recursive: true })
    const app = join(mkdtempSync(join(root, '.staging-')), 'app')
    await stageArtifact(repoRoot, app, SERVER_ARTIFACT)
    return app
  },
  versions(bin, args) {
    const done = spawnSync(process.execPath, [bin, 'versions', ...args], { encoding: 'utf8' })
    if (done.stderr !== '') process.stderr.write(done.stderr)
    const last = done.stdout.trim().split('\n').at(-1) ?? ''
    try {
      return { status: done.status ?? 1, answer: JSON.parse(last) as Answer }
    } catch {
      return { status: done.status ?? 1 }
    }
  },
  checkoutBin: join(repoRoot, 'apps', 'harness-server', 'dist', 'bin.js'),
  remove: path => rm(path, { recursive: true, force: true }),
  out: line => void process.stdout.write(`${line}\n`),
  err: line => void process.stderr.write(`${line}\n`),
}

if (import.meta.main)
  process.exitCode = await deployLocal(process.argv.slice(2), machine).catch((error: unknown) => {
    process.stderr.write(
      `deploy:local: ${error instanceof Error ? error.message : String(error)}\n`,
    )
    return 1
  })
