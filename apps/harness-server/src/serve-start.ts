import type { Plugin } from '@deepseek-ai/cordis'
import type { DurableProbe } from '@omne-harness/sql-contract'
import { probeDurableFiles } from '@omne-harness/sqlite-provider'
import {
  DEFAULT_DEPENDENCY_DEADLINE_MS,
  DEFAULT_ROOT_DISPOSAL_DEADLINE_MS,
} from './local/operator-defaults.ts'
import type { HostFilesRuntime } from './host-files.ts'
import { parseExecutionHostRowConfig } from './rows/execution-host/config.ts'
import type { ScreenChoice } from './rows/execution-host/index.ts'
import type { Role } from './types.ts'
import type { S0Record } from './record-writer.ts'

export type DurabilityProbe = DurableProbe | Readonly<{ unreadable: string }>

export function sealedAfterShutdownResult(
  write: (record: S0Record) => void,
  stderr: (line: string) => void,
): (record: S0Record) => void {
  let sealed = false
  return record => {
    if (sealed) {
      stderr(JSON.stringify(record))
      return
    }
    write(record)
    if (record.kind === 'shutdown-result') sealed = true
  }
}

export const watchOf = (
  options: Readonly<{
    stop: AbortSignal
    stderr: (line: string) => void
    dependencyDeadlineMs?: number
    readinessTimeoutMs: number
  }>,
) => ({
  stop: options.stop,
  stderr: options.stderr,
  dependencyDeadlineMs: options.dependencyDeadlineMs ?? DEFAULT_DEPENDENCY_DEADLINE_MS,
  startDeadlineMs: options.readinessTimeoutMs,
})

export const rootDeadlineOf = (options: Readonly<{ rootDisposalDeadlineMs?: number }>): number =>
  options.rootDisposalDeadlineMs ?? DEFAULT_ROOT_DISPOSAL_DEADLINE_MS

/** What a stop does about the calls in flight: says to the person that it waits, and goes by what they then ask. */
export const drainingOf = (
  { drainDeadlineMs, stopNow }: Readonly<{ drainDeadlineMs?: number; stopNow?: AbortSignal }>,
  say: (line: string) => void,
) => ({
  ...(drainDeadlineMs === undefined ? {} : { drainMs: drainDeadlineMs }),
  ...(stopNow === undefined ? {} : { stopNow }),
  waitsFor: (calls: number, withinMs: number) => {
    const again =
      process.platform === 'win32' ? '' : '; stop again not to wait, and what they answer is lost'
    say(
      `waiting for ${String(calls)} model call(s) in flight to end, at most ${String(Math.ceil(withinMs / 1000))} s${again}`,
    )
  },
})

export function noopHostFiles(): HostFilesRuntime {
  return {
    domain: {} as HostFilesRuntime['domain'],
    request: async () => ({ kind: 'unavailable' }),
    start: () => {},
    stopPeriodic: () => {},
    close: async () => {},
    finish: async () => ({ kind: 'unavailable', diagnostic: 'maintenance-failed' }),
  } as HostFilesRuntime
}

export function waitsForStorage(
  env: NodeJS.ProcessEnv = process.env,
  send: unknown = process.send,
): boolean {
  return env['OMNE_WAIT_STORAGE_IPC'] === '1' && typeof send === 'function'
}

export function waitStorageReady(stop: AbortSignal): Promise<'ready' | 'stopped'> {
  return new Promise(resolve => {
    let settled = false
    const finish = (outcome: 'ready' | 'stopped'): void => {
      if (settled) return
      settled = true
      process.off('message', onMessage)
      process.off('disconnect', onDisconnect)
      stop.removeEventListener('abort', onAbort)
      resolve(outcome)
    }
    const onMessage = (said: unknown): void => {
      if (isStorageReady(said)) finish('ready')
    }
    const onDisconnect = (): void => finish('stopped')
    const onAbort = (): void => finish('stopped')
    if (stop.aborted) {
      finish('stopped')
      return
    }
    process.on('message', onMessage)
    process.once('disconnect', onDisconnect)
    stop.addEventListener('abort', onAbort, { once: true })
  })
}

const isStorageReady = (said: unknown): boolean =>
  (said as { control?: unknown } | null | undefined)?.control === 'storage-ready'

const probeObjectOf = (parsed: unknown): DurabilityProbe | undefined =>
  typeof parsed === 'object' && parsed !== null ? (parsed as DurabilityProbe) : undefined

export function durabilityFromEnv(raw: string | undefined): DurabilityProbe | undefined {
  if (raw === undefined || raw === '') return undefined
  try {
    return probeObjectOf(JSON.parse(raw))
  } catch {
    return undefined
  }
}

export async function executionHostBindingOf(
  options: Readonly<{ role?: Role; hostScreen?: ScreenChoice }>,
  hostFiles: HostFilesRuntime,
) {
  if (options.role === 'storage') {
    return {
      plugin: { name: 'executionHost', apply() {} } as Plugin.Object,
      parseConfig: (value: unknown) => parseExecutionHostRowConfig(value),
    }
  }
  const { createExecutionHostBinding, systemSources } =
    await import('./rows/execution-host/index.ts')
  const system = systemSources(options.role === 'worker' ? process.ppid : process.pid)
  return createExecutionHostBinding(hostFiles, {
    screen: options.hostScreen?.screen ?? system.screen,
    devices: system.devices,
  })
}

export async function durabilityOf(
  options: Readonly<{ durabilityProbe?: DurabilityProbe; stateRoot: string }>,
) {
  if (options.durabilityProbe !== undefined) return options.durabilityProbe
  const fromEnv = durabilityFromEnv(process.env['OMNE_DURABILITY_PROBE'])
  if (fromEnv !== undefined) return fromEnv
  return probeDurableFiles(options.stateRoot).catch((error: unknown) => ({
    unreadable: String((error as { code?: unknown }).code ?? error),
  }))
}
