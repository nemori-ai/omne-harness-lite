import type { PortRead } from '@omne-harness/goal'
import { accountCodec, organizationCodec, tenant, tenantCodec } from '@omne-harness/legal-identity'
import {
  createWorkPort,
  type SessionFailure,
  type WorkPorts,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { encodePosition, OPENED, type HistoryPage } from '@omne-harness/session-reading'
import {
  createGoalCalls,
  createGoalHistory,
  createGoalSessions,
  type DescribeReminder,
  type SinceTheLast,
  type DescribeCall,
  type Called,
  type SessionCalls,
} from '../src/index.ts'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
export const LEGAL_TENANT = tenant(organization.value, account.value)
const encoded = tenantCodec.encode(LEGAL_TENANT)
if (!encoded.ok) throw new Error('the test tenant has no text')
export const TENANT = encoded.value
export const SESSION = 'a'.repeat(64)
/** A place in the history of the session. */
export const at = (entry: string | null) => encodePosition({ session: SESSION as never, entry })

export const NOWHERE = { workspace: null, workspaceAttachment: null } as const

export function work(change: Partial<WorkSnapshot> = {}): WorkSnapshot {
  const run = { kind: 'none' } as const
  const still = { lifecycle: 'dormant', frozen: null, run, pending: [], creation: NOWHERE }
  return { session: SESSION, ...still, ...change } as unknown as WorkSnapshot
}
export const failure = (kind: SessionFailure['kind']): Called<unknown> => ({
  failure: { kind, owner: 'session', diagnostic: kind } as SessionFailure,
})

/** Reads every call as a run of its `script` argument that exited 0 and wrote nothing, and shows its result under a mark. */
export const describeRun: DescribeCall = call => ({
  tool: call.tool,
  command: (call.arguments as { script?: string } | null)?.script ?? null,
  path: null,
  exit: 0,
  writes: false,
  output: `shown: ${call.result}`,
})

type Reading = Readonly<{
  describe?: DescribeCall
  reminder?: DescribeReminder
  sinceTheLast?: SinceTheLast
}>

export function world({ describe = describeRun, reminder, sinceTheLast }: Reading = {}) {
  const accepted: Parameters<WorkPorts['accept']>[0][] = []
  const state = {
    work: { kind: 'read', value: work() } as PortRead<WorkSnapshot | null>,
    /** The sessions whose work is not `work`. */
    works: new Map<string, PortRead<WorkSnapshot | null>>(),
    answer: { ok: null } as Called<unknown> | Error,
    head: { kind: 'read', value: '41' } as PortRead<string | null>,
    drives: { kind: 'read', value: false } as PortRead<boolean>,
    opened: { kind: 'read', value: null } as Awaited<ReturnType<SessionCalls['opened']>>,
    begins: { kind: 'read', value: false } as PortRead<boolean>,
    failure: { kind: 'read', value: null } as PortRead<string | null>,
    asked: { kind: 'read', value: null } as Awaited<ReturnType<SessionCalls['asked']>> | Error,
    where: { kind: 'read', value: null } as PortRead<string | null>,
    pages: [] as PortRead<HistoryPage>[],
    /** The pages from the newest back; where there is none left, the history cannot be read from that end. */
    back: [] as PortRead<HistoryPage>[],
  }
  const asked: { after: string | null; cursor: string | null }[] = []
  const read: { tenant: unknown; session: string }[] = []
  const askedBack: (string | null)[] = []
  let broken = false
  /** The rounds whose opening was asked for. */
  const opens: string[] = []
  /** What the session reads as after each wait, one after the other. */
  const readsAfterWaits: PortRead<WorkSnapshot | null>[] = []
  const waited: number[] = []
  const wait = async (ms: number): Promise<void> => {
    waited.push(ms)
    state.work = readsAfterWaits.shift() ?? state.work
  }
  const port = createWorkPort({
    callOf: () => null,
    async read({ session }) {
      const found = state.works.get(session) ?? state.work
      if (found.kind !== 'read') return 'unavailable'
      return found.value === null ? 'none' : { ...found.value, session }
    },
    async accept(input) {
      accepted.push(input)
      const { answer } = state
      if (answer instanceof Error) throw answer
      const { operation } = input
      return answer === 'unknown' ? { failure: { kind: 'commit-unknown', operation } } : answer
    },
    fate: async () => ({ failure: { kind: 'denied', action: 'fate' } }),
    cancelRun: async () => ({ ok: null }),
  })
  const calls: SessionCalls = {
    work: port,
    async head() {
      return state.head
    },
    async drives() {
      return state.drives
    },
    async asked() {
      if (state.asked instanceof Error) throw state.asked
      return state.asked
    },
    async opened({ run }) {
      opens.push(run)
      return state.opened
    },
    async begins() {
      return state.begins
    },
    async failure() {
      return state.failure
    },
    async where() {
      return state.where
    },
    async resultsAfter({ after, cursor, tenant, session }) {
      asked.push({ after, cursor })
      read.push({ tenant, session })
      if (broken) throw new Error('down')
      return (
        state.pages[asked.length - 1] ?? {
          kind: 'read',
          value: { entries: [], next: null, segment: 1 },
        }
      )
    },
    async resultsBack({ cursor }) {
      askedBack.push(cursor)
      if (broken) throw new Error('down')
      return state.back[askedBack.length - 1] ?? { kind: 'unavailable' }
    },
    async callsAfter({ after, cursor }) {
      asked.push({ after, cursor })
      if (broken) throw new Error('down')
      return (
        state.pages[asked.length - 1] ?? {
          kind: 'read',
          value: { entries: [], next: null, segment: 1 },
        }
      )
    },
  }
  return {
    calls,
    sessions: createGoalSessions(calls, wait),
    cited: createGoalCalls(calls).cited,
    history: createGoalHistory(
      calls,
      { ofCall: describe, ...(reminder && { ofReminder: reminder }) },
      sinceTheLast,
    ),
    accepted,
    asked,
    askedBack,
    read,
    breakHistory: () => void (broken = true),
    opens,
    state,
    readsAfterWaits,
    waited,
  }
}

/** The entry a segment of the work begins with. */
export const opened = (ordinal: number) => ({ kind: OPENED, payload: { ordinal } })

/** A history entry holding the result of one tool call, as Session hands it out. */
export const result = (callId: string) => ({
  id: callId,
  kind: 'message.tool',
  payload: {
    message: {
      blocks: [
        { kind: 'tool_result', callId },
        { kind: 'text', text: 'ok' },
      ],
    },
  },
})
export const page = (
  entries: readonly unknown[],
  next: string | null = null,
  segment = 1,
): PortRead<HistoryPage> => ({
  kind: 'read',
  value: { entries, next, segment },
})
