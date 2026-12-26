import { createGoals } from '@omne-harness/goal'
import {
  createMemoryGoalStore,
  fakeAuthority,
  fakeCalls,
  fakeCards,
  fakeDecisions,
  fakeExamining,
  fakeHistory,
  fakeJudging,
  fakeLines,
  fakeSessions,
} from '@omne-harness/goal/testing'
import {
  GoalRecordSchema,
  type GoalCaller,
  type GoalDraft,
  type GoalOutcome,
  type Goals,
} from '@omne-harness/goal-contract'
import { encodePosition } from '@omne-harness/goal-session'
import { createGoalAims, type GoalAimsPorts } from '@omne-harness/goal-schedule'
import {
  ScheduleWorkSchema,
  type ScheduleExecutorJob,
  type ScheduleWork,
} from '@omne-harness/schedule-contract'
import {
  createExistingSessionExecutor,
  createNewSessionExecutor,
  identitiesOf,
  type Created,
  type ExecutorCalls,
  type PriorJob,
  type SessionStanding,
} from '@omne-harness/schedule-session'

export const TENANT = 'tenant-1'
export const OWNER = { kind: 'tenant', tenantId: TENANT, ownerId: 'owner-1' } as const
const SCHEDULE: GoalCaller = { tenant: TENANT, subject: 'schedule' }

export const DRAFT: GoalDraft = {
  purpose: '把周报写进 report.md',
  criteria: [
    {
      statement: '周报写进了 report.md',
      evidence: { kind: 'file', path: 'report.md' },
      pass: { kind: 'shows', text: '有本周的三件事' },
    },
  ],
  exits: [
    { statement: '资料不全', kind: 'person', deliver: '写明缺什么', counts: 'failure' },
    { statement: '本周没有事', kind: 'person', deliver: '写一句没有', counts: 'success' },
  ],
}

export function workOf(change: Record<string, unknown> = {}): ScheduleWork {
  return ScheduleWorkSchema.parse({
    kind: 'agent',
    instruction: DRAFT,
    session: {
      mode: 'new',
      agentDefinitionRef: 'coding',
      modes: {
        permission: 'never',
        environmentAdoptionRef: 'adoption:1',
        collaboration: 'auto-drive',
      },
      workspace: null,
    },
    materials: [],
    returnTo: null,
    resultPolicy: {
      audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
      publication: { kind: 'provider', providerRef: 'publication:test' },
      resultSeriesId: null,
      attention: 'silent',
      archive: { kind: 'none' },
    },
    ...change,
  })
}

export function jobOf(change: Partial<ScheduleExecutorJob> = {}): ScheduleExecutorJob {
  return {
    owner: OWNER,
    jobId: 'job-1' as ScheduleExecutorJob['jobId'],
    scheduleId: null,
    work: workOf(),
    executionRef: null,
    acceptedAt: '2026-11-26T00:00:00.000Z' as ScheduleExecutorJob['acceptedAt'],
    ...change,
  }
}

const standingOf = (held: Held): Omit<SessionStanding, 'line'> => ({
  usable: held.usable,
  quiet: held.run === null && held.pending === 0 && held.background === 0,
  free: held.run === null && held.pending === 0 && held.background === 0,
  run: held.run,
  adopted: { name: 'coding', version: 'v7' },
})
type Held = {
  run: string | null
  pending: number
  background: number
  usable: boolean
  /** Who opened the run going: the goal's own start reminder, or another input. */
  opener: 'own' | 'other'
}
const REST: Held = { run: null, pending: 0, background: 0, usable: true, opener: 'own' }

