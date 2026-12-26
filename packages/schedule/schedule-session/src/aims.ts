import type {
  AimCheck,
  AimEnd,
  AimFound,
  AimSet,
  ScheduleAims,
} from '@omne-harness/schedule-contract'
import { aimOperationOf, type JobIdentities } from './identities.ts'
import type { ExecutorCalls, Read } from './ports.ts'

export const NO_AIMS = 'nothing here can give the work of a session an aim'
export const AIMS_AWAY = 'what gives the work of a session its aim is not here now'

const UNAVAILABLE = { kind: 'unavailable' } as const
const UNKNOWN = { kind: 'unknown' } as const

/** The aims of Jobs, asked at each use of whoever is there. One that throws is not known; nobody there is told from one that is away. */
export function aimsOfJobs({ principal, aims, prior }: ExecutorCalls) {
  const at = ({ tenant, session, aim }: JobIdentities) => ({
    principal,
    tenant,
    session,
    operation: aim,
  })
  async function asked<T>(ask: (there: ScheduleAims) => Promise<T>, otherwise: T): Promise<T> {
    const there = aims()
    if (typeof there === 'string') return otherwise
    return ask(there).catch(() => otherwise)
  }
  async function priorOf(tenant: string, scheduleId: string | null, jobId: string) {
    if (scheduleId === null || prior === undefined) return null
    const read = await prior({ tenant, scheduleId, jobId }).catch(() => UNAVAILABLE)
    return read.kind !== 'read' || read.value === null
      ? null
      : { session: read.value.session, operation: aimOperationOf(read.value.jobId) }
  }
  return {
    /** Why no aim can be set now; null when whoever sets them is there. */
    missing(): typeof NO_AIMS | typeof AIMS_AWAY | null {
      const there = aims()
      if (there === 'absent') return NO_AIMS
      return there === 'away' ? AIMS_AWAY : null
    },
    check: (tenant: string | null, instruction: unknown) =>
      asked<AimCheck>(there => there.check({ tenant, instruction }), {
        kind: 'unavailable',
        reason: AIMS_AWAY,
      }),
    find: (ids: JobIdentities) => asked<Read<AimFound>>(there => there.find(at(ids)), UNAVAILABLE),
    async set(
      ids: JobIdentities,
      job: Readonly<{ scheduleId: string | null; jobId: string }>,
      instruction: unknown,
    ): Promise<AimSet> {
      const before = await priorOf(ids.tenant, job.scheduleId, job.jobId)
      const input = { ...at(ids), by: ids.by, instruction, prior: before }
      return asked<AimSet>(there => there.set(input), UNKNOWN)
    },
    stop: (ids: JobIdentities, how: 'cancel' | 'abort') =>
      asked<Readonly<{ kind: 'done'; end: AimEnd | null }> | typeof UNKNOWN>(
        there => there.stop({ ...at(ids), how }),
        UNKNOWN,
      ),
    /** Whether the round going there now is the one the setting opened; null when it cannot be told. */
    opened(
      round: Readonly<{
        tenant: string
        session: string
        start: string
        inputs: readonly string[]
      }>,
    ): boolean | null {
      const there = aims()
      return typeof there === 'string' ? null : there.opened(round)
    },
  }
}
export type AimsOfJobs = ReturnType<typeof aimsOfJobs>
