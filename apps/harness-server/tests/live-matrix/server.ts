// The release server of the live matrix and of the real journey: its own home, a free port, every exchange with
// the gateway captured. The key goes only into the setup's standard input and the authorization header.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_COMPACTION_CONFIGURATION } from '@omne-harness/context-compaction'
import { withCompactionTrigger, withKeepAlive } from '../../src/lab/model-gateway/script.ts'
import { localServeInputs } from '../../src/local/serve-local.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const here = dirname(fileURLToPath(import.meta.url))
const member = join(here, '..', '..')
const serverBin = join(member, 'dist', 'bin.js')
export const EXCHANGES_FILE = 'exchanges.jsonl'
const TURN_BOUND_MS = 240_000

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() =>
        typeof address === 'object' && address !== null
          ? resolve(address.port)
          : reject(new Error('no port')),
      )
    })
  })
}

export async function keyUsage(key: string): Promise<number | null> {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { authorization: `Bearer ${key}` },
    })
    if (!response.ok) return null
    const body = (await response.json()) as { data?: { usage?: unknown } }
    return typeof body.data?.usage === 'number' ? body.data.usage : null
  } catch {
    return null
  }
}

export async function until<T>(
  label: string,
  read: () => Promise<T>,
  done: (value: T) => boolean,
  boundMs = TURN_BOUND_MS,
) {
  const deadline = Date.now() + boundMs
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise(resolve => setTimeout(resolve, 1_500))
  }
}

export type Server = Readonly<{ origin: string; workspace: string; stop(): Promise<void> }>
/** `compactionTriggerPercent`: the share of the window a compaction is due at, in place of the release's. */
export type ServerOptions = Readonly<{
  compactionTriggerPercent?: string
  /** The model steps a session folds in before it hands its work on, in place of the release's: too many to walk. */
  handoffSteps?: number
  /** How a chain is kept warm, in place of the release's: a walk cannot wait a whole lifetime for one keep-alive. */
  keepAlive?: Readonly<{ marginMs?: number; most?: number }>
  /** What the person who set the server up would write into its settings afterwards. */
  settings?: Readonly<Record<string, unknown>>
}>

export async function startServer(
  key: string,
  out: string,
  options: ServerOptions = {},
): Promise<Server> {
  if (!existsSync(serverBin)) throw new Error(`build the member first: ${serverBin} is missing`)
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'live-matrix-home-')))
  prepareKeychain(base)
  const home = join(base, 'home')
  const workspace = join(base, 'workspace')
  mkdirSync(home)
  mkdirSync(workspace)
  const port = await freePort()
  const env = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    HOME: base,
    OMNE_SERVER_HOME: home,
    NO_COLOR: '1',
  }
  const setup = spawnSync(
    process.execPath,
    [serverBin, 'setup', '--port', String(port), '--workspace', workspace],
    {
      cwd: base,
      env,
      input: `${key}\n`,
      encoding: 'utf8',
    },
  )
  if (setup.status !== 0) throw new Error(`setup failed with ${String(setup.status)}`)
  if (options.settings !== undefined) {
    const file = join(home, 'config', 'server.json')
    const written = JSON.parse(readFileSync(file, 'utf8')) as object
    writeFileSync(file, JSON.stringify({ ...written, ...options.settings }))
  }
  const log = join(out, 'serve.log')
  // NODE_OPTIONS propagates the capture preload into the worker process the daemon spawns.
  const distribution = join(out, 'distribution.json')
  const release = JSON.parse(
    readFileSync(join(member, 'config', 'serve.distribution.json'), 'utf8'),
  ) as object
  writeFileSync(distribution, JSON.stringify({ ...release, workers: 1 }))
  const preload = `--import=${join(here, 'capture.mjs')}`
  const prev = process.env['NODE_OPTIONS']
  const inherited = prev !== undefined && prev !== '' ? `${prev} ${preload}` : preload
  const child: ChildProcess = spawn(
    process.execPath,
    [serverBin, 'serve', '--distribution', distribution, ...operatorArgs(options, env, base, out)],
    {
      cwd: base,
      env: { ...env, NODE_OPTIONS: inherited, LIVE_MATRIX_EXCHANGES: join(out, EXCHANGES_FILE) },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  child.stdout?.on('data', (chunk: Buffer) => appendFileSync(log, chunk))
  child.stderr?.on('data', (chunk: Buffer) => appendFileSync(log, chunk))
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    workspace,
    stop: async () => {
      child.kill('SIGTERM')
      await exited
    },
  }
}

function withHandoffSteps<
  O extends Readonly<{ id: string; config: Readonly<Record<string, unknown>> }>,
>(ops: readonly O[], steps: number) {
  const handoff = {
    distortionThreshold: DEFAULT_COMPACTION_CONFIGURATION.handoffDistortionThreshold,
    steps,
  }
  if (!ops.some(op => op.id === 'context-compaction'))
    throw new Error('handoff steps: the operator layer has no context-compaction row')
  return {
    ops: ops.map(op =>
      op.id === 'context-compaction' ? { ...op, config: { ...op.config, handoff } } : op,
    ),
  }
}

/** The arguments that make `serve` take an operator layer with what was asked for in it; none when nothing was. */
function operatorArgs(
  options: ServerOptions,
  env: NodeJS.ProcessEnv,
  home: string,
  out: string,
): readonly string[] {
  const { compactionTriggerPercent, handoffSteps, keepAlive } = options
  if ([compactionTriggerPercent, handoffSteps, keepAlive].every(asked => asked === undefined))
    return []
  const distribution: unknown = JSON.parse(
    readFileSync(join(member, 'config', 'serve.distribution.json'), 'utf8'),
  )
  // The vault keys of this platform are read in this process, whose keychain the temp HOME `base` holds.
  const outerHome = process.env['HOME']
  process.env['HOME'] = env['HOME'] ?? ''
  let local: ReturnType<typeof localServeInputs>
  try {
    local = localServeInputs({
      platform: process.platform,
      env,
      home,
      needOperator: true,
      needStateRoot: false,
      distribution: distribution as Parameters<typeof localServeInputs>[0]['distribution'],
      shutdownDeadlineMs: 10_000,
    })
  } finally {
    if (outerHome === undefined) delete process.env['HOME']
    else process.env['HOME'] = outerHome
  }
  if (local.kind !== 'ready' || local.operator === undefined)
    throw new Error(`no operator layer of the local setup: ${local.kind}`)
  // A setup that has just been made names no external rows: every operation of its layer replaces a row.
  const ops = local.operator.ops.flatMap(op => (op.kind === 'replace' ? [op] : []))
  if (ops.length !== local.operator.ops.length)
    throw new Error('the operator layer of the local setup inserts rows')
  const file = join(out, 'operator.json')
  const triggered =
    compactionTriggerPercent === undefined
      ? { ops }
      : withCompactionTrigger({ ops }, compactionTriggerPercent)
  const kept = keepAlive === undefined ? triggered : withKeepAlive(triggered, keepAlive)
  const layer = handoffSteps === undefined ? kept : withHandoffSteps(kept.ops, handoffSteps)
  writeFileSync(file, `${JSON.stringify(layer, null, 2)}\n`)
  return ['--operator', file]
}
