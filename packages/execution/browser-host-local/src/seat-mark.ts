import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SeatTrip } from '@omne-harness/browser'

const TRIPS: ReadonlySet<unknown> = new Set<SeatTrip>([
  'became-active',
  'window-shown',
  'pasteboard-changed',
  'self-check-failed',
])

export const SEAT_MARK_FILE = 'browser-seat.json'
export const SEAT_MARK_POLL_MS = 500

/** The machine-wide fact that a browser touched the person's seat in this server run; earlier runs do not count. */
export interface SeatMark {
  read(): SeatTrip | undefined
  write(which: SeatTrip, at: string): void
  watch(seen: (which: SeatTrip) => void): () => void
}

export type SeatMarkTimers = { every(ms: number, run: () => void): () => void }

const systemTimers: SeatMarkTimers = {
  every(ms, run) {
    const timer = setInterval(run, ms)
    timer.unref()
    return () => clearInterval(timer)
  },
}

export function seatMarkAt(
  stateDirectory: string,
  run: string,
  timers: SeatMarkTimers = systemTimers,
): SeatMark {
  const file = join(stateDirectory, SEAT_MARK_FILE)
  const read = (): SeatTrip | undefined => {
    let recorded: unknown
    try {
      recorded = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return undefined
    }
    const { run: of, which } = Object(recorded) as Record<string, unknown>
    return of === run && TRIPS.has(which) ? (which as SeatTrip) : undefined
  }
  return {
    read,
    write(which, at) {
      if (read() !== undefined) return
      mkdirSync(stateDirectory, { recursive: true })
      const pending = `${file}.${String(process.pid)}.tmp`
      writeFileSync(pending, `${JSON.stringify({ run, which, at })}\n`)
      renameSync(pending, file)
    },
    watch(seen) {
      let told = false
      return timers.every(SEAT_MARK_POLL_MS, () => {
        const which = told ? undefined : read()
        if (which === undefined) return
        told = true
        seen(which)
      })
    },
  }
}
