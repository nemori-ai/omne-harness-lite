import {
  decide,
  heldBack,
  judgeRunStart,
  projectSessionLog,
  reduce,
  runStartInputs,
  type Decision,
  type HistoryEntry,
  type InputId,
  type IntakeSubject,
  type RoutedInput,
  type SessionCommand,
  type SessionFailure,
  type SessionInputAdmission,
  type SessionInputScope,
  type SessionLogConsequence,
  type SessionLogObservation,
  type SessionOperationId,
  type WorkSnapshot,
} from '../src/index.ts'
import { ingressReads } from '../src/decide-withdrawal.ts'
import { decodeEntries, encodeEntry, type SessionEntry } from '../src/entries.ts'
import {
  prepareIntakeTerms,
  prepareLogTerms,
  withIntakeTerms,
  type InputSources,
  type SessionDerivedInputs,
} from '../src/input-sources.ts'
import { digestOf } from '../src/operations.ts'
import {
  TESTING_SOURCES,
  TESTING_SYSTEM_COMPONENT,
  createMemorySessionHistorySource,
  creation,
  evidence,
  memoryAccess,
  operationId,
  ordinaryInput,
  testingDerivedInputs,
  testingInputSources,
} from '../src/testing.ts'
import { quickHistory } from './history-fixture.ts'
import { initializationGuards } from './initialization-fixture.ts'

/** The two pure functions of the writer. A negative control hands in others. */
export type Core = Readonly<{ decide: typeof decide; reduce: typeof reduce }>
export const REAL: Core = { decide, reduce }

export type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type Sender = 'person' | 'plugin' | 'system'

/** One session as its log and its snapshot, and what the execution log beside it said; nothing in it changes. */
export type Session = Readonly<{
  core: Core
  snapshot: WorkSnapshot
  rows: readonly HistoryEntry[]
  /** The rows, decoded. */
  log: readonly SessionEntry[]
  admissions: readonly Readonly<{ input: InputId; admission: SessionInputAdmission }>[]
  observations: readonly SessionLogObservation[]
}>

export type Answer =
  | Readonly<{ kind: 'committed'; session: Session; entries: readonly SessionEntry[] }>
  | Readonly<{ kind: 'refused'; failure: SessionFailure }>
  | Readonly<{ kind: 'answered'; answer: Extract<Decision, { kind: 'control-answer' }>['answer'] }>
  | Readonly<{ kind: 'quarantined'; diagnostic: string }>

const { tenant, session: SESSION } = memoryAccess('tester')
export const base = { tenant, session: SESSION }

const OFFICIAL = testingInputSources()
const PLUGIN_SOURCE = 'notes.inbox' as typeof TESTING_SOURCES.person
const SOURCES: InputSources = {
  lookup: (name, of) =>
    name === PLUGIN_SOURCE
      ? {
          kind: 'registered',
          declaration: { name, label: 'Notes', accepts: { subject: 'member' }, wake: 'always' },
        }
      : OFFICIAL.lookup(name, of),
  official: name => OFFICIAL.official(name),
}
const DERIVED = testingDerivedInputs(OFFICIAL)
const MEMBER: IntakeSubject = { kind: 'member' }
const SYSTEM: IntakeSubject = { kind: 'system', component: TESTING_SYSTEM_COMPONENT }

export function wordsOf(sender: Sender, name: string): Ordinary {
  const value = ordinaryInput(name)
  if (sender === 'person') return value
  if (sender === 'plugin')
    return { ...value, source: PLUGIN_SOURCE, origin: evidence(`plugin/${name}`) }
  const message = { ...value.message, role: 'system_reminder' } as Ordinary['message']
  return { ...value, source: TESTING_SOURCES.system, message, origin: evidence(`system/${name}`) }
}

function historyOf({ snapshot, rows, admissions, observations }: Session) {
  const source = quickHistory(createMemorySessionHistorySource())
  for (const { input, admission } of admissions) source.admit(base, input, admission)
  for (const observation of observations) source.observe(observation)
  return (scope: SessionInputScope) => source.read(snapshot, rows, scope)
}

const ENDS_A_RUN: ReadonlySet<SessionCommand['kind']> = new Set(['cancelRun', 'control'])

