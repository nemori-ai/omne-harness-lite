import { ScheduleWorkSchema, type ScheduleExecutorJob } from '@omne-harness/schedule-contract'
import { createExistingSessionExecutor, type ExecutorCalls } from '@omne-harness/schedule-session'
import type { SessionId } from '@omne-harness/session-contract'
import { ownRound, standingOf, startInputOf } from '../../../src/rows/schedule-session/calls.ts'
import { AGENT, FILES, goalsOver, plain } from './goals.ts'
import type { Domain, MakesDomain } from './play.ts'
import { LEGAL, TENANT, type SessionWorld } from './sessions.ts'

const SCHEDULE = { tenant: TENANT, subject: 'schedule' }
const OWNER = { kind: 'tenant', tenantId: TENANT, ownerId: 'owner-1' } as const
const UNAVAILABLE = { kind: 'unavailable' } as const

type Goals = ReturnType<typeof goalsOver>['goals']
/** What the release asks of Session and of goals for a Job, over these sessions. */
function callsOver({ lines }: SessionWorld, goals: Goals): ExecutorCalls {
  const stand = (session: string) =>
    lines.standing({ tenant: LEGAL, session: session as SessionId })
  const unused = async () => UNAVAILABLE
  return {
    sessions: {
      definition: unused,
      selectable: unused,
      roundAfter: unused,
      create: async () => ({ kind: 'unknown' }),
      async standing({ session }) {
        const at = await stand(session)
        if (at.kind === 'none') return { kind: 'read', value: null }
        return at.kind === 'work' ? { kind: 'read', value: standingOf(at) } : UNAVAILABLE
      },
      stop: ({ session, request, urgency }) =>
        lines.stop({
          tenant: LEGAL,
          session: session as SessionId,
          request,
          urgency: urgency === 'forced' ? 'force' : 'graceful',
        }),
      async opened({ session, request }) {
        const at = await stand(session)
        if (at.kind !== 'work') return UNAVAILABLE
        const { run } = at.work
        const start = startInputOf(LEGAL, at.session, request)
        return { kind: 'read', value: run.kind === 'active' ? ownRound(run.initial, start) : null }
      },
    },
    goals: {
      read: ({ session }) => goals.read(SCHEDULE, session),
      set: ({ session, operation, by, draft }) =>
        goals.write(SCHEDULE, {
          session,
          operation,
          by,
          proposal: { kind: 'set', draft },
          words: null,
          draftedBy: 'creator',
        }),
      command: ({ session, command }) =>
        goals.command(SCHEDULE, { session, command: { kind: command } }),
      rules: async () => ({ kind: 'read', value: { maxExaminations: 3, job: 'rerun' } }),
    },
  }
}

const workIn = (sessionRef: string) =>
  ScheduleWorkSchema.parse({
    kind: 'agent',
    instruction: {
      purpose: `写好 ${FILES[0]}`,
      criteria: [
        {
          statement: '写进了',
          evidence: { kind: 'file', path: FILES[0] },
          pass: { kind: 'shows', text: 'wrote' },
        },
      ],
      exits: [{ statement: '资料不全', kind: 'person', deliver: '写明缺什么', counts: 'failure' }],
    },
    session: { mode: 'existing', sessionRef },
    materials: [],
    returnTo: null,
    resultPolicy: {
      audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
      publication: { kind: 'provider', providerRef: 'publication:test' },
      resultSeriesId: null,
      attention: 'silent',
      archive: { kind: 'none' },
    },
  })

/** Jobs that run in the session of a work, while that work goes from session to session. */
export const jobDomain: MakesDomain = (sessions, fault): Domain => {
  const work = sessions.open('the work')
  const { goals, store, verdict } = goalsOver(sessions, fault)
  const executor = createExistingSessionExecutor(callsOver(sessions, goals))
  const jobs: ScheduleExecutorJob[] = []
  const on = async (pick: number, run: (job: ScheduleExecutorJob) => Promise<unknown>) => {
    const job = jobs[pick % Math.max(jobs.length, 1)]
    return job === undefined ? null : run(job)
  }
  return {
    work,
    acts: {
      starts: {
        by: 'other',
        async does({ at, step }) {
          const jobId = `job-${String(step)}` as ScheduleExecutorJob['jobId']
          const asked: ScheduleExecutorJob = {
            owner: OWNER,
            jobId,
            scheduleId: null,
            work: workIn(at),
            executionRef: null,
            acceptedAt: '2026-11-26T00:00:00.000Z' as ScheduleExecutorJob['acceptedAt'],
          }
          const answer = await executor.start(asked)
          if (answer.kind !== 'started') return answer
          const { executionRef } = answer
          jobs.push({ ...asked, executionRef })
          return answer
        },
      },
      looks: { by: 'other', does: ({ pick }) => on(pick, job => executor.inspect(job)) },
      stops: {
        by: 'other',
        does: ({ pick }) => on(pick, job => executor.requestStop(job, 'graceful')),
      },
      says: {
        by: 'agent',
        does: async ({ at, step }) => sessions.says(at, `第 ${String(step)} 句`),
      },
      works: {
        by: 'agent',
        async does({ at }) {
          if (sessions.headOf(at).run === null && !sessions.takesUp(at)) return
          sessions.calls(at, 'Files write', { path: FILES[0] }, `wrote ${FILES[0]}`)
        },
      },
      ends: {
        by: 'agent',
        async does({ at, pick, step }) {
          if (sessions.headOf(at).run === null) return null
          verdict.holds = pick % 2 === 0
          const check = {
            session: at,
            call: `exec-${String(step)}`,
            candidate: 'complete',
          } as const
          const answer = await goals.observe(AGENT, check)
          if (answer.kind === 'done' && answer.value.kind === 'pass') sessions.rests(at)
          return answer
        },
      },
    },
    goesOn: () => goals.reconcile(TENANT),
    kept: () => ({
      goals: plain(store.rows(TENANT)),
      stopped: sessions.state.stopped,
    }),
  }
}
