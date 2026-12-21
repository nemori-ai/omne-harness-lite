import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { parseArgs } from 'node:util'
import { resolveLocations, SERVER_HOME_ENV } from './locations.ts'
import { UsageError } from './serve-command.ts'
import { readSettings } from './settings.ts'

export const SERVICE_USAGE =
  'usage: service install [--install-root <abs dir>] [--distribution <abs json>] | service uninstall'

/** The one launchd job of this machine's server: installing again replaces it. */
export const SERVICE_LABEL = 'ai.nemori.omne.harness-server'

/** How long an install waits for the job it replaced to let go before it loads the new one: input bound. */
const RELOAD_WITHIN_MS = 60_000

type Run = (args: readonly string[]) => Readonly<{ code: number; stdout: string }>
export type ServiceDeps = Readonly<{
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
  uid: number
  /** `launchctl` with these arguments. */
  launchctl: Run
  /** The Node.js that runs the server, and this build's entry. */
  node: string
  bin: string
  sleep: (ms: number) => Promise<void>
  now: () => Date
}>

const runOf =
  (command: string): Run =>
  args => {
    const done = spawnSync(command, [...args], { encoding: 'utf8' })
    return { code: done.status ?? 1, stdout: `${done.stdout ?? ''}${done.stderr ?? ''}` }
  }

export const serviceDeps = (bin: string): ServiceDeps => ({
  platform: process.platform,
  env: process.env,
  home: homedir(),
  uid: userInfo().uid,
  launchctl: runOf('launchctl'),
  node: process.execPath,
  bin,
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  now: () => new Date(),
})

export const plistPath = (home: string): string =>
  join(home, 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`)

/** Where the server's own log goes: the user's log directory, or beside the state when the home is moved. */
export function logDirOf(deps: Pick<ServiceDeps, 'env' | 'home'>): string {
  const moved = deps.env[SERVER_HOME_ENV]
  return moved !== undefined && moved.trim() !== ''
    ? join(moved.trim(), 'logs')
    : join(deps.home, 'Library', 'Logs', 'OMNE')
}

const xml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/**
 * The launchd job: it runs `supervise`, which starts `serve` again by its exit code (2 not at all) with
 * backoff and a limit, and keeps the log bounded. launchd starts the supervisor again only when it
 * crashed: a supervisor that ended on its own did so because `serve` must not be started again.
 */
export function plistOf(
  deps: Pick<ServiceDeps, 'env' | 'home' | 'node' | 'bin'>,
  given: Readonly<{ installRoot?: string; distribution?: string }>,
): string {
  const logs = logDirOf(deps)
  const program = [
    deps.node,
    deps.bin,
    'supervise',
    ...(given.installRoot === undefined ? [] : ['--install-root', given.installRoot]),
    '--log-file',
    join(logs, 'server.log'),
    ...(given.distribution === undefined ? [] : ['--distribution', given.distribution]),
  ]
  const env: Record<string, string> = {
    PATH: deps.env['PATH'] ?? '/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: deps.home,
  }
  const moved = deps.env[SERVER_HOME_ENV]
  if (moved !== undefined && moved.trim() !== '') env[SERVER_HOME_ENV] = moved.trim()
  const strings = (items: readonly string[]) =>
    items.map(item => `    <string>${xml(item)}</string>`).join('\n')
  const pairs = Object.entries(env)
    .map(([key, value]) => `    <key>${xml(key)}</key>\n    <string>${xml(value)}</string>`)
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${strings(program)}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${pairs}
  </dict>
  <key>WorkingDirectory</key>
  <string>${xml(deps.home)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>Crashed</key>
    <true/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(join(logs, 'supervisor-crash.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(join(logs, 'supervisor-crash.log'))}</string>
</dict>
</plist>
`
}

const target = (deps: Pick<ServiceDeps, 'uid'>) => `gui/${String(deps.uid)}/${SERVICE_LABEL}`

