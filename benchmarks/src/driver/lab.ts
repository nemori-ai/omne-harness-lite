import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { filled } from '../script.ts'
import { prepareKeychain } from './keychain.ts'
import { memoryOf, processNow, type Memory } from './memory.ts'
import { ended, freePort, ran, until } from './process.ts'

export type ReadCount = Readonly<{
  domain: string
  handler: string
  read: number
  unavailable: number
  cancelled: number
}>

export type CommitCount = Readonly<{
  domain: string
  committed: number
  recalled: number
  rolledBack: number
  unknown: number
  conflicted: number
  rejected: number
  bytes: number
  operations?: number
}>

export type StatementCount = Readonly<{
  domain: string
  owner: string
  sql: string
  executed: number
  micros: number
  rows: number
  changes: number
  fullscanSteps: number
  vmSteps: number
  writtenBytes?: number
  plan: readonly string[]
}>

export type Readings = Readonly<{
  reads: readonly ReadCount[]
  commits: readonly CommitCount[]
  participants: readonly Readonly<{
    domain: string
    participant: string
    committed: number
    bytes?: number
  }>[]
  queries: readonly Readonly<{ domain: string; answered: number; unknown: number }>[]
  syncs?: readonly Readonly<{ domain: string; synced: number; failed: number }>[]
  statements?: readonly StatementCount[]
  writers?: readonly Readonly<{ domain: string } & WriterStarts>[]
  readers?: readonly Readonly<{ domain: string; opened: number; stayed: number }>[]
}>

export type WriterStarts = Readonly<{
  opened: number
  yielded: number
  idled: number
  marked: number
}>

export type StepLine = Readonly<{
  request: number
  requestBytes: number
  homeBytes: number
  requestDigest: string
  step: number | null
  gatewayMs?: number
  storage: Readings
  receivedMs: number
  /** The most output the request asks for, where its body says: a keep-alive asks for the least the upstream takes. */
  maxTokens?: number
  /** With the cache simulation on: the request on the wire, in tokens. */
  wire?: Readonly<{
    tokens: number
    tools: number
    fixed: number
    marked: number
    best: number
  }>
}>

export type Lab = Readonly<{
  server: string
  /** Where the sessions of this lab read and write, and the names it was set up with. */
  workspace: Readonly<{ directory: string; laidOut: readonly string[] }>
  steps: () => readonly StepLine[]
  readings: () => Promise<Readings>
  entryKinds: () => Promise<readonly string[]>
  /** Every reason the product can give for a request to read less of the cache. */
  cacheReasons: () => Promise<readonly string[]>
  script: (script: object) => void
  /** Moves the clock of the lab on: `90s`, `15m`, `3h`. */
  skip: (duration: string) => Promise<void>
  processorMs: () => number | null
  residentBytes: () => number | null
  /** The memory of the server and everything under it, by role; null where the platform does not say it. */
  memory: () => Memory | null
  stateBytes: () => number
  runningSlots: () => number
  /** The last the server said of what went wrong, by now; empty when it said nothing. */
  told: () => string
  startedMs: number
  readyMs: number
  stop: () => Promise<void>
}>

type Line = Readonly<Record<string, unknown>>

const START_MS = 120_000
const STOP_MS = 30_000
const PROFILED_STOP_MS = 600_000
const PROFILE_INTERVAL_MICROS = 4000

type Profiling = Readonly<{ flags: readonly string[]; stopMs: number }>

export const profilingOf = (to: string | undefined): Profiling =>
  to === undefined
    ? { flags: [], stopMs: STOP_MS }
    : {
        flags: [
          '--cpu-prof',
          '--cpu-prof-dir',
          to,
          '--cpu-prof-interval',
          String(PROFILE_INTERVAL_MICROS),
        ],
        stopMs: PROFILED_STOP_MS,
      }

const PORT_FILE = 'port'

async function portOf(directory: string, setUp: (port: number) => Promise<void>): Promise<number> {
  const file = join(directory, PORT_FILE)
  if (existsSync(file)) return Number(readFileSync(file, 'utf8'))
  const port = await freePort()
  await setUp(port)
  writeFileSync(file, String(port))
  return port
}

const TICK_MS = 10

export type LabAssembly = Readonly<{
  workers?: number
  workerSlots?: Readonly<{ total: number }>
}>

function countOf(env: NodeJS.ProcessEnv, name: string): number | undefined {
  const given = env[name]
  if (given === undefined) return undefined
  const count = Number(given)
  if (!Number.isSafeInteger(count) || count < 1) throw new Error(`${name} is a count`)
  return count
}