// Reading the history is most of the cost of a step, so only a command that is judged by it reads it.
function scopeOf(snapshot: WorkSnapshot, command: SessionCommand): SessionInputScope | null {
  if (command.kind === 'startRun')
    return judgeRunStart(snapshot, 'interactive').kind === 'eligible'
      ? { kind: 'selected', inputs: runStartInputs(snapshot) }
      : null
  if (command.kind === 'receive' && command.input.fact.kind === 'input-handover')
    return { kind: 'selected', inputs: [command.input.fact.input] }
  const releases = snapshot.frozen !== null && ENDS_A_RUN.has(command.kind)
  return command.kind === 'freeze' || releases
    ? { kind: 'pending', inputs: snapshot.pending }
    : null
}

const decoded = (
  rows: readonly HistoryEntry[],
  previous: WorkSnapshot | null,
): readonly SessionEntry[] =>
  decodeEntries(rows, previous?.initialization?.initialAdoption ?? null).map(entry => {
    if (!('ok' in entry)) throw new Error('an entry that was written does not decode')
    return entry.ok
  })

const revisionAfter = (snapshot: WorkSnapshot | null) =>
  String(BigInt(snapshot?.revision ?? '0') + 1n) as WorkSnapshot['revision']

type Material = ReturnType<ReturnType<typeof historyOf>>

function written(
  session: Omit<Session, 'snapshot'>,
  previous: WorkSnapshot | null,
  decision: Decision,
  material: Material | undefined,
): Answer {
  if (decision.kind === 'rejected') return { kind: 'refused', failure: decision.failure }
  if (decision.kind === 'control-answer') return { kind: 'answered', answer: decision.answer }
  if (decision.kind !== 'entries') throw new Error(`an answer without entries: ${decision.kind}`)
  const revision = revisionAfter(previous)
  const rows: HistoryEntry[] = decision.entries.map((entry, at) => ({
    ...entry,
    id: String(session.rows.length + at + 1) as HistoryEntry['id'],
    revision,
  }))
  const reduced = session.core.reduce(previous, { revision, entries: rows }, material?.reads)
  if (reduced.kind !== 'reduced') return { kind: 'quarantined', diagnostic: reduced.diagnostic }
  const entries = decoded(rows, previous)
  return { kind: 'committed', session: recorded(session, reduced.snapshot, rows, entries), entries }
}

const recorded = (
  session: Omit<Session, 'snapshot'>,
  snapshot: WorkSnapshot,
  rows: readonly HistoryEntry[],
  entries: readonly SessionEntry[],
): Session => ({
  ...session,
  snapshot,
  rows: [...session.rows, ...rows],
  log: [...session.log, ...entries],
})

function guardsOf(command: SessionCommand, previous: WorkSnapshot | null, sender: Sender) {
  const subject = sender === 'system' ? SYSTEM : MEMBER
  return withIntakeTerms(
    initializationGuards(command, previous),
    prepareIntakeTerms(command, { subject, sources: SOURCES, derived: DERIVED, access: 'allowed' }),
  )
}

function runsOf(snapshot: WorkSnapshot, command: SessionCommand) {
  if (command.kind !== 'cancelRun') return {}
  const { run } = command.input
  const held = snapshot.executions?.find(item => item.run === run)
  if (held === undefined) return { runs: [] }
  const bound = evidence(`run/${run}`)
  return { runs: [{ kind: 'bound' as const, run, bound, terminal: held.terminal }] }
}

export function commit(
  session: Session,
  command: SessionCommand,
  sender: Sender = 'person',
): Answer {
  const { snapshot, rows, core } = session
  const scope = scopeOf(snapshot, command)
  const material = scope === null ? undefined : historyOf(session)(scope)
  const read = material === undefined ? snapshot : { ...snapshot, historyIndex: material.index }
  const decision = core.decide(read, command, guardsOf(command, read, sender), null, {
    compaction: null,
    ...ingressReads(command, undefined, rows),
    ...runsOf(snapshot, command),
    ...(material === undefined ? {} : { history: material.reads }),
  })
  return written(session, read, decision, material)
}

export function created(core: Core, more: Parameters<typeof creation>[0] = {}): Session {
  const command: SessionCommand = {
    kind: 'create',
    input: { ...base, operation: operationId('create'), creation: creation(more) },
  }
  const decision = core.decide(null, command, guardsOf(command, null, 'person'), null, {
    compaction: null,
    ...ingressReads(command, undefined, undefined),
  })
  const empty = { core, rows: [], log: [], admissions: [], observations: [] }
  return committed(written(empty, null, decision, undefined))
}