/** What launchd says of the job now: whether it is loaded, and the process it runs. */
export function serviceStanding(
  deps: Pick<ServiceDeps, 'platform' | 'home' | 'uid' | 'launchctl'>,
): Readonly<Record<string, unknown>> {
  if (deps.platform !== 'darwin') return { manager: 'none', note: 'only macOS launchd is covered' }
  const file = plistPath(deps.home)
  if (!existsSync(file)) return { manager: 'launchd', label: SERVICE_LABEL, installed: false }
  const text = readFileSync(file, 'utf8')
  const block = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1] ?? ''
  const program = [...block.matchAll(/<string>([^<]*)<\/string>/g)].map(found =>
    (found[1] ?? '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'),
  )
  const printed = deps.launchctl(['print', target(deps)])
  const pid = /\n\s*pid = (\d+)/.exec(printed.stdout)?.[1]
  return {
    manager: 'launchd',
    label: SERVICE_LABEL,
    installed: true,
    plist: file,
    supervises: program[2] === 'supervise',
    program,
    loaded: printed.code === 0,
    ...(pid === undefined ? {} : { pid: Number(pid) }),
  }
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Installs, replaces or takes away this machine's one server job. Exit 0: done or already so. 1: this
 * machine is not set up, or launchd refused. 2: usage, or a platform the command does not cover.
 */
export async function serviceCommand(
  argv: readonly string[],
  out: (line: string) => void,
  err: (line: string) => void,
  deps: ServiceDeps,
): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { 'install-root': { type: 'string' }, distribution: { type: 'string' } },
  })
  const [action] = positionals
  if (positionals.length !== 1 || (action !== 'install' && action !== 'uninstall'))
    throw new UsageError('expected install or uninstall')
  if (deps.platform !== 'darwin') {
    err(
      `service: ${deps.platform} is not covered yet; run \`harness-server supervise\` under the system's service manager (apps/harness-server/SPEC.md 监督者)`,
    )
    return 2
  }
  const file = plistPath(deps.home)
  const loaded = () => deps.launchctl(['print', target(deps)]).code === 0
  if (action === 'uninstall') {
    if (loaded()) deps.launchctl(['bootout', target(deps)])
    rmSync(file, { force: true })
    out(JSON.stringify({ kind: 'service', outcome: 'uninstalled', plist: file }))
    return 0
  }
  const installRoot = values['install-root']
  const distribution = values.distribution
  for (const [flag, path] of [
    ['--install-root', installRoot],
    ['--distribution', distribution],
  ] as const)
    if (path !== undefined && !isAbsolute(path))
      throw new UsageError(`${flag} must be an absolute path`)
  if (distribution !== undefined && !isFile(distribution))
    throw new UsageError(`--distribution ${distribution} is not a file`)
  const located = resolveLocations(deps)
  if (located.kind === 'refused') {
    err(`service: ${located.message}`)
    return 1
  }
  if (readSettings(located.locations.settingsFile).kind !== 'read') {
    err('service: this machine has no valid server settings; run `harness-server setup` first')
    return 1
  }
  const text = plistOf(deps, {
    ...(installRoot === undefined ? {} : { installRoot }),
    ...(distribution === undefined ? {} : { distribution }),
  })
  const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined
  if (before === text && loaded()) {
    out(JSON.stringify({ kind: 'service', outcome: 'unchanged', plist: file }))
    return 0
  }
  if (before !== undefined && before !== text) {
    const kept = join(located.locations.configDir, 'service-backup')
    mkdirSync(kept, { recursive: true, mode: 0o700 })
    copyFileSync(
      file,
      join(kept, `${SERVICE_LABEL}.${deps.now().toISOString().replaceAll(':', '-')}.plist`),
    )
  }
  if (loaded()) deps.launchctl(['bootout', target(deps)])
  mkdirSync(join(deps.home, 'Library', 'LaunchAgents'), { recursive: true })
  mkdirSync(logDirOf(deps), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${String(process.pid)}.tmp`
  writeFileSync(temporary, text, { mode: 0o644 })
  renameSync(temporary, file)
  // The job it replaced may still be stopping its server: launchd refuses the new one until it is gone.
  const deadline = deps.now().getTime() + RELOAD_WITHIN_MS
  for (;;) {
    const booted = deps.launchctl(['bootstrap', `gui/${String(deps.uid)}`, file])
    if (booted.code === 0) break
    if (deps.now().getTime() >= deadline) {
      err(`service: launchd did not load ${file}: ${booted.stdout.trim()}`)
      return 1
    }
    await deps.sleep(1_000)
  }
  out(
    JSON.stringify({
      kind: 'service',
      outcome: before === undefined ? 'installed' : 'replaced',
      plist: file,
      log: join(logDirOf(deps), 'server.log'),
    }),
  )
  return 0
}
