import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'
import { askControl } from '../control-port.ts'
import { resolveLocations } from './locations.ts'
import { UsageError } from './serve-command.ts'
import { serviceDeps, serviceStanding } from './service-command.ts'
import { readStartOutcome } from './start-outcome.ts'

export const STATUS_USAGE = 'usage: status [--state-root <abs dir>]'

/** How long the status waits for a serving process to answer: input bound, one control round trip. */
const ANSWER_WITHIN_MS = 5_000

type Line = Readonly<Record<string, unknown>>
export type StatusDeps = Readonly<{
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
  ask?: (stateRoot: string, asking: Line) => Promise<readonly Line[]>
  alive?: (pid: number) => boolean
  service?: () => Readonly<Record<string, unknown>>
}>

const aliveByPid = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const defaults: StatusDeps = { platform: process.platform, env: process.env, home: homedir() }

/** From the serving process itself, not the service manager; and the record of the last start.
 * Exit 0: a process serves. 3: none does. 2: usage. */
export async function statusCommand(
  argv: readonly string[],
  out: (line: string) => void,
  err: (line: string) => void,
  deps: StatusDeps = defaults,
): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { 'state-root': { type: 'string' } },
  })
  if (positionals.length !== 0) throw new UsageError('expected no arguments')
  let stateDir = values['state-root']
  if (stateDir !== undefined && !isAbsolute(stateDir))
    throw new UsageError('--state-root must be an absolute path')
  if (stateDir === undefined) {
    const located = resolveLocations(deps)
    if (located.kind === 'refused') {
      err(`status: ${located.message}`)
      return 2
    }
    stateDir = located.locations.stateDir
  }
  const ask = deps.ask ?? askControl
  let timer: ReturnType<typeof setTimeout> | undefined
  const answered = await Promise.race([
    ask(stateDir, { op: 'status' }).catch(() => undefined),
    new Promise<'late'>(resolve => {
      timer = setTimeout(() => resolve('late'), ANSWER_WITHIN_MS)
    }),
  ])
  clearTimeout(timer)
  const serving =
    answered === 'late' || answered === undefined
      ? undefined
      : answered.find(line => line['kind'] === 'status')
  const lastStart = readStartOutcome(stateDir)
  const alive = deps.alive ?? aliveByPid
  // A record that says it is up while its process is gone was left by a process that ended without one.
  const endedUnrecorded =
    lastStart !== undefined &&
    (lastStart.outcome === 'starting' || lastStart.outcome === 'serving') &&
    !alive(lastStart.pid)
  out(
    JSON.stringify({
      serving: serving !== undefined,
      ...(answered === 'late' ? { control: 'no answer within 5 s' } : {}),
      process: serving ?? null,
      lastStart: lastStart ?? null,
      service: (
        deps.service ??
        (() => serviceStanding({ ...serviceDeps(''), home: deps.home, platform: deps.platform }))
      )(),
      ...(endedUnrecorded ? { lastStartEnded: 'the process ended without recording how' } : {}),
    }),
  )
  return serving === undefined ? 3 : 0
}
