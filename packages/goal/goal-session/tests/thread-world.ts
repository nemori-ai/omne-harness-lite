import {
  createGoals,
  type CommitCommand,
  type DecisionAsk,
  type GoalHistory,
} from '@omne-harness/goal'
import {
  createMemoryGoalStore,
  DEFAULT_GOAL_LIMITS,
  fakeAuthority,
  fakeCards,
  fakeDecisions,
  fakeExamining,
  fakeJudging,
} from '@omne-harness/goal/testing'
import { createWorkPort, type SessionFailure } from '@omne-harness/session-contract'
import { OPENED } from '@omne-harness/session-reading'
import {
  createGoalCalls,
  createGoalHistory,
  createGoalSessions,
  type DescribeCall,
  type SessionCalls,
} from '../src/index.ts'
import { SESSION, TENANT, work } from './world.ts'

type GoalCaller = DecisionAsk['caller']
type GoalRecord = CommitCommand['next']

export const OWNER: GoalCaller = { tenant: TENANT, subject: 'owner' }
export const AGENT: GoalCaller = { tenant: TENANT, subject: 'agent' }

type Entry = Readonly<{ id: string; kind: string; payload: unknown }>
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

/** One session with its history, read page by page through the adapters a goal reads it with, and the registry of goals over it. */
export function threadWorld(pageSize = 4) {
  const entries: Entry[] = []
  const taken = new Set<string>()
  const state = {
    drives: false,
    loseNextAnswer: false,
    segment: 1,
    runs: 0,
    active: false,
    handed: [] as string[],
  }
  const append = (kind: string, payload: unknown = {}): string => {
    const id = String(entries.length + 1)
    entries.push({ id, kind, payload })
    return id
  }
  const said = (role: string, text: string) =>
    append(`message.${role}`, { message: { role, blocks: [{ kind: 'text', text }] } })
  const segmentAt = (entry: Entry | undefined): number => {
    const until = entry === undefined ? entries : entries.slice(0, entries.indexOf(entry) + 1)
    return 1 + until.filter(({ kind }) => kind === OPENED).length
  }
  const pageAfter =
    (kinds: readonly string[]): SessionCalls['callsAfter'] =>
    async ({ after, cursor }) => {
      const wanted = entries.filter(
        entry => Number(entry.id) > Number(after ?? 0) && [...kinds, OPENED].includes(entry.kind),
      )
      const from = Number(cursor ?? 0)
      const next = from + pageSize < wanted.length ? String(from + pageSize) : null
      const segment = segmentAt(wanted[from])
      return {
        kind: 'read',
        value: { entries: wanted.slice(from, from + pageSize), next, segment },
      }
    }
  const pageBack: SessionCalls['resultsBack'] = async ({ cursor }) => {
    const wanted = entries.filter(({ kind }) => kind === OPENED || kind.startsWith('message.'))
    const upto = cursor === null ? wanted.length : Number(cursor)
    const from = Math.max(0, upto - pageSize)
    const value = {
      entries: wanted.slice(from, upto),
      next: from === 0 ? null : String(from),
      segment: segmentAt(wanted[from]),
    }
    return { kind: 'read', value }
  }
  const failed = (failure: object) => ({ failure: failure as SessionFailure })

  const snapshot = () => {
    const { segment, active, handed, runs } = state
    const waits = handed.length > 0 && !active
    return work({
      run: active ? { kind: 'active', run: `run-${String(runs)}`, initial: [] } : { kind: 'none' },
      ...(segment === 1 ? {} : { segment: { ordinal: segment, from: '1' } }),
      ...(handed.length === 0 ? {} : { goingOn: { input: 'goes-on', runs: handed } }),
      ...(waits ? { pending: ['goes-on'] } : {}),
    } as never)
  }
  const port = createWorkPort({
    callOf: () => null,
    read: async () => snapshot(),
    async accept({ operation, value }) {
      if (!taken.has(operation)) said('system_reminder', textOf(value))
      taken.add(operation)
      const lost = state.loseNextAnswer
      state.loseNextAnswer = false
      return lost ? failed({ kind: 'commit-unknown', operation }) : { ok: null }
    },
    fate: async () => failed({ kind: 'denied' }),
    cancelRun: async () => ({ ok: null }),
  })
  const calls: SessionCalls = {
    work: port,
    head: async () => ({
      kind: 'read',
      value: entries.findLast(entry => entry.kind.startsWith('message.'))?.id ?? null,
    }),
    drives: async () => ({ kind: 'read', value: state.drives }),
    failure: async () => ({ kind: 'read', value: null }),
    async opened({ run }) {
      const began = entries.findIndex(
        ({ kind, payload }) => kind === 'run.started' && (payload as { run?: unknown }).run === run,
      )
      const input = entries.slice(0, Math.max(began, 0)).at(-1)
      const value = input === undefined ? null : { since: input.id, text: textOf(input.payload) }
      return { kind: 'read', value }
    },
    async begins() {
      const marks = entries.filter(({ kind }) => [OPENED, 'run.started'].includes(kind))
      return { kind: 'read', value: marks.at(-2)?.kind === OPENED }
    },
    async asked() {
      const own = entries.findLast(entry => entry.kind === 'message.user')
      const value = own === undefined ? null : { at: own.id, text: textOf(own.payload) }
      return { kind: 'read', value }
    },
    where: async () => ({ kind: 'read', value: null }),
    resultsAfter: pageAfter(['message.tool']),
    resultsBack: pageBack,
    callsAfter: pageAfter(['message.assistant', 'message.tool']),
  }

  const store = createMemoryGoalStore()
  const [decisions, examining, cards] = [fakeDecisions(), fakeExamining(), fakeCards()]
  const history: GoalHistory = createGoalHistory(calls, { ofCall: describe })
  let tick = 0
  const goals = createGoals({
    store,
    authority: fakeAuthority(),
    sessions: createGoalSessions(calls, async () => undefined),
    cards,
    calls: createGoalCalls(calls),
    history,
    decisions,
    judging: fakeJudging(),
    examining,
    clock: { now: () => new Date(1_800_000_000_000 + (tick += 1)).toISOString() },
    limits: DEFAULT_GOAL_LIMITS,
    hints: { wake: () => {} },
  })

  return {
    goals,
    store,
    history,
    decisions,
    examining,
    cards,
    state,
    record: (): GoalRecord => {
      const row = store.rows(TENANT).at(-1)
      if (row === undefined) throw new Error('no goal')
      return row
    },
    reminded: () => entries.filter(entry => entry.kind === 'message.system_reminder').length,
    says: (text: string) => said('user', text),
    answers: (text: string) => said('assistant', text),
    runs() {
      state.runs += 1
      state.active = true
      append('run.started', { run: `run-${String(state.runs)}` })
    },
    /** The round ends, and with it the work it went on with. */
    ends() {
      state.active = false
      state.handed = []
    },
    /** One tool call of the agent, asked for and answered. */
    calls(id: string, given: Given) {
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
      append('message.assistant', { message: { role: 'assistant', blocks: [asked] } })
      const shown = [
        { kind: 'tool_result', callId: id },
        { kind: 'text', text: given.shows ?? '' },
      ]
      append('message.tool', { message: { role: 'tool', blocks: shown } })
    },
    /** The round hands off: the next segment begins with the handoff and the words that go on with the work. */
    handsOff() {
      state.segment += 1
      state.active = false
      state.handed = [...state.handed, `run-${String(state.runs)}`]
      append(OPENED, { ordinal: state.segment })
      said('system_reminder', 'BATON')
      said('system_reminder', 'Go on with the work from there.')
    },
  }
}
export type ThreadWorld = ReturnType<typeof threadWorld>
export { SESSION, TENANT }

export function value<T>(
  outcome:
    | Readonly<{ kind: 'done'; value: T }>
    | Readonly<{ kind: 'refused' | 'basis-unavailable' | 'unknown' }>,
): T {
  if (outcome.kind !== 'done') throw new Error(`expected done, got ${JSON.stringify(outcome)}`)
  return outcome.value
}
type Written = Parameters<ThreadWorld['goals']['write']>[1]
export type GoalDraft = Extract<Written['proposal'], { kind: 'set' }>['draft']