export function committed(answer: Answer): Session {
  if (answer.kind !== 'committed') throw new Error(`not committed: ${JSON.stringify(answer)}`)
  return answer.session
}

/** What the execution of the Run going on wrote to its log, read into the session. */
export function observe(
  session: Session,
  consequence: (of: Readonly<{ run: string; sequence: string }>) => SessionLogConsequence,
  derived: SessionDerivedInputs | null = DERIVED,
): Answer {
  const { snapshot } = session
  if (snapshot.run.kind !== 'active') throw new Error('no Run is going on')
  const { run, execution } = snapshot.run
  const earlier = session.observations.filter(
    item => item.run === run && item.sequence !== null,
  ).length
  const sequence = String(earlier + 1)
  const source = evidence(`event/${run}/${sequence}`)
  const observation: SessionLogObservation = {
    ...base,
    run,
    execution: execution.execution,
    sequence,
    revision: String(earlier + 2),
    source,
    executionEvidence: source,
    consequences: [consequence({ run, sequence })],
  }
  const observed = { ...session, observations: [...session.observations, observation] }
  const [said] = observation.consequences
  const material = historyOf(observed)(
    said?.kind === 'input-taken'
      ? { kind: 'selected', inputs: said.batch.ordered }
      : { kind: 'pending', inputs: snapshot.pending },
  )
  const read = { ...snapshot, historyIndex: material.index }
  return written(
    observed,
    read,
    projectSessionLog(read, observation, material.reads, prepareLogTerms(observation, derived)),
    material,
  )
}

const receiptOf = (row: HistoryEntry) => ({
  owner: '@omne-harness/session-contract',
  record: row.id,
  revision: row.revision,
  digest: `sha256:${digestOf(row)}`,
})

/** The Agent takes one waiting input over; its Run takes it later. */
export function handIn(session: Session, input: InputId): Answer {
  const { snapshot } = session
  if (snapshot.run.kind !== 'active' || snapshot.run.advance === null)
    throw new Error('no Run is going on')
  const { run, execution, advance } = snapshot.run
  const operation = operationId(`hand-${input}-${run}`)
  const receipt = evidence(`accepted/${input}/${run}`)
  const rowOf = (kind: 'run.started' | 'run.attempt-started') => {
    const row = session.rows.findLast(item => item.kind === kind)
    if (row === undefined) throw new Error(`no ${kind} in the log`)
    return receiptOf(row)
  }
  const ordinal = session.admissions.filter(item => item.input === input).length
  const admission: SessionInputAdmission = {
    ordinal: String(ordinal),
    run,
    execution: execution.execution,
    operation,
    accepted: receipt,
    attempt: advance.attempt,
    runStarted: rowOf('run.started'),
    attemptStarted: rowOf('run.attempt-started'),
    attachment: 'attachment',
    grant: evidence('grant'),
  }
  const seen = session.observations.some(item => item.run === run)
  const admitted: Session = {
    ...session,
    admissions: [...session.admissions, { input, admission }],
    observations: seen ? session.observations : [...session.observations, firstOf(run, receipt)],
  }
  return commit(admitted, {
    kind: 'receive',
    input: {
      ...base,
      operation,
      fact: {
        kind: 'input-handover',
        execution: execution.execution,
        input,
        result: { kind: 'accepted', receipt },
      },
    },
  })

  function firstOf(of: typeof run, source: typeof receipt): SessionLogObservation {
    return {
      ...base,
      run: of,
      execution: execution.execution,
      sequence: null,
      revision: '1',
      source,
      executionEvidence: source,
      consequences: [],
    }
  }
}

export const nextToHand = ({ pending, handed, ...rest }: WorkSnapshot): InputId | undefined => {
  const held = heldBack(rest)
  return pending.find(input => !held.has(input) && !handed.includes(input))
}

export const operationOf = (name: string): SessionOperationId => operationId(name)

/** The log takes an entry that no command of this session writes. */
export function append(session: Session, entry: SessionEntry): Session {
  const { snapshot, rows } = session
  const origin = { owner: 'session', via: 'direct', source: evidence('appended') } as const
  const revision = revisionAfter(snapshot)
  const row = { ...encodeEntry(entry, origin), id: String(rows.length + 1) as never, revision }
  const reduced = session.core.reduce(snapshot, { revision, entries: [row] })
  if (reduced.kind !== 'reduced') throw new Error(reduced.diagnostic)
  return recorded(session, reduced.snapshot, [row], [entry])
}