/** The assembly a run asks for through its environment; absent, the release's own. */
export function labAssembly(env: NodeJS.ProcessEnv = process.env): LabAssembly {
  const workers = countOf(env, 'OMNE_LAB_WORKERS')
  const total = countOf(env, 'OMNE_LAB_WORKER_SLOTS')
  return {
    ...(workers === undefined ? {} : { workers }),
    ...(total === undefined ? {} : { workerSlots: { total } }),
  }
}

/** What the lab is given to serve: the release under the assembly asked for. */
type Row = Readonly<{ id: string; config?: Readonly<Record<string, unknown>> }>
type Runtime = Readonly<{ modes?: object }>
type Release = Readonly<{ rows: readonly Row[] }>

// Nobody is at the lab to answer a card, and its scripted model reviews no action, so no session of it asks.
const askingNobody = (row: Row): Row => {
  if (row.id !== 'agent-adoptions') return row
  const runtime = row.config?.['runtime'] as Runtime | undefined
  const modes = { ...runtime?.modes, permission: 'bypass-permissions' }
  return { ...row, config: { ...row.config, runtime: { ...runtime, modes } } }
}

export const labDistribution = (
  release: Release,
  assembly: LabAssembly,
): Readonly<Record<string, unknown>> => ({
  ...release,
  ...assembly,
  rows: release.rows.map(askingNobody),
})

/** A process and everything under it, each once: what a reading of the server adds up. */
export function processTree(
  root: number,
  childrenOf: (pid: number) => readonly number[],
): number[] {
  const seen = new Set<number>()
  const walk = (pid: number): void => {
    if (seen.has(pid)) return
    seen.add(pid)
    for (const child of childrenOf(pid)) walk(child)
  }
  walk(root)
  return [...seen]
}

function childrenOnLinux(pid: number): number[] {
  try {
    const text = readFileSync(`/proc/${String(pid)}/task/${String(pid)}/children`, 'utf8')
    return text.split(' ').filter(Boolean).map(Number)
  } catch {
    return []
  }
}

/** What `ps` and `pgrep` print for a process; nothing when it is gone or the command is not there. */
function printed(command: string, args: readonly string[]): string {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

const childrenByPgrep = (pid: number): number[] =>
  printed('pgrep', ['-P', String(pid)])
    .split('\n')
    .filter(Boolean)
    .map(Number)

const ON_LINUX = process.platform === 'linux'

const underneath = (pid: number): number[] =>
  processTree(pid, ON_LINUX ? childrenOnLinux : childrenByPgrep)

/** The sum over the server and its children; null when the server itself gives no reading. */
function summed(pid: number | undefined, one: (pid: number) => number | null): number | null {
  if (pid === undefined || one(pid) === null) return null
  return underneath(pid).reduce((sum, each) => sum + (one(each) ?? 0), 0)
}

const memoryUnder = (pid: number | undefined): Memory | null =>
  pid === undefined ? null : memoryOf(underneath(pid).flatMap(each => processNow(each) ?? []))

function residentBytesOf(pid: number | undefined): number | null {
  try {
    const found = /^VmRSS:\s+(\d+) kB$/mu.exec(readFileSync(`/proc/${String(pid)}/status`, 'utf8'))
    return found === null ? null : Number(found[1]) * 1024
  } catch {
    return null
  }
}

function bytesUnder(directory: string): number {
  let total = 0
  for (const entry of readdirSync(directory, { withFileTypes: true, recursive: true }))
    if (entry.isFile())
      try {
        total += statSync(join(entry.parentPath, entry.name)).size
      } catch {
        continue
      }
  return total
}

/** The time `ps -o cputime=` prints, `[days-][hours:]minutes:seconds`, in milliseconds. */
export function processorTimeMs(text: string): number | null {
  const found = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/u.exec(text.trim())
  if (found === null) return null
  const [days, hours, minutes, seconds] = found.slice(1).map(part => Number(part ?? 0))
  return Math.round((((days! * 24 + hours!) * 60 + minutes!) * 60 + seconds!) * 1000)
}

function processorMsOf(pid: number | undefined): number | null {
  if (!ON_LINUX) return processorTimeMs(printed('ps', ['-o', 'cputime=', '-p', String(pid)]))
  try {
    const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    return (Number(fields[11]) + Number(fields[12])) * TICK_MS
  } catch {
    return null
  }
}

const BUS = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'] as const

function sessionBus(): NodeJS.ProcessEnv {
  const given: NodeJS.ProcessEnv = {}
  for (const name of BUS) {
    const value = process.env[name]
    if (value !== undefined) given[name] = value
  }
  return given
}

const labBin = (root: string): string =>
  join(root, 'apps', 'harness-server', 'dist', 'lab', 'bin.js')

/** The names a workspace holds once it is laid out: what every scenario of that lab starts from. */
export const laidOutNames = (files: Readonly<Record<string, number>>): readonly string[] => [
  'notes.md',
  ...new Set(Object.keys(files).map(name => name.split('/')[0] ?? name)),
]

function fillWorkspace(
  workspace: string,
  files: Readonly<Record<string, number>>,
): readonly string[] {
  mkdirSync(workspace, { recursive: true })
  if (!existsSync(join(workspace, 'notes.md')))
    writeFileSync(join(workspace, 'notes.md'), '- one note\n')
  for (const [name, bytes] of Object.entries(files)) {
    const file = join(workspace, name)
    if (existsSync(file)) continue
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, filled(bytes))
  }
  return laidOutNames(files)
}

