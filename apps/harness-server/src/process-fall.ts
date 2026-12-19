import { readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { watchFalls, type Fall } from '@omne-harness/assembly-cordis'
import { unitNow } from './unit-context.ts'

/** Where a process that went down leaves what brought it down, for the next one to read once. */
export const PROCESS_FALL_FILE = 'process-fall.json'
/** The name under which a run reads the fall of the process before it; null when that one did not fall. */
export const LAST_FALL_KEY = 'harness-server.lastFall'

export type { Fall }

export type FallOwner = Readonly<{ role?: string | undefined; slot?: number | undefined }>

/** One file a role and slot: a process reads only the fall of the one that ran in its place. */
export function fallFileOf(owner: FallOwner = {}): string {
  if (owner.role === undefined) return PROCESS_FALL_FILE
  const slot = owner.slot === undefined ? '' : `-${String(owner.slot + 1)}`
  return `process-fall-${owner.role}${slot}.json`
}

/** The fall the last process left in this state directory; reading it takes it away. */
export function takeLastFall(stateRoot: string, owner: FallOwner = {}): Fall | null {
  const path = join(stateRoot, fallFileOf(owner))
  try {
    const kept = JSON.parse(readFileSync(path, 'utf8')) as Partial<Fall> | null
    rmSync(path, { force: true })
    if (kept === null || typeof kept.error !== 'string') return null
    return { who: typeof kept.who === 'string' ? kept.who : null, error: kept.error }
  } catch {
    return null
  }
}

export const keptFall = (fall: Fall): Fall & Readonly<{ unit: string | null; pid: number }> => ({
  ...fall,
  unit: unitNow() ?? null,
  pid: process.pid,
})

export function keepFall(stateRoot: string, owner: FallOwner, fall: Fall): void {
  const kept = JSON.stringify(keptFall(fall))
  writeFileSync(join(stateRoot, fallFileOf(owner)), kept, { mode: 0o600 })
}

type Kept = Readonly<{ pid?: unknown; unit?: unknown; error?: unknown }> | null

/** The unit the fall of this process was traced to, and the error it fell on, when it left them. */
export function tracedFallOf(
  stateRoot: string,
  owner: FallOwner,
  pid: number,
): Readonly<{ unit: string; error: string }> | undefined {
  try {
    const kept = JSON.parse(readFileSync(join(stateRoot, fallFileOf(owner)), 'utf8')) as Kept
    if (kept?.pid !== pid || typeof kept.unit !== 'string') return undefined
    return { unit: kept.unit, error: typeof kept.error === 'string' ? kept.error : '' }
  } catch {
    return undefined
  }
}

/** For the serve process alone: an exception nobody caught is kept with whom it is traced to, and the process leaves with 1. */
export function watchProcessFalls(stateRoot: string, owner: FallOwner = {}): () => void {
  return watchFalls({
    record(fall) {
      const traced = fall.who === null ? 'traced to nobody' : `traced to ${fall.who}`
      writeSync(2, `serve: uncaught: ${fall.error.split('\n')[0] ?? ''}; ${traced}\n`)
      try {
        keepFall(stateRoot, owner, fall)
      } catch {
        writeSync(2, 'serve: the fall was not kept\n')
      }
    },
    exit: code => process.exit(code),
  })
}
