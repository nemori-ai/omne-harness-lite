import type {
  AimFound,
  ScheduleAims,
  ScheduleExecutorJob,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import {
  createExistingSessionExecutor,
  createNewSessionExecutor,
  type ExecutorCalls,
  type SessionStanding,
} from '@omne-harness/schedule-session'

export const TENANT = 'tenant-1'
export const OWNER = { kind: 'tenant', tenantId: TENANT, ownerId: 'owner-1' } as const
const NEW = { mode: 'new', agentDefinitionRef: 'coding', modes: {}, workspace: null }
const THERE = { mode: 'existing', sessionRef: 'session-9' }

export const jobOf = (mode: 'new' | 'existing', executionRef: string | null = null) =>
  ({
    owner: OWNER,
    jobId: 'job-1',
    scheduleId: 'sched-1',
    work: {
      kind: 'agent',
      instruction: 'as it was written',
      session: mode === 'new' ? NEW : THERE,
      materials: [],
      returnTo: null,
    } as unknown as ScheduleWork,
    executionRef,
    acceptedAt: '2026-11-26T00:00:00.000Z',
  }) as unknown as ScheduleExecutorJob

type Asked = Readonly<{ what: string; input: unknown }>
/** Two executors over sessions that are always there and at rest, and whoever sets aims as a test has them. */
export function world(
  there: Partial<ScheduleAims> | 'absent' | 'away' = {},
  prior: ExecutorCalls['prior'] = async () => ({
    kind: 'read',
    value: { jobId: 'job-0', session: 'session-0' },
  }),
  stands: Partial<SessionStanding> = {},
) {
  const asked: Asked[] = []
  const created: unknown[] = []
  const none: AimFound = { kind: 'none' }
  const aims: ScheduleAims = {
    check: async () => ({ kind: 'valid' }),
    set: async () => ({ kind: 'set', start: 'start-1' }),
    find: async () => ({ kind: 'read', value: none }),
    stop: async () => ({ kind: 'done', end: null }),
    opened: () => true,
    ...(typeof there === 'string' ? {} : there),
  }
  const noted: ScheduleAims = {
    check: input => (asked.push({ what: 'check', input }), aims.check(input)),
    set: input => (asked.push({ what: 'set', input }), aims.set(input)),
    find: input => (asked.push({ what: 'find', input }), aims.find(input)),
    stop: input => (asked.push({ what: 'stop', input }), aims.stop(input)),
    opened: input => (asked.push({ what: 'opened', input }), aims.opened(input)),
  }
  const adopted = { name: 'coding', version: 'v7' }
  const calls: ExecutorCalls = {
    principal: 'schedule',
    sessions: {
      definition: async () => ({ kind: 'read', value: true }),
      selectable: async () => ({ kind: 'read', value: null }),
      async create(input) {
        created.push(input)
        return { kind: 'created' }
      },
      standing: async ({ session }) => ({
        kind: 'read',
        value: {
          line: session,
          usable: true,
          quiet: true,
          free: true,
          run: null,
          adopted,
          ...stands,
        },
      }),
      stop: async () => 'stopped',
      roundAfter: async ({ session, after }) => ({
        kind: 'read',
        value: { session, after, run: 'run-1' },
      }),
      roundGoing: async ({ session }) => ({ kind: 'read', value: { session, inputs: ['in-1'] } }),
    },
    aims: () => (typeof there === 'string' ? there : noted),
    ...(prior !== undefined && { prior }),
  }
  const of = {
    new: createNewSessionExecutor(calls),
    existing: createExistingSessionExecutor(calls),
  }
  return { of, asked, created, sent: (what: string) => asked.filter(each => each.what === what) }
}