const optionsOf = (
  input: Readonly<{
    stepReadings?: boolean
    compactionTrigger?: string
    requestBytes?: string
    warmFirstMs?: string
    examinerModel?: string
  }>,
): string[] => [
  ...(input.stepReadings === false ? ['--no-step-readings'] : []),
  ...(input.compactionTrigger === undefined
    ? []
    : ['--compaction-trigger', input.compactionTrigger]),
  ...(input.requestBytes === undefined ? [] : ['--request-bytes', input.requestBytes]),
  ...(input.warmFirstMs === undefined ? [] : ['--warm-first-wait', input.warmFirstMs]),
  ...(input.examinerModel === undefined ? [] : ['--examiner-model', input.examinerModel]),
]

/**
 * Whether a line the lab printed is one the driver reads: what the lab says of itself. The server prints its
 * telemetry on the same stream, and a lab that walks a hundred scenarios prints more of it than a process holds.
 */
export const answers = (line: Readonly<Record<string, unknown>>): boolean =>
  line['accepting'] === true ||
  line['kind'] === 'child-started' ||
  (typeof line['kind'] === 'string' && line['kind'].startsWith('lab-'))
const TROUBLE = new Set(['error', 'warn', 'failure', 'unknown'])

/** Whether a line the server printed says that something went wrong, or is no telemetry: a start, a stop, a defect. */
export const tellsTrouble = (line: Readonly<Record<string, unknown>>): boolean =>
  line['kind'] !== 'telemetry' ||
  TROUBLE.has(String(line['level'])) ||
  TROUBLE.has(String(line['outcome']))

const STDERR_KEPT = 16_384
const TOLD_KEPT = 4_096
const lastOf = (text: string, kept: number): string => text.slice(-kept)

