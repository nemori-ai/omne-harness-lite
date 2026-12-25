import {
  createGoals,
  type CommitCommand,
  type DecisionAsk,
  type GoalHistory,
  type PortRead,
  type WorkLine,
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
  createWorkLines,
  type SessionFailure,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  createGoalCalls,
  createGoalHistory,
  createGoalLines,
  createGoalSessions,
  HANDED_OFF,
  type DescribeCall,
  type SessionCalls,
} from '../src/index.ts'
import { TENANT, work } from './world.ts'

type GoalCaller = DecisionAsk['caller']
type GoalRecord = CommitCommand['next']

export const OWNER: GoalCaller = { tenant: TENANT, subject: 'owner' }
export const AGENT: GoalCaller = { tenant: TENANT, subject: 'agent' }

type Entry = Readonly<{ id: string; kind: string; payload: unknown }>
type Log = { entries: Entry[]; next: string | null; created: boolean; taken: Set<string> }
type Given = Readonly<{ writes?: string; runs?: string; exit?: number; shows?: string }>

const textOf = (payload: unknown): string =>
  (payload as { message: { blocks: { text?: string }[] } }).message.blocks
    .map(block => block.text ?? '')
    .join('')

const describe: DescribeCall = ({ tool, arguments: given, result }) => {
  const { writes, runs, exit } = given as Given
  const path = writes ?? null
  return {
    tool,
    command: runs ?? null,
    path,
    exit: runs === undefined ? null : (exit ?? 0),
    output: result,
    writes: path !== null,
  }
}

