import type {
  EntryId,
  GuardCommand,
  HistoryEntry,
  InputBatch,
  InputId,
  ModelViewBasis,
  ModelViewRow,
  ProducerFact,
  SessionCommand,
  SessionCreation,
  SessionInputAdmission,
  SessionLogCommitObservation,
  SessionLogConsequence,
  SessionTransactionPort,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  createMemoryInitializationSource,
  createMemorySessionHistorySource,
  createMemorySessionTransactions,
  createPolicySessionAccessCheck,
  creation,
  evidence,
  guard,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  ordinaryInput,
  sessionId,
  testingDerivedInputs,
  testingInputSources,
  withMemberSubject,
} from '@omne-harness/session-contract/testing'
import { canonicalText, sha256 } from '../../src/codec.ts'
import { TENANT_A } from './app.ts'
import {
  activeRun,
  agentEventOf,
  eventOf,
  type AgentAdmission,
  type AgentPublisher,
} from './real-provider.ts'

export const SESSION = 'session-1'
export const base = { tenant: TENANT_A, session: sessionId(SESSION) }
const access = { principal: 'tester', ...base }
type Port = SessionTransactionPort<string>
type Active = ReturnType<typeof activeRun>
type Create = Extract<SessionCommand, { kind: 'create' }>

const issued = (command: Create) =>
  initializationFixtureGuard(
    initializationFixtureFacts(command, null, adoptedInitializationFixture(command)),
  )

/** One end the same operations go into: the port, and the execution records beside it. */
export type End = Readonly<{
  port: Port
  initialization(command: Create): Promise<readonly GuardCommand[]>
  publish(event: ReturnType<typeof agentEventOf>, of: SessionLogCommitObservation): Promise<void>
  admit(admission: AgentAdmission & { attempt: string }): Promise<void>
}>

export const sqlEnd = (port: Port, agent: AgentPublisher): End => ({
  port,
  initialization: command => Promise.resolve([issued(command)]),
  publish: event => agent.publish(event),
  admit: admission => agent.admit(admission),
})

export function memoryEnd(): End {
  const history = createMemorySessionHistorySource()
  const initialization = createMemoryInitializationSource()
  const allowed = createPolicySessionAccessCheck<string>(request => ({
    kind: 'allowed',
    evidence: evidence(`access/${request.operation}`),
  }))
  const port = createMemorySessionTransactions<string>({
    history,
    initialization,
    accessCheck: withMemberSubject(allowed),
    sources: testingInputSources(),
    derived: testingDerivedInputs(),
  })
  const rowOf = (kind: string) => {
    const row = port.controls
      .entriesOf(base.tenant, base.session)
      .findLast(item => item.kind === kind)!
    const digest = `sha256:${sha256(canonicalText(row))}`
    return {
      owner: '@omne-harness/session-contract',
      record: row.id,
      revision: row.revision,
      digest,
    }
  }
  const ordinals = new Map<string, number>()
  return {
    port,
    async initialization(command) {
      initialization.controls.register(command, issued(command))
      const prepared = await initialization.prepare(command)
      if ('failure' in prepared) throw new Error(JSON.stringify(prepared.failure))
      return prepared.ok
    },
    publish: (_event, observation) => Promise.resolve(history.observe(observation)),
    async admit({ input, execution, operation, accepted, attachment, grant, attempt }) {
      const { run } = activeRun(await workOf(port))
      const ordinal = ordinals.get(input) ?? 0
      ordinals.set(input, ordinal + 1)
      const admission = {
        ordinal: String(ordinal),
        run,
        execution,
        operation,
        accepted,
        attachment,
        grant,
        attempt,
        runStarted: rowOf('run.started'),
        attemptStarted: rowOf('run.attempt-started'),
      } as unknown as SessionInputAdmission
      history.admit(base, input as InputId, admission)
      if (ordinal === 0)
        history.observe({
          ...base,
          run,
          execution,
          sequence: null,
          revision: '1',
          source: accepted,
          executionEvidence: accepted,
          consequences: [],
        })
    },
  }
}

export async function workOf(port: Port): Promise<WorkSnapshot> {
  const read = await port.readWork(access)
  if ('failure' in read) throw new Error(`readWork: ${JSON.stringify(read.failure)}`)
  return read.ok
}

const suffix = (epoch: string): string => epoch.slice(epoch.lastIndexOf('/') + 1)
/** What a compaction of the whole view covers, and what stays out of it. */
async function coveredOf(port: Port, basis: ModelViewBasis) {
  if (basis.upper === '0') return null
  const read = await port.history.readCompactionContext({ ...access, basis, coverTo: null })
  if ('failure' in read || read.ok.kind !== 'context')
    throw new Error(`readCompactionContext: ${JSON.stringify(read)}`)
  return { ...read.ok.value, open: [...read.ok.value.open].sort() }
}