export async function startLab(
  input: Readonly<{
    root: string
    directory: string
    script: object
    files?: Readonly<Record<string, number>>
    compactionTrigger?: string
    /** The most bytes a model request may be, in place of the limit of the release. */
    requestBytes?: string
    /** How long a first request waits for another that writes the same beginning, in place of what the release sets; 0: none waits. */
    warmFirstMs?: string
    /** The model every examination of a goal runs under, in place of the one the tenant set. */
    examinerModel?: string
    profileTo?: string
    assembly?: LabAssembly
    stepReadings?: boolean
  }>,
): Promise<Lab> {
  const home = join(input.directory, 'server')
  const workspace = join(input.directory, 'workspace')
  const scriptFile = join(input.directory, 'script.json')
  const laidOut = fillWorkspace(workspace, input.files ?? {})
  writeFileSync(scriptFile, JSON.stringify(input.script))
  prepareKeychain(input.directory)
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: input.directory,
    USERPROFILE: input.directory,
    OMNE_SERVER_HOME: home,
    NO_COLOR: '1',
    ...sessionBus(),
  }
  const port = await portOf(input.directory, async chosen => {
    const key = ['sk', 'or', 'v1', 'lab', randomBytes(12).toString('hex')].join('-')
    const setup = await ran(
      process.execPath,
      [labBin(input.root), 'setup', '--port', String(chosen), '--workspace', workspace],
      { cwd: input.directory, env, input: `${key}\n` },
    )
    if (setup.status !== 0) throw new Error(`the lab did not set up: ${setup.stderr.trim()}`)
  })
  const assembly = input.assembly ?? labAssembly()
  const distributionFile = join(input.directory, 'distribution.json')
  const bundled = join(input.root, 'apps', 'harness-server', 'config', 'serve.distribution.json')
  const release = JSON.parse(readFileSync(bundled, 'utf8')) as Release
  writeFileSync(distributionFile, JSON.stringify(labDistribution(release, assembly)))
  const profiling = profilingOf(input.profileTo)
  const startedMs = Date.now()
  const spawnAt = performance.now()
  const child = spawn(
    process.execPath,
    [
      ...profiling.flags,
      labBin(input.root),
      'serve',
      '--distribution',
      distributionFile,
      '--stop-on-stdin-close',
      '--model-script',
      scriptFile,
      ...optionsOf(input),
    ],
    { cwd: input.directory, env, stdio: ['pipe', 'pipe', 'pipe'] },
  )
  const lines: Line[] = []
  let pending = ''
  let stderr = ''
  let trouble = ''
  // Where a walk is looked into: every line the lab prints, as it prints it, in the file this names.
  const tee = process.env['OMNE_LAB_TEE']
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (tee !== undefined && tee !== '') appendFileSync(tee, chunk)
    pending += chunk
    const parts = pending.split('\n')
    pending = parts.pop() ?? ''
    for (const part of parts) {
      if (!part.startsWith('{')) continue
      try {
        const line = JSON.parse(part) as Line
        if (answers(line)) lines.push({ ...line, receivedMs: performance.now() })
        else if (tellsTrouble(line)) trouble = lastOf(`${trouble}${part}\n`, TOLD_KEPT)
      } catch {
        continue
      }
    }
  })
  child.stderr
    .setEncoding('utf8')
    .on('data', (chunk: string) => (stderr = lastOf(stderr + chunk, STDERR_KEPT)))
  child.stdin.on('error', () => {})
  const alive = <T>(value: T | undefined): T | undefined => {
    if (child.exitCode !== null)
      throw new Error(`the lab ended with ${String(child.exitCode)}: ${stderr.trim().slice(-2000)}`)
    return value
  }
  await until(
    () => alive(lines.find(line => line['accepting'] === true)),
    'the lab to accept',
    START_MS,
  )
  const readyMs = performance.now() - spawnAt
  const of = (kind: string): Line[] => lines.filter(line => line['kind'] === kind)
  const runningSlots = (): number => {
    const slots = new Set<number>()
    const start = lines.find(
      line => line['kind'] === 'startup-result' && line['accepting'] === true,
    )
    const children = start?.['children']
    if (Array.isArray(children))
      for (const child of children as readonly Readonly<{ role?: unknown; slot?: unknown }>[])
        if (child.role === 'worker' && typeof child.slot === 'number') slots.add(child.slot)
    for (const started of of('child-started'))
      if (started['role'] === 'worker' && typeof started['slot'] === 'number')
        slots.add(started['slot'])
    if (slots.size > 0) return slots.size
    return typeof start?.['running'] === 'number' ? start['running'] : 1
  }
  return {
    server: `http://127.0.0.1:${String(port)}`,
    workspace: { directory: workspace, laidOut },
    steps: () => of('lab-step') as unknown as StepLine[],
    readings: async () => {
      const before = of('lab-storage').length
      child.stdin.write('readings\n')
      const line = await until(
        () => alive(of('lab-storage')[before]),
        'the readings of the lab',
        STOP_MS,
      )
      if (line['ok'] !== true) throw new Error(`the lab has no readings: ${String(line['error'])}`)
      return line['storage'] as Readings
    },
    entryKinds: async () => {
      child.stdin.write('entry-kinds\n')
      const line = await until(() => alive(of('lab-entry-kinds')[0]), 'the entry kinds', STOP_MS)
      return line['kinds'] as readonly string[]
    },
    cacheReasons: async () => {
      child.stdin.write('cache-reasons\n')
      const line = await until(
        () => alive(of('lab-cache-reasons')[0]),
        'the cache reasons',
        STOP_MS,
      )
      return line['reasons'] as readonly string[]
    },
    script: script => writeFileSync(scriptFile, JSON.stringify(script)),
    skip: async duration => {
      const before = of('lab-time').length
      child.stdin.write(`skip ${duration}\n`)
      const line = await until(() => alive(of('lab-time')[before]), 'the lab to skip', STOP_MS)
      if (line['ok'] !== true) throw new Error(`the lab did not skip: ${String(line['error'])}`)
    },
    processorMs: () => summed(child.pid, processorMsOf),
    residentBytes: () => summed(child.pid, residentBytesOf),
    memory: () => memoryUnder(child.pid),
    stateBytes: () => bytesUnder(home),
    runningSlots,
    told: () => [trouble.trim(), lastOf(stderr, TOLD_KEPT).trim()].filter(Boolean).join('\n'),
    startedMs,
    readyMs,
    stop: async () => {
      child.stdin.end()
      const timer = setTimeout(() => child.kill('SIGKILL'), profiling.stopMs)
      await ended(child)
      clearTimeout(timer)
    },
  }
}
