import {
  createGoals,
  type DecisionAsk,
  type GoalAuthority,
  type GoalDecisions,
} from '@omne-harness/goal'
import {
  createMemoryGoalStore,
  fakeAuthority,
  fakeCards,
  fakeDecisions,
  fakeExamining,
  fakeJudging,
} from '@omne-harness/goal/testing'
import {
  createGoalCalls,
  createGoalHistory,
  createGoalLines,
  createGoalSessions,
  HANDED_OFF,
  type SessionCalls,
} from '@omne-harness/goal-session'
import type { Domain, MakesDomain } from './play.ts'
import { TENANT, type Entry, type Fault, type SessionWorld } from './sessions.ts'

export const OWNER = { tenant: TENANT, subject: 'owner' }
export const AGENT = { tenant: TENANT, subject: 'agent' }
export const FILES = ['CHANGELOG.md', 'report.md'] as const
const DRAFTS = FILES.map(path => ({
  purpose: `写好 ${path}`,
  criteria: [{ statement: '写进了', evidence: { kind: 'file', path } }],
}))

type JudgeReply = Awaited<ReturnType<GoalDecisions['ask']>>
const replying = (holds: boolean, { request }: DecisionAsk): JudgeReply =>
  Object.fromEntries(
    Object.entries(request.questions).map(([name, asked]) => {
      const choice = holds ? 'holds' : 'fails'
      return asked.type === 'choice'
        ? [name, { type: 'choice', choice, probabilities: { [choice]: 0.97 } }]
        : [name, { type: 'boolean', probability: 0.01 }]
    }),
  ) as JudgeReply

const PAGE = 3
/** The histories of the sessions, read as the release reads them for goals. */
function goalCallsOver(sessions: SessionWorld, drives: boolean): SessionCalls {
  const partOf = (session: string, closed: boolean): readonly Entry[] => {
    const { entries } = sessions.seat(session)
    const end = entries.findIndex(({ kind }) => kind === HANDED_OFF)
    return closed && end !== -1 ? entries.slice(0, end) : entries
  }
  const pageAfter =
    (kinds: readonly string[]): SessionCalls['callsAfter'] =>
    async ({ session, after, cursor }) => {
      const wanted = sessions
        .seat(session)
        .entries.filter(({ id, kind }) => Number(id) > Number(after ?? 0) && kinds.includes(kind))
      const from = Number(cursor ?? 0)
      const next = from + PAGE < wanted.length ? String(from + PAGE) : null
      return { kind: 'read', value: { entries: wanted.slice(from, from + PAGE), next } }
    }
  const read = <T>(value: T) => ({ kind: 'read', value }) as const
  const wordsOf = (entry: Entry) =>
    (entry.payload as { message: { blocks: { text?: string }[] } }).message.blocks
      .map(({ text }) => text ?? '')
      .join('')
  return {
    lines: {
      ...sessions.lines,
      send: request => sessions.lines.send({ principal: 'goal', ...request }),
    },
    head: async ({ session }) =>
      read(
        sessions.seat(session).entries.findLast(({ kind }) => kind.startsWith('message.'))?.id ??
          null,
      ),
    drives: async () => read(drives),
    async opened({ session, closed }) {
      const part = partOf(session, closed)
      const run = part.findLastIndex(({ kind }) => kind === 'run.started')
      const input = part.slice(0, Math.max(run, 0)).at(-1)
      return read(
        input === undefined
          ? null
          : { since: input.id, text: wordsOf(input), run: part[run]?.id ?? '' },
      )
    },
    firstRun: async ({ session }) =>
      read(sessions.seat(session).entries.find(({ kind }) => kind === 'run.started')?.id ?? null),
    async asked({ session, closed }) {
      const own = partOf(session, closed).findLast(({ kind }) => kind === 'message.user')
      return read(own === undefined ? null : { at: own.id, text: wordsOf(own) })
    },
    where: async () => read(null),
    resultsAfter: pageAfter(['message.tool', HANDED_OFF]),
    callsAfter: pageAfter(['message.assistant', 'message.tool', HANDED_OFF]),
  }
}