/** The real goal domain over its memory store, each goal kept for a work, and sessions a test moves by hand. */
export function world() {
  const store = createMemoryGoalStore()
  const goalSessions = fakeSessions()
  const authority = fakeAuthority()
  const goalLines = fakeLines()
  let tick = 0
  const sessions = new Map<string, Held>()
  const rulesAsked: string[] = []
  /** The sessions of one work in order, by the first of them; a session that never handed off is not here. */
  const lines = new Map<string, readonly string[]>()
  const lineOf = (session: string) =>
    [...lines].find(([, segments]) => segments.includes(session))?.[0] ?? session
  const headOf = (session: string) => lines.get(lineOf(session))?.at(-1) ?? session
  /** Whether a goal set from now on begins at the start of the history: no position stands before the work. */
  const origin = { first: false }
  const hooks: {
    handed?: (held: Held) => void
    /** Runs after the executor read the goal of a session and before it acts on what it read. */
    reading?: () => Promise<void>
    /** Runs when the executor asks who opened the run going, after the goal was set. */
    asking?: () => void
    /** What the settings of the tenant answer; the defaults when a test sets none. */
    rules?: Awaited<ReturnType<GoalAimsPorts['rules']>> | Error
  } = {}
  /** A reminder the goal hands over is an input the session holds until a run takes it. */
  const handing: typeof goalSessions = {
    ...goalSessions,
    /** A place in a history is told as the release tells it: the session, and the entry in it. */
    async facts(tenant, work) {
      const read = await goalSessions.facts(tenant, work)
      if (read.kind !== 'read' || read.value === null) return read
      const entry = origin.first ? null : read.value.moment
      const session = lineOf(work.line) as Parameters<typeof encodePosition>[0]['session']
      return { ...read, value: { ...read.value, moment: encodePosition({ session, entry }) } }
    },
    async wake(tenant, wake) {
      const answer = await goalSessions.wake(tenant, wake)
      const held = sessions.get(wake.session)
      if (answer === 'sent' && held !== undefined) held.pending += 1
      if (answer === 'sent' && held !== undefined) hooks.handed?.(held)
      return answer
    },
  }
  const goals = createGoals({
    store,
    authority,
    lines: goalLines,
    sessions: handing,
    cards: fakeCards(),
    calls: fakeCalls(),
    history: fakeHistory(),
    decisions: fakeDecisions(),
    judging: fakeJudging(),
    examining: fakeExamining(),
    clock: { now: () => `2026-11-26T00:00:${String((tick += 1)).padStart(2, '0')}.000Z` },
    hints: { wake: () => {} },
    changes: { changed: () => {} },
  })
  const definitions = new Set(['coding'])
  const badWorkspaces = new Set<string>()
  const priors = new Map<string, PriorJob>()
  /** The DRBs a new session can select: null when it can, else why not; one not here is not readable. */
  const drbs = new Map<string, string | null>()
  const made: unknown[] = []
  const stopped: unknown[] = []
  const ended = new Map<string, GoalOutcome>()
  const firstRuns = new Map<string, string>()
  const asked = { runs: [] as unknown[] }
  const faults = {
    runs: false as boolean | 'throws',
    definition: false,
    create: null as Created | null,
    standing: false,
    stop: false,
  }
  const reading: Goals['read'] = async (caller, session) => {
    const read = await goals.read(caller, session)
    await hooks.reading?.()
    const outcome = ended.get(lineOf(session))
    if (read.kind !== 'done' || read.value === null || outcome === undefined) return read
    const { attendance, generation, revision, rounds } = read.value.state
    const state = { status: 'settled', attendance, generation, revision, rounds, outcome }
    return { ...read, value: GoalRecordSchema.parse({ ...read.value, state, wake: null }) }
  }
  const goalAims = createGoalAims({
    goals: () => ({ ...goals, read: reading }),
    async rules(tenant) {
      rulesAsked.push(tenant)
      if (hooks.rules instanceof Error) throw hooks.rules
      return hooks.rules === undefined ? { maxExaminations: 3, job: 'rerun' } : hooks.rules
    },
  })
  /** The round a test moves says who opened it; which inputs that is told by is judged elsewhere. */
  const aims: typeof goalAims = { ...goalAims, opened: ({ inputs }) => inputs[0] === 'own' }
  const calls: ExecutorCalls = {
    principal: SCHEDULE.subject,
    sessions: {
      async definition({ agent }) {
        return faults.definition
          ? { kind: 'unavailable' }
          : { kind: 'read', value: definitions.has(agent) }
      },
      async selectable({ drb }) {
        const answer = drbs.get(drb)
        return answer === undefined ? { kind: 'unavailable' } : { kind: 'read', value: answer }
      },
      async workspace({ workspace }) {
        return {
          kind: 'read',
          value: badWorkspaces.has(workspace.workspaceRef)
            ? 'invalid: workspace: not a workspace'
            : null,
        }
      },
      async create(input) {
        if (faults.create !== null) return faults.create
        made.push(input)
        if (!sessions.has(input.session)) {
          sessions.set(input.session, { ...REST })
          goalSessions.add(input.session, 'unattended')
        }
        return { kind: 'created' }
      },
      async standing({ session }) {
        if (faults.standing) return { kind: 'unavailable' }
        const head = headOf(session)
        const held = sessions.get(head)
        if (held === undefined)
          return head === session ? { kind: 'read', value: null } : { kind: 'unavailable' }
        return {
          kind: 'read',
          value: { line: lineOf(session), ...standingOf(held) },
        }
      },
      async stop({ session, ...asking }) {
        const head = headOf(session)
        const held = sessions.get(head)
        if (faults.stop) return 'later'
        if (held === undefined) return head === session ? 'stopped' : 'later'
        if (held.run === null) return held.pending + held.background > 0 ? 'later' : 'stopped'
        stopped.push({ ...asking, session: head, run: held.run })
        return 'asked'
      },
      async roundAfter(input) {
        asked.runs.push(input)
        if (faults.runs === 'throws') throw new Error('the history is down')
        if (faults.runs) return { kind: 'unavailable' }
        const { after } = input
        const [session = '', run = null] = [...firstRuns][0] ?? [...sessions.keys()]
        return { kind: 'read', value: { session, after, run: firstRuns.has(session) ? run : null } }
      },
      async roundGoing({ session }) {
        const held = sessions.get(headOf(session))
        if (faults.standing || held === undefined) return { kind: 'unavailable' }
        hooks.asking?.()
        const inputs = [held.opener]
        return { kind: 'read', value: held.run === null ? null : { session, inputs } }
      },
    },
    aims: () => aims,
    async prior({ scheduleId }) {
      return { kind: 'read', value: priors.get(scheduleId) ?? null }
    },
  }
  const session = (job = jobOf()) => identitiesOf(job)?.session ?? ''
  return {
    executor: createNewSessionExecutor(calls),
    askedRules: rulesAsked,
    existing: createExistingSessionExecutor(calls),
    hooks,
    /** A session that was there before any Job: a person's, or one nobody attends. */
    open(name: string, attendance: 'attended' | 'unattended' = 'attended') {
      sessions.set(name, { ...REST })
      goalSessions.add(name, attendance)
    },
    /** The session hands its work to another, which is not there before `arrives`. */
    handsOff(from: string, to: string) {
      const line = lineOf(from)
      lines.set(line, [...(lines.get(line) ?? [line]), to])
      goalLines.handOn(from, to, false)
    },
    arrives(name: string, change: Partial<Held> = {}) {
      const segments = lines.get(lineOf(name)) ?? []
      goalLines.handOn(segments.at(-2) ?? name, name)
      goalSessions.add(name, 'unattended')
      sessions.set(name, { ...REST, pending: 1, ...change })
    },
    at: (name: string, change: Partial<Held>) =>
      void Object.assign(sessions.get(name) ?? {}, change),
    goalOf: async (name: string) => {
      const read = await goals.read(SCHEDULE, name)
      if (read.kind !== 'done') throw new Error(JSON.stringify(read))
      return read.value
    },
    goals,
    store,
    authority,
    goalSessions,
    definitions,
    badWorkspaces,
    priors,
    drbs,
    made,
    stopped,
    faults,
    session,
    /** Moves the session of a Job: a run going, inputs waiting, calls in the background. */
    move: (change: Partial<Held>, job = jobOf()) =>
      void Object.assign(sessions.get(session(job)) ?? {}, change),
    goal: async (job = jobOf()) => {
      const read = await goals.read(SCHEDULE, session(job))
      if (read.kind !== 'done') throw new Error(JSON.stringify(read))
      return read.value
    },
    /** The goal of the Job reads as ended this way from now on: the ends only a judging reaches. */
    ended: (outcome: GoalOutcome, job = jobOf()) => void ended.set(session(job), outcome),
    endedIn: (name: string, outcome: GoalOutcome) => void ended.set(name, outcome),
    asked,
    startsAtTheBeginning: () => void (origin.first = true),
    /** The first run the session of a Job began after its goal was set. */
    ran: (run: string, job = jobOf()) => void firstRuns.set(session(job), run),
    settle: (command: Parameters<typeof goals.command>[1]['command'], job = jobOf()) =>
      goals.command({ tenant: TENANT, subject: 'owner' }, { session: session(job), command }),
  }
}
