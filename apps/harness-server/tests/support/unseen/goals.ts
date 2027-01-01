import { DEFAULT_GOAL_LIMITS } from '@omne-harness/goal-contract'
import { createGoals, type DecisionAsk, type GoalDecisions } from '@omne-harness/goal'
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
  createGoalSessions,
  type SessionCalls,
} from '@omne-harness/goal-session'
import { OPENED } from '@omne-harness/session-reading'
import type { Domain, MakesDomain } from './play.ts'
import { TENANT, type Entry, type SessionWorld } from './sessions.ts'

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
        : [name, { type: 'noul', noul: 0.01 }]
    }),
  )

const PAGE = 3
const SHOWN = ['message.user', 'message.assistant', 'message.tool', 'message.system_reminder']
/** The histories of the sessions, read as the release reads them for goals. */
function goalCallsOver(sessions: SessionWorld, drives: boolean): SessionCalls {
  const pageAfter =
    (kinds: readonly string[]): SessionCalls['callsAfter'] =>
    async ({ session, after, cursor }) => {
      const entries = sessions.entriesOf(session)
      const wanted = entries.filter(
        ({ id, kind }) => Number(id) > Number(after ?? 0) && kinds.includes(kind),
      )
      const from = Number(cursor ?? 0)
      const next = from + PAGE < wanted.length ? String(from + PAGE) : null
      const page = wanted.slice(from, from + PAGE)
      const segment = sessions.segmentAt(entries, page[0]?.id ?? 'Infinity')
      return read({ entries: page, next, segment })
    }
  const read = <T>(value: T) => ({ kind: 'read', value }) as const
  const pagesBack =
    (kinds: readonly string[]): SessionCalls['resultsBack'] =>
    async ({ session, cursor }) => {
      const entries = sessions.entriesOf(session)
      const wanted = entries.filter(({ kind }) => kinds.includes(kind))
      const upto = cursor === null ? wanted.length : Number(cursor)
      const from = Math.max(0, upto - PAGE)
      const page = wanted.slice(from, upto)
      const segment = sessions.segmentAt(entries, page[0]?.id ?? 'Infinity')
      return read({ entries: page, next: from === 0 ? null : String(from), segment })
    }
  const wordsOf = ({ payload }: Entry) =>
    (payload as { message: { blocks: { text?: string }[] } }).message.blocks
      .map(({ text }) => text ?? '')
      .join('')
  const latest = (session: string, kinds: RegExp) =>
    sessions.entriesOf(session).findLast(({ kind }) => kinds.test(kind))
  return {
    work: sessions.work,
    head: async ({ session }) => read(latest(session, /^message\./u)?.id ?? null),
    drives: async () => read(drives),
    async opened({ session, run }) {
      const input = sessions.openedBy(session, run)
      return read(input === undefined ? null : { since: input.id, text: wordsOf(input) })
    },
    async begins({ session }) {
      const marks = sessions
        .entriesOf(session)
        .filter(({ kind }) => [OPENED, 'run.started'].includes(kind))
      return read(marks.at(-2)?.kind === OPENED)
    },
    async asked({ session }) {
      const own = latest(session, /^message\.user$/u)
      return read(own === undefined ? null : { at: own.id, text: wordsOf(own) })
    },
    failure: async () => read(null),
    where: async () => read(null),
    resultsAfter: pageAfter(['message.tool', OPENED]),
    resultsBack: pagesBack([...SHOWN, OPENED]),
    callsAfter: pageAfter(['message.assistant', 'message.tool', OPENED]),
  }
}

/** The goals of the work over these sessions, by the domain itself and its adapters to Session. */
export function goalsOver(sessions: SessionWorld, drives = false) {
  const calls = goalCallsOver(sessions, drives)
  const store = createMemoryGoalStore()
  const decisions = fakeDecisions()
  const verdict = { holds: false }
  decisions.answer(ask => replying(verdict.holds, ask))
  let tick = 0
  const goals = createGoals({
    store,
    authority: fakeAuthority(),
    sessions: createGoalSessions(calls, async () => undefined),
    cards: fakeCards(),
    calls: createGoalCalls(calls),
    history: createGoalHistory(calls, {
      ofCall({ tool, arguments: given, result }) {
        const { path = null } = given as Readonly<{ path?: string }>
        return { tool, command: null, path, exit: null, output: result, writes: path !== null }
      },
    }),
    decisions,
    judging: fakeJudging(),
    examining: fakeExamining(),
    clock: { now: () => new Date(1_800_000_000_000 + (tick += 1)).toISOString() },
    limits: DEFAULT_GOAL_LIMITS,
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
  async (sessions): Promise<Domain> => {
    const work = await sessions.open('the work')
    const { goals, store, decisions, verdict } = goalsOver(sessions, drives)
    const refs: string[] = []
    const command = (kind: 'pause' | 'resume' | 'cancel') => ({
      by: 'other' as const,
      does: async ({ at }: { at: string }) =>
        answered(await goals.command(OWNER, { session: at, command: { kind } })),
    })
    await sessions.says(work, '开始')
    await sessions.takesUp(work)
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
          does: ({ at, step }) => sessions.says(at, `第 ${String(step)} 句`),
        },
        works: {
          by: 'agent',
          async does({ at, pick }) {
            await sessions.takesUp(at)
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
            await sessions.takesUp(at)
            verdict.holds = pick % 4 === 0
            const check = {
              session: at,
              call: `exec-${String(step)}`,
              execution: 'exec',
              candidate: 'complete',
            } as const
            const answer = await goals.observe(AGENT, check)
            if (answer.kind === 'done' && answer.value.kind === 'pass') await sessions.rests(at)
            return answered(answer)
          },
        },
      },
      goesOn: () => goals.reconcile(TENANT),
      kept: () => ({
        goals: plain(store.rows(TENANT)),
        judged: decisions.asked.map(({ request }) => request),
      }),
    }
  }