/** The goals of the work over these sessions, by the domain itself and its adapters to Session. */
export function goalsOver(sessions: SessionWorld, fault: Fault | null, drives = false) {
  const calls = goalCallsOver(sessions, drives)
  const store = createMemoryGoalStore()
  const authority = fakeAuthority()
  const own: Awaited<ReturnType<GoalAuthority['decide']>> =
    fault === 'any-session-acts' ? 'permitted' : 'permitted-as-its-work'
  authority.answer((_action, { subject }) => (subject === 'agent' ? own : 'permitted'))
  const decisions = fakeDecisions()
  const verdict = { holds: false }
  decisions.answer(ask => replying(verdict.holds, ask))
  const cited = createGoalCalls(calls)
  let tick = 0
  const goals = createGoals({
    store,
    authority,
    lines: createGoalLines(calls.lines),
    sessions: createGoalSessions(calls, async () => undefined),
    cards: fakeCards(),
    calls: {
      async cited(...asked) {
        const found = await cited.cited(...asked)
        if (fault !== 'calls-without-segment' || found.kind !== 'read') return found
        const bare = found.value.map(({ given, ref }) => ({
          given,
          ref: ref.replace(/^s\d+/u, 's1'),
        }))
        return { kind: 'read', value: bare }
      },
    },
    history: createGoalHistory(calls, ({ tool, arguments: given, result }) => {
      const { path = null } = given as Readonly<{ path?: string }>
      return { tool, command: null, path, exit: null, output: result, writes: path !== null }
    }),
    decisions,
    judging: fakeJudging(),
    examining: fakeExamining(),
    clock: { now: () => new Date(1_800_000_000_000 + (tick += 1)).toISOString() },
    hints: { wake: () => {} },
  })
  return { goals, store, decisions, verdict }
}

/** What of a goal is not compared: when and how often it was written, and the digest that only says whether anything moved, which `stalled` counts. */
const UNCOMPARED = new Set(['at', 'version', 'seen'])
export const plain = (value: unknown, left: ReadonlySet<string> = UNCOMPARED): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, item: unknown) => {
      if (left.has(key)) return undefined
      return key === 'request' && typeof item === 'string' ? item.replace(/\/\d+$/u, '') : item
    }),
  )
/** A reminder may still be owed while the next session is made; that it comes, and once, is compared at the end. */
const answered = (value: unknown) => plain(value, new Set([...UNCOMPARED, 'wake']))

export const goalDomain =
  (drives: boolean): MakesDomain =>
  (sessions, fault): Domain => {
    const work = sessions.open('the work')
    const { goals, store, decisions, verdict } = goalsOver(sessions, fault, drives)
    const refs: string[] = []
    const command = (kind: 'pause' | 'resume' | 'cancel') => ({
      by: 'other' as const,
      does: async ({ at }: { at: string }) =>
        answered(await goals.command(OWNER, { session: at, command: { kind } })),
    })
    sessions.says(work, '开始')
    sessions.takesUp(work)
    return {
      work,
      acts: {
        set: {
          by: 'other',
          does: async ({ at, pick, step }) =>
            answered(
              await goals.write(OWNER, {
                session: at,
                operation: `op-${String(step)}`,
                proposal: { kind: 'set', draft: DRAFTS[pick % DRAFTS.length] },
                words: null,
                draftedBy: 'person',
                by: 'acc-1',
              }),
            ),
        },
        pause: command('pause'),
        resume: command('resume'),
        cancel: command('cancel'),
        read: { by: 'other', does: async ({ at }) => answered(await goals.read(OWNER, at)) },
        says: {
          by: 'agent',
          does: async ({ at, step }) => sessions.says(at, `第 ${String(step)} 句`),
        },
        works: {
          by: 'agent',
          async does({ at, pick }) {
            sessions.takesUp(at)
            const path = FILES[pick % FILES.length] ?? ''
            refs.push(sessions.calls(at, 'Files write', { path }, `wrote ${path}`).ref)
          },
        },
        cites: {
          by: 'agent',
          does: async ({ at, pick }) => {
            const ref = refs[pick % Math.max(refs.length, 1)] ?? 's1:call_1'
            const criteria = { A1: { status: 'claimed-done', refs: [ref], note: '' } }
            return answered(await goals.track(AGENT, { session: at, patch: { criteria } }))
          },
        },
        stops: {
          by: 'agent',
          async does({ at, pick, step }) {
            sessions.takesUp(at)
            verdict.holds = pick % 4 === 0
            const check = {
              session: at,
              call: `exec-${String(step)}`,
              candidate: 'complete',
            } as const
            const answer = await goals.observe(AGENT, check)
            if (answer.kind === 'done' && answer.value.kind === 'pass') sessions.rests(at)
            return answered(answer)
          },
        },
      },
      async strays({ at }) {
        const criteria = { A1: { status: 'claimed-done', refs: [], note: 'from the past' } }
        return goals.track(AGENT, { session: at, patch: { criteria } })
      },
      goesOn: () => goals.reconcile(TENANT),
      kept: () => ({
        goals: plain(store.rows(TENANT)),
        judged: decisions.asked.map(({ request }) => request),
      }),
    }
  }