async function viewOf(port: Port) {
  const rows: ModelViewRow[] = []
  let at: Readonly<{ basis: ModelViewBasis | null; after: string | null }> = {
    basis: null,
    after: null,
  }
  for (;;) {
    const read = await port.history.readModelView({ ...access, ...at, pageBytes: 2_000 })
    if ('failure' in read || read.ok.kind !== 'page')
      throw new Error(`readModelView: ${JSON.stringify(read)}`)
    const { basis, rows: page, next } = read.ok
    rows.push(...page)
    if (next === null)
      return { epoch: suffix(basis.epoch), rows, compaction: await coveredOf(port, basis) }
    at = { basis, after: next }
  }
}

/** Every entry with the session of the thread its page names: one page an entry forward, and the newest page of them all. */
async function historyOf(port: Port) {
  const begin = { ...access, kinds: [], from: null } as const
  const entries: (HistoryEntry & Readonly<{ segment: number | undefined }>)[] = []
  let read = await port.history.begin({ ...begin, direction: 'forward', pageBytes: 1 })
  for (;;) {
    if ('failure' in read) throw new Error(`history: ${JSON.stringify(read.failure)}`)
    const { entries: rows, segment, next } = read.ok
    entries.push(...rows.map(({ at: _at, ...row }) => ({ ...row, segment })))
    if (next === null) break
    read = await port.history.next({ ...access, cursor: next })
  }
  const newest = await port.history.begin({ ...begin, direction: 'backward', pageBytes: 4_000 })
  if ('failure' in newest) throw new Error(`history: ${JSON.stringify(newest.failure)}`)
  const earliest = newest.ok.entries.at(-1)?.id
  return {
    entries,
    newest: entries.find(row => row.id === earliest)?.segment === newest.ok.segment,
  }
}

/** The entries of the session after one of them, page by page. */
export async function readOnAfter(port: Port, after: EntryId): Promise<readonly EntryId[]> {
  const told: EntryId[] = []
  let read = await port.history.since({ ...access, kinds: [], after, pageBytes: 1 })
  for (;;) {
    if ('failure' in read) throw new Error(`history: ${JSON.stringify(read.failure)}`)
    told.push(...read.ok.entries.map(({ id }) => id))
    if (read.ok.next === null) return told
    read = await port.history.next({ ...access, cursor: read.ok.next })
  }
}

type Way = 'forward' | 'backward'
export const ASKED = { ...access, kinds: [], from: null, pageBytes: 1 } as const
export const beginSession = (
  port: Port,
  segment: number,
  direction: Way,
  from: EntryId | null = null,
) => port.history.begin({ ...ASKED, from, direction, segment })

/** The entries of one session of the thread, page by page. */
export async function readSession(
  port: Port,
  segment: number,
  direction: Way,
  from: EntryId | null = null,
) {
  const told: EntryId[] = []
  let read = await beginSession(port, segment, direction, from)
  for (;;) {
    if ('failure' in read) throw new Error(`history: ${JSON.stringify(read.failure)}`)
    told.push(...read.ok.entries.map(({ id }) => id))
    if (read.ok.next === null) return told
    read = await port.history.next({ ...access, cursor: read.ok.next })
  }
}

/** Everything a reader of the session is told, but the index over the rows of each store. */
export async function toldBy(port: Port) {
  const { historyIndex: _index, ...work } = await workOf(port)
  const view = await viewOf(port)
  const inputs = await Promise.all(
    work.pending.map(input => port.readInput({ ...access, input } as never)),
  )
  return { work, view, inputs, history: await historyOf(port) }
}

const ok = (value: object, what: string): void => {
  if (!('ok' in value)) throw new Error(`${what}: ${JSON.stringify(value)}`)
}

