import type { ProcessLease } from '@omne-harness/browser'
import {
  ABSENT,
  matchAsked,
  type Asked,
  type BodyHandle,
  type Locality,
} from '../../locality/index.ts'

export const PROCESSES_TOPIC = 'execution.browser.processes'

/** Checking one row asks a set at the holder of the tenant unit; an answer later than this is no answer. */
export const RUNNING_ASK_MS = 5_000

export type Seating =
  | Readonly<{ op: 'occupy'; seat: string; tenant: string }>
  | Readonly<{ op: 'vacate'; seat: string }>

export type Seated = 'held' | 'full' | 'vacated'

const SEATED: ReadonlySet<unknown> = new Set<Seated>(['held', 'full', 'vacated'])

function seatingOf(raw: unknown): Seating | undefined {
  const { op, seat, tenant } = Object(raw) as Record<string, unknown>
  if (typeof seat !== 'string') return undefined
  if (op === 'vacate') return { op, seat }
  return op === 'occupy' && typeof tenant === 'string' ? { op, seat, tenant } : undefined
}

/** A row goes only when the tenant's holder is down, or nobody has that seat; what cannot be told stays. */
const stillRunning = (asked: Asked<unknown>): boolean =>
  matchAsked(asked, {
    answered: () => true,
    absent: () => false,
    unavailable: diagnostic => diagnostic !== 'unit_holder_down',
    unknown: () => true,
  })

export type Running = (tenant: string, seat: string) => Promise<Asked<unknown>>

/** The browser processes of the machine, a row for each time one took a seat, counted at the holder of the system unit. */
export function machineProcesses(
  locality: Locality,
  max: number,
  running: Running,
): BodyHandle<Seating, Seated> {
  const occupied = new Map<string, string>()
  const occupy = async (seat: string, tenant: string): Promise<Seated> => {
    if (occupied.size >= max) {
      const checked = await Promise.all(
        [...occupied].map(async ([other, of]) => ({
          other,
          still: stillRunning(await running(of, other)),
        })),
      )
      for (const { other, still } of checked) if (!still) occupied.delete(other)
    }
    if (occupied.size >= max) return 'full'
    occupied.set(seat, tenant)
    return 'held'
  }
  return locality.body<Seating, Seated>(PROCESSES_TOPIC, () => ({ kind: 'system' }), {
    async answer(seating) {
      if (!(await locality.ownsSystem())) return ABSENT
      if (seating.op === 'occupy') return occupy(seating.seat, seating.tenant)
      occupied.delete(seating.seat)
      return 'vacated'
    },
    read: raw => (SEATED.has(raw) ? (raw as Seated) : undefined),
    unpackAsking: seatingOf,
    drop(unit) {
      if (unit.kind === 'system') occupied.clear()
    },
  })
}

/** The seats of one instance: each noted here before it is asked for, so that a check never finds it missing. */
export function seatLease(
  processes: () => BodyHandle<Seating, Seated> | undefined,
  seated: Set<string>,
  tenant: string,
  incarnation: string,
): ProcessLease {
  let taken = 0
  let held: string | undefined
  let released = false
  return {
    async acquire() {
      released = false
      const body = processes()
      if (body === undefined) return 'unreachable'
      taken += 1
      const seat = `${incarnation}.${String(taken)}`
      seated.add(seat)
      const asked = await body.ask({ op: 'occupy', seat, tenant })
      const got =
        asked.kind === 'answered' && asked.answer !== 'vacated' ? asked.answer : 'unreachable'
      if (got === 'held') {
        if (released) {
          seated.delete(seat)
          void processes()?.ask({ op: 'vacate', seat })
          return 'unreachable'
        }
        held = seat
      } else seated.delete(seat)
      return got
    },
    async release() {
      released = true
      const seat = held
      held = undefined
      if (seat === undefined) return
      seated.delete(seat)
      void processes()?.ask({ op: 'vacate', seat })
    },
  }
}