/** Sessions with histories of their own, read page by page through the adapters a goal reads them with, and the registry of goals over them. */
export function lineWorld(pageSize = 4) {
  const logs = new Map<string, Log>()
  const pagesRead: string[] = []
  const state = { drives: false, loseNextAnswer: false }
  const logOf = (session: string): Log => {
    const found = logs.get(session)
    if (found === undefined) throw new Error(`no session ${session}`)
    return found
  }
  const append = (session: string, kind: string, payload: unknown = {}): string => {
    const { entries } = logOf(session)
    const id = String(entries.length + 1)
    entries.push({ id, kind, payload })
    return id
  }
  const said = (session: string, role: string, text: string) =>
    append(session, `message.${role}`, { message: { role, blocks: [{ kind: 'text', text }] } })
  const has = (session: string) => logs.get(session)?.created === true

  const partOf = (session: string, closed: boolean): readonly Entry[] => {
    const { entries } = logOf(session)
    const end = entries.findIndex(entry => entry.kind === HANDED_OFF)
    return closed && end !== -1 ? entries.slice(0, end) : entries
  }
  const pageAfter =
    (kinds: readonly string[]): SessionCalls['callsAfter'] =>
    async ({ session, after, cursor }) => {
      pagesRead.push(session)
      const wanted = logOf(session).entries.filter(
        entry => Number(entry.id) > Number(after ?? 0) && kinds.includes(entry.kind),
      )
      const from = Number(cursor ?? 0)
      const next = from + pageSize < wanted.length ? String(from + pageSize) : null
      return { kind: 'read', value: { entries: wanted.slice(from, from + pageSize), next } }
    }
  const failed = (failure: object) => ({ failure: failure as SessionFailure })

  const chainTo = (session: string): readonly string[] => {
    const before = [...logs].find(([, log]) => log.next === session)
    return before === undefined ? [] : [...chainTo(before[0]), before[0]]
  }
  const recordOf = (session: string): WorkSnapshot => {
    const chain = chainTo(session)
    const { next } = logOf(session)
    const relation = { kind: 'handoff', origin: chain.at(-1), chain }
    const took = chain.length === 0 ? {} : { line: chain[0], relation }
    return work({ session, ...took, ...(next === null ? {} : { continuedBy: next }) } as never)
  }
  const lines = createWorkLines<unknown>({
    read: async ({ session }) => (has(session) ? recordOf(session) : 'none'),
    async accept({ session, operation, value }) {
      const log = logs.get(session)
      if (log?.created !== true) return failed({ kind: 'denied' })
      if (!log.taken.has(operation)) {
        if (log.next !== null) return failed({ kind: 'continued', successor: log.next })
        log.taken.add(operation)
        said(session, 'system_reminder', textOf(value))
      }
      const lost = state.loseNextAnswer
      state.loseNextAnswer = false
      return lost ? failed({ kind: 'commit-unknown', operation }) : { ok: null }
    },
    fate: async () => failed({ kind: 'denied' }),
    cancelRun: async () => ({ ok: null }),
  })
  const calls: SessionCalls = {
    lines: { ...lines, send: request => lines.send({ principal: 'goal', ...request }) },
    head: async ({ session }) => ({
      kind: 'read',
      value:
        logOf(session).entries.findLast(entry => entry.kind.startsWith('message.'))?.id ?? null,
    }),
    drives: async () => ({ kind: 'read', value: state.drives }),
    async opened({ session, closed }) {
      const part = partOf(session, closed)
      const run = part.findLastIndex(entry => entry.kind === 'run.started')
      const input = part.slice(0, Math.max(run, 0)).at(-1)
      if (input === undefined) return { kind: 'read', value: null }
      const value = { since: input.id, text: textOf(input.payload), run: String(run + 1) }
      return { kind: 'read', value }
    },
    firstRun: async ({ session }) => ({
      kind: 'read',
      value: logOf(session).entries.find(entry => entry.kind === 'run.started')?.id ?? null,
    }),
    async asked({ session, closed }) {
      const own = partOf(session, closed).findLast(entry => entry.kind === 'message.user')
      const value = own === undefined ? null : { at: own.id, text: textOf(own.payload) }
      return { kind: 'read', value }
    },
    where: async () => ({ kind: 'read', value: null }),
    resultsAfter: pageAfter(['message.tool', HANDED_OFF]),
    callsAfter: pageAfter(['message.assistant', 'message.tool', HANDED_OFF]),
  }

  const goalLines = createGoalLines(calls.lines)
  const store = createMemoryGoalStore()
  const authority = fakeAuthority()
  authority.answer((_action, caller) => (caller === OWNER ? 'permitted' : 'permitted-as-its-work'))
  const [decisions, examining, cards] = [fakeDecisions(), fakeExamining(), fakeCards()]
  const history: GoalHistory = createGoalHistory(calls, describe)
  let tick = 0
  const goals = createGoals({
    store,
    authority,
    lines: goalLines,
    sessions: createGoalSessions(calls, async () => undefined),
    cards,
    calls: createGoalCalls(calls),
    history,
    decisions,
    judging: fakeJudging(),
    examining,
    clock: { now: () => new Date(1_800_000_000_000 + (tick += 1)).toISOString() },
    hints: { wake: () => {} },
  })

  return {
    goals,
    store,
    lines: goalLines,
    history,
    decisions,
    examining,
    cards,
    state,
    pagesRead,
    record: (): GoalRecord => {
      const row = store.rows(TENANT).at(-1)
      if (row === undefined) throw new Error('no goal')
      return row
    },
    entriesOf: (session: string, kind: string) =>
      logOf(session).entries.filter(entry => entry.kind === kind),
    open(session: string) {
      const log = logs.get(session) ?? {
        entries: [],
        next: null,
        created: true,
        taken: new Set<string>(),
      }
      logs.set(session, { ...log, created: true })
      return session
    },
    says: (session: string, text: string) => said(session, 'user', text),
    answers: (session: string, text: string) => said(session, 'assistant', text),
    runs: (session: string) => append(session, 'run.started'),
    /** One tool call of the agent, asked for and answered. */
    calls(session: string, id: string, given: Given) {
      const value = Object.entries(given).map(([key, item]) => ({
        key,
        value:
          typeof item === 'number'
            ? { kind: 'number', lexeme: String(item) }
            : { kind: 'string', value: item },
      }))
      const asked = {
        kind: 'tool_call',
        callId: id,
        name: given.writes === undefined ? 'Shell' : 'Files write',
        arguments: { kind: 'object', entries: value },
      }
      append(session, 'message.assistant', { message: { role: 'assistant', blocks: [asked] } })
      const shown = [
        { kind: 'tool_result', callId: id },
        { kind: 'text', text: given.shows ?? '' },
      ]
      append(session, 'message.tool', { message: { role: 'tool', blocks: shown } })
    },
    /** The session hands its work on; `created` false: the next one is recorded and not there yet. */
    handsOn(from: string, to: string, { created = true, baton = 'BATON' } = {}) {
      append(from, HANDED_OFF)
      const log = logOf(from)
      log.next = to
      logs.set(to, { entries: [], next: null, created, taken: new Set() })
      said(to, 'system_reminder', baton)
      return to
    },
  }
}
export type LineWorld = ReturnType<typeof lineWorld>

export const lineOf = async (w: LineWorld, session: string): Promise<WorkLine> => {
  const read: PortRead<WorkLine> = await w.lines.read(TENANT, session as SessionId)
  if (read.kind !== 'read') throw new Error('no line')
  return read.value
}

export function value<T>(
  outcome:
    | Readonly<{ kind: 'done'; value: T }>
    | Readonly<{ kind: 'refused' | 'basis-unavailable' | 'unknown' }>,
): T {
  if (outcome.kind !== 'done') throw new Error(`expected done, got ${JSON.stringify(outcome)}`)
  return outcome.value
}
type Written = Parameters<LineWorld['goals']['write']>[1]
export type GoalDraft = Extract<Written['proposal'], { kind: 'set' }>['draft']