/** The operations of a work that hands itself on, done to every end alike. */
export function driver(ends: readonly End[], done: () => Promise<void> = () => Promise.resolve()) {
  let count = 0
  const next = (name: string) => `${name}-${String((count += 1))}`
  const sequences = new Map<string, number>()
  const each = async (what: string, act: (end: End) => Promise<object>): Promise<void> => {
    for (const end of ends) ok(await act(end), what)
    await done()
  }
  const active = async (): Promise<Active> => activeRun(await workOf(ends[0]!.port))
  const commit = (command: SessionCommand, by: 'login' | 'agent' = 'login') =>
    each(command.kind, end =>
      end.port.commit({
        access,
        command,
        guards:
          by === 'agent'
            ? []
            : [guard('evidence-bridge', 'login-entry', { operation: command.input.operation })],
      }),
    )
  const sequenceOf = (execution: string): number => {
    const sequence = (sequences.get(execution) ?? 0) + 1
    sequences.set(execution, sequence)
    return sequence
  }
  const observe = async (
    of: Active,
    consequences: readonly SessionLogConsequence[],
    control?: SessionLogCommitObservation['control'],
  ) => {
    const observation = {
      ...eventOf(of, sequenceOf(of.execution), consequences, next('log')),
      ...(control === undefined ? {} : { control }),
    }
    const [said] = consequences
    const batch = said?.kind === 'input-taken' ? { batch: said.batch as never } : {}
    const event = {
      ...(control === undefined
        ? agentEventOf(observation)
        : agentEventOf(observation, ['deferred'])),
      ...batch,
      ended: consequences.some(item => item.kind === 'ended'),
    }
    for (const end of ends) await end.publish(event, observation)
    await each('commitLog', end => end.port.commitLog!({ observation }))
  }
  const take = async (input: string): Promise<void> => {
    const of = await active()
    const operation = next('hand')
    const accepted = evidence(`accepted/${operation}`)
    for (const end of ends)
      await end.admit({
        ...base,
        input,
        operation,
        accepted,
        grant: evidence('grant'),
        attachment: 'attachment',
        execution: of.execution,
        attempt: of.attempt,
      })
    const result = { kind: 'accepted', receipt: accepted } as const
    const fact = { kind: 'input-handover', execution: of.execution, input, result }
    await commit(
      {
        kind: 'receive',
        input: { ...base, operation: operationId(operation), fact },
      } as SessionCommand,
      'agent',
    )
    const batch = {
      id: `batch-${operation}`,
      ordered: [input],
      watermark: evidence('watermark'),
    } as unknown as InputBatch
    await observe(of, [{ kind: 'input-taken', batch }])
  }
  const participation = (of: Active, joint: string) => ({
    execution: of.execution,
    operation: next(`agent-${joint}`),
    joint,
    written: String(sequences.get(of.execution) ?? 1),
    handover: evidence(`${joint}/${of.execution}`),
  })
  return {
    active,
    commit,
    observe,
    take,
    next,
    create: (more: Partial<SessionCreation> = {}) => {
      const input = { ...base, operation: operationId('create'), creation: creation(more) }
      const command = { kind: 'create', input } as const
      return each('create', async end =>
        end.port.commit({ access, command, guards: await end.initialization(command) }),
      )
    },
    accept: (name: string) =>
      commit({
        kind: 'accept',
        input: { ...base, operation: operationId(`accept-${name}`), value: ordinaryInput(name) },
      }),
    start: () => {
      const operation = operationId(next('start'))
      return commit({
        kind: 'startRun',
        input: {
          ...base,
          operation,
          entry: 'interactive',
          candidate: creation().definition.candidate,
          instance: { owner: 'agent', id: 'instance-1' },
        },
      })
    },
    deliver: async (input: string) => {
      const of = await active()
      const value = {
        inputs: [input as InputId],
        source: evidence(`agent/step/${input}`),
        admission: evidence(`agent/step/${input}`),
      }
      await commit(
        {
          kind: 'recordMessage',
          input: {
            ...base,
            operation: operationId(next('deliver')),
            participation: participation(of, 'delivered'),
            value,
          },
        } as SessionCommand,
        'agent',
      )
    },
    handOff: async () => {
      const of = await active()
      await commit(
        {
          kind: 'endCompaction',
          input: {
            ...base,
            operation: operationId(next('handoff')),
            participation: participation(of, 'processed'),
            ended: {
              ending: 'handoff-advised',
              calledFor: 'budget',
              reason: 'sensor',
              baton: { text: `baton of ${of.run}`, archive: null, diagnostic: 'sensor' },
            },
            completion: evidence(`handoff/${of.run}`),
          },
        } as SessionCommand,
        'agent',
      )
    },
    hear: (fact: ProducerFact) => {
      const input = { ...base, operation: operationId(next('hear')), fact }
      return commit({ kind: 'receive', input } as SessionCommand, 'agent')
    },
    stop: (run: string) => {
      const input = { ...base, operation: operationId(next('stop')), run, urgency: 'force' }
      return commit({ kind: 'cancelRun', input } as SessionCommand)
    },
    pause: async () => {
      const { run } = await workOf(ends[0]!.port)
      if (run.kind !== 'active') throw new Error('no Run')
      const input = {
        ...base,
        operation: operationId(next('pause')),
        run: run.run,
        expected: run.revision,
        bounded: { kind: 'unit-paused', interruptions: 3, traced: null },
      } as const
      await commit({ kind: 'finishRun', input }, 'agent')
    },
    end: async (outcome: 'completed' | 'failed' = 'completed') =>
      observe(await active(), [
        { kind: 'ended', outcome, cause: null, disposition: evidence(outcome), end: null },
      ]),
  }
}

export type Driver = ReturnType<typeof driver>

/** The Run that waits is opened, reads its input and hands the work on; the next session stands at the end. */
export async function handOver(drive: Driver, port: Port): Promise<void> {
  await drive.start()
  const { run } = await workOf(port)
  if (run.kind !== 'active') throw new Error('no Run was opened')
  for (const input of run.initial) {
    await drive.take(input)
    await drive.deliver(input)
  }
  await drive.handOff()
  await drive.end()
}
