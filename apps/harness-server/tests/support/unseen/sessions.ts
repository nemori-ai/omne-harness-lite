import { writeJsonText } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  createWorkPort,
  handsOff,
  INPUT_FATE_KINDS,
  inputFateOfRows,
  runStartInputs,
  type HistoryEntry,
  type InputFate,
  type InputId,
  type InputSourceLookup,
  type RoutedInput,
  type SessionCommand,
  type SessionFailure,
  type SessionId,
  type SessionLogConsequence,
  type SessionLogObservation,
  type WorkAt,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  TESTING_SOURCES,
  adoptedInitializationFixture,
  createMemoryInitializationSource,
  createMemorySessionHistorySource,
  createMemorySessionTransactionPair,
  createPolicySessionAccessCheck,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  ordinaryInput,
  sessionId,
  succeeded,
  testingTenant,
  type MemorySessionHistorySource,
} from '@omne-harness/session-contract/testing'

export const LEGAL = testingTenant(
  'org_h0ff0000000000000000000000',
  'acc_h0ff0000000000000000000000',
)
const encoded = tenantCodec.encode(LEGAL)
if (!encoded.ok) throw new Error('the test tenant has no text')
export const TENANT = encoded.value

/** What a domain could get wrong about a work that goes from session to session. Each must be seen by the comparison. */
export type Fault = 'keyed-by-segment' | 'handed-off-is-done' | 'drops-what-comes-between'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
type Command<K extends SessionCommand['kind']> = Extract<SessionCommand, { kind: K }>
export type Entry = Readonly<{ id: string; kind: string; payload: unknown }>
export type Delivered = Readonly<{ session: SessionId; source: string; text: string }>

const PERSON = 'person'
const OPENED = 'session.opened'
const FATE_KINDS: ReadonlySet<string> = new Set(INPUT_FATE_KINDS)
const SYSTEM = { kind: 'system', component: 'test' } as const
const sourceNamed = (name: Ordinary['source']): InputSourceLookup => ({
  kind: 'registered',
  declaration: {
    name,
    label: name,
    accepts:
      name === TESTING_SOURCES.person
        ? { subject: 'member' }
        : { subject: 'system', component: SYSTEM.component, screened: false },
    wake: 'always',
  },
})
const hex = (at: number) => at.toString(16).padStart(64, '0') as SessionId
const failed = (failure: object) => ({ failure: failure as SessionFailure })
const plainOf = ({ payload }: HistoryEntry): unknown => JSON.parse(writeJsonText(payload))
const textOf = ({ message }: Ordinary): string =>
  message.blocks.map(block => ('text' in block ? String(block.text) : '')).join('')

const FOLDED: ReadonlySet<string> = new Set([
  'session.created',
  'intake.routed',
  'run.started',
  'run.attempt-started',
  'run.batch-taken',
  'history.annotated',
])
// The creation is by far the longest row, and only a digest is taken over it.
const shortDigest = (row: HistoryEntry): HistoryEntry =>
  row.kind === 'session.created'
    ? Object.defineProperty({ ...row }, 'toJSON', { value: () => row.id })
    : row
/** The history of the sessions as the memory source folds it, one log read once: a comparison makes very many commits. */
function historyOnce(): MemorySessionHistorySource {
  const source = createMemorySessionHistorySource()
  const held = new Map<string, ReturnType<MemorySessionHistorySource['read']>>()
  return {
    observe: observation => (held.clear(), source.observe(observation)),
    admit: (...admitted) => (held.clear(), source.admit(...admitted)),
    read(snapshot, rows, scope) {
      const key = `${snapshot.session} ${String(rows.length)}`
      const folded = () =>
        source.read(snapshot, rows.filter(({ kind }) => FOLDED.has(kind)).map(shortDigest), scope)
      const read = held.get(key) ?? folded()
      held.set(key, read)
      return { index: read.index, reads: { ...read.reads, scope } }
    },
  }
}

/** Session itself, in memory: every command is judged and reduced as it is in a release, and what its Agent does is said to it. */
function sessionsInMemory() {
  const history = historyOnce()
  const initialization = createMemoryInitializationSource()
  const { transactions } = createMemorySessionTransactionPair<string>({
    history,
    initialization,
    sources: { lookup: sourceNamed, official: sourceNamed },
    accessCheck: createPolicySessionAccessCheck(({ access: { principal }, operation }) => ({
      kind: 'allowed',
      evidence: evidence(`access/${operation}`),
      subject: principal === PERSON ? { kind: 'member' } : SYSTEM,
    })),
  })
  let operations = 0
  const operation = (what: string) => operationId(`${what}-${String((operations += 1))}`)
  const at = (session: SessionId) => ({ tenant: LEGAL, session })
  const read = async (session: SessionId): Promise<WorkSnapshot> =>
    succeeded(await transactions.readWork({ principal: PERSON, ...at(session) }), 'read')
  const rows = (session: SessionId) => transactions.controls.entriesOf(LEGAL, session)
  const commit = <K extends SessionCommand['kind']>(
    kind: K,
    input: Omit<Command<K>['input'], 'tenant'> & Readonly<{ session: SessionId }>,
    principal = 'agent',
  ) =>
    transactions.commit({
      access: { principal, ...at(input.session) },
      command: { kind, input: { ...input, tenant: LEGAL } } as unknown as Command<K>,
      guards: [],
    })

  async function active(session: SessionId) {
    const work = await read(session)
    if (work.run.kind !== 'active' || work.run.advance === null) throw new Error('no Run goes on')
    return { work, run: work.run, advance: work.run.advance }
  }
  const seen = new Map<string, number>()
  function observationOf(
    session: SessionId,
    run: Extract<WorkSnapshot['run'], { kind: 'active' }>,
    consequences: readonly SessionLogConsequence[],
  ): SessionLogObservation {
    const sequence = seen.get(run.run) ?? 0
    seen.set(run.run, sequence + 1)
    const source = evidence(`event/${run.run}/${String(sequence)}`)
    return {
      ...at(session),
      run: run.run,
      execution: run.execution.execution,
      sequence: sequence === 0 ? null : String(sequence),
      revision: String(sequence + 1),
      source,
      executionEvidence: source,
      consequences,
    }
  }
  async function observe(session: SessionId, consequence: SessionLogConsequence) {
    const { run } = await active(session)
    const observation = observationOf(session, run, [consequence])
    history.observe(observation)
    succeeded(
      await transactions.controls.project(observation, operation(consequence.kind)),
      'project',
    )
  }
  /** The Agent takes one input of the Run over. */
  async function hand(session: SessionId, input: InputId) {
    const { work, run, advance } = await active(session)
    const accepted = evidence(`accepted/${input}/${run.run}`)
    if (!seen.has(run.run)) history.observe(observationOf(session, run, []))
    const { index } = history.read(work, rows(session), { kind: 'selected', inputs: [input] })
    const attempt = index.attempts.find(item => item.attempt === advance.attempt)
    const { execution } = run.execution
    const begun = index.executions.find(item => item.execution === execution)
    if (attempt === undefined || begun === undefined) throw new Error('no attempt in the history')
    const received = operation(`hand-${input}`)
    history.admit(at(session), input, {
      ordinal: index.inputs.find(item => item.input === input)?.count ?? '0',
      run: run.run,
      execution,
      operation: received,
      accepted,
      attempt: attempt.attempt,
      runStarted: begun.started,
      attemptStarted: attempt.started,
      attachment: 'attachment',
      grant: evidence('grant'),
    })
    const result = { kind: 'accepted', receipt: accepted } as const
    const fact = { kind: 'input-handover', execution, input, result } as const
    succeeded(await commit('receive', { session, operation: received, fact }), 'receive')
  }

  return {
    read,
    rows,
    commit,
    operation,
    async fate(session: SessionId, input: InputId) {
      const told = rows(session).filter(({ kind }) => FATE_KINDS.has(kind))
      const found = inputFateOfRows(input, told, (await read(session)).attendance ?? 'attended')
      if (found === 'unreadable') throw new Error('a row does not read')
      return found.fate
    },
    async create(session: SessionId, more: Parameters<typeof creation>[0] = {}) {
      const input = { ...at(session), operation: operation('create'), creation: creation(more) }
      const command: Command<'create'> = { kind: 'create', input }
      const facts = initializationFixtureFacts(command, null, adoptedInitializationFixture(command))
      initialization.controls.register(command, initializationFixtureGuard(facts))
      const guards = succeeded(await initialization.prepare(command), 'initialization')
      const access = { principal: PERSON, ...at(session) }
      succeeded(await transactions.commit({ access, command, guards }), 'create')
    },
    async start(session: SessionId) {
      const started = operation('start')
      const { definition } = await read(session)
      const answer = await commit('startRun', {
        session,
        operation: started,
        entry: 'interactive',
        candidate: definition.adopted,
        instance: { owner: 'agent', id: started },
      })
      succeeded(answer, 'startRun')
    },
    /** One step of the Run: it takes up everything that waits. */
    async take(session: SessionId) {
      const { work } = await active(session)
      const waiting = work.pending.filter(input => !work.handed.includes(input))
      for (const input of waiting) await hand(session, input)
      if (work.pending.length === 0) return
      const id = operation('batch') as never
      const batch = { id, ordered: work.pending, watermark: evidence('watermark') }
      await observe(session, { kind: 'input-taken', batch })
    },
    ends: (session: SessionId) =>
      observe(session, {
        kind: 'ended',
        outcome: 'completed',
        cause: null,
        disposition: evidence('completed'),
        end: null,
      }),
    async handsOff(session: SessionId) {
      const { run } = await active(session)
      const saved = operation('handoff')
      const answer = await commit('endCompaction', {
        session,
        operation: saved,
        participation: {
          execution: run.execution.execution,
          operation: saved,
          joint: 'processed',
          written: '2',
          handover: evidence('processed'),
        },
        ended: {
          ending: 'handoff-advised',
          calledFor: 'budget',
          reason: 'sensor',
          baton: { text: 'the baton', archive: null, diagnostic: 'sensor' },
        },
        completion: evidence(saved),
      })
      succeeded(answer, 'endCompaction')
    },
  }
}

type Started = Readonly<{ run: string; initial: readonly string[] }>
type Opened = Readonly<{ after: string; goesOn: Readonly<{ input: string }> | null }>
/** What opened the work a Run is at: one that goes on with others that handed off was opened by what opened the first of them. */
export function openingOf(entries: readonly Entry[], run: string): readonly string[] | undefined {
  const at = entries.findIndex(
    ({ kind, payload }) => kind === 'run.started' && (payload as Started).run === run,
  )
  const started = entries[at]?.payload as Started | undefined
  const before = entries.slice(0, Math.max(at, 0)).findLast(({ kind }) => kind === OPENED)
  const { after, goesOn } = (before?.payload ?? {}) as Partial<Opened>
  const wentOn = goesOn != null && started?.initial.includes(goesOn.input) === true
  return wentOn && after !== undefined ? openingOf(entries, after) : started?.initial
}

type Seat = { readonly id: SessionId; readonly entries: Entry[]; copied: number; calls: number }
const MESSAGE = /^message\.(?:user|assistant|tool)$/u

/** The sessions of one comparison as a domain meets them: through the work port and their histories, with a handoff that can be made at any step. */
export function sessionWorld(fault: Fault | null = null) {
  const memory = sessionsInMemory()
  const seats = new Map<string, Seat>()
  const delivered: Delivered[] = []
  const callNumbers = new Map<string, number>()
  const names = new Map<string, string>()
  const state = { losesNextAnswer: false, stopped: 0, step: 0 }
  let made = 0

  /** Under `keyed-by-segment` a domain knows each segment of a work by a name of its own. */
  const real = (session: string) => session.replace(/@\d+$/u, '') as SessionId
  function seat(session: string): Seat {
    const found = seats.get(real(session))
    if (found === undefined) throw new Error(`no session ${session}`)
    return found
  }
  /** The history as a reader has it: what Session wrote, and between that the calls of the agent, which its Agent writes there. */
  function entriesOf(session: string): readonly Entry[] {
    const at = seat(session)
    const rows = memory.rows(at.id)
    for (const row of rows.slice(at.copied)) append(at, row.kind, plainOf(row))
    at.copied = rows.length
    return at.entries
  }
  const append = ({ entries }: Seat, kind: string, payload: unknown) =>
    void entries.push({ id: String(entries.length + 1), kind, payload })
  const segmentAt = (entries: readonly Entry[], until: string): number =>
    1 + entries.filter(({ id, kind }) => kind === OPENED && Number(id) <= Number(until)).length
  const segmentNow = (session: string) => segmentAt(entriesOf(session), 'Infinity')

  const isBetween = ({ run, goingOn }: WorkSnapshot) =>
    run.kind !== 'active' && goingOn !== undefined
  async function read({ session }: Pick<WorkAt, 'session'>): Promise<WorkSnapshot | 'none'> {
    if (!seats.has(real(session))) return 'none'
    const work = await memory.read(real(session))
    if (fault !== 'handed-off-is-done' || !isBetween(work)) return work
    const { goingOn: _none, ...rest } = work
    return { ...rest, pending: [] }
  }
  const work = createWorkPort({
    callOf: () => null,
    read,
    async accept({ session, operation, value }) {
      if (!seats.has(real(session))) return failed({ kind: 'denied', action: 'accept' })
      const now = await memory.read(real(session))
      if (fault === 'drops-what-comes-between' && (handsOff(now) || isBetween(now)))
        return { ok: null }
      const input = { session: real(session), operation, value }
      const answer = await memory.commit('accept', input, 'system')
      if ('failure' in answer) return answer as never
      if (!answer.ok.recovered)
        delivered.push({ session: real(session), source: value.source, text: textOf(value) })
      const lost = state.losesNextAnswer
      state.losesNextAnswer = false
      return lost ? failed({ kind: 'commit-unknown', operation }) : { ok: null }
    },
    fate: ({ session, input }) => fateOf(session, input),
    async cancelRun({ session, ...asked }) {
      const answer = await memory.commit('cancelRun', { ...asked, session: real(session) })
      if ('ok' in answer) state.stopped += 1
      return answer as never
    },
  })
  async function fateOf(session: SessionId, input: InputId) {
    const fate = await memory.fate(real(session), input)
    if (fate === null) return failed({ kind: 'denied', action: 'fate' })
    if (fault !== 'handed-off-is-done' || fate.kind !== 'taken') return { ok: fate }
    const { run } = fate
    const now = await memory.read(real(session))
    const ended = now.executions?.find(item => item.run === run)?.terminal
    const done: InputFate = { kind: 'answered', run, terminal: 'completed' }
    return { ok: ended === undefined || ended === null ? fate : done }
  }

  /** The message entries of the work itself up to a place: the same number wherever the handoffs were. */
  const placeOf = (session: string, entry: string): number =>
    entriesOf(session).filter(({ id, kind }) => Number(id) <= Number(entry) && MESSAGE.test(kind))
      .length
  const named = /s(\d+):(call_\d+)/gu
  const placed = /\b([0-9a-f]{64})(?:@\d+)?#(\d+)/gu
  const identity = /\b((?:[a-z]+_)?[0-9a-f]{64})(@\d+)?\b/gu

  return {
    work,
    state,
    delivered,
    names,
    read,
    fateOf,
    entriesOf,
    segmentAt,
    /** The message that opened the work a Run is at. */
    openedBy(session: string, run: string): Entry | undefined {
      const entries = entriesOf(session)
      const [first] = openingOf(entries, run) ?? []
      const routed = entries.findIndex(
        ({ kind, payload }) =>
          kind === 'intake.routed' && (payload as { input?: string }).input === first,
      )
      return entries
        .slice(0, Math.max(routed, 0))
        .findLast(({ kind }) => kind.startsWith('message.'))
    },
    /** The name a domain has for a session at this moment. */
    nameOf: (session: SessionId): SessionId =>
      fault === 'keyed-by-segment'
        ? (`${session}@${String(segmentNow(session))}` as SessionId)
        : session,
    async open(name: string): Promise<SessionId> {
      const id = sessionId(hex((made += 1)))
      await this.opens(id, name)
      return id
    },
    /** A session a domain makes itself, known to the comparison by a name of its own. */
    async opens(id: SessionId, name: string) {
      names.set(id, name)
      if (seats.has(id)) return
      await memory.create(id)
      seats.set(id, { id, entries: [], copied: 0, calls: 0 })
    },
    async says(session: string, text: string) {
      const value = ordinaryInput(`said-${String((made += 1))}`)
      const [block] = value.message.blocks
      const message = { ...value.message, blocks: [{ ...block, text }] } as Ordinary['message']
      const input = {
        session: real(session),
        operation: memory.operation('says'),
        value: { ...value, message },
      }
      succeeded(await memory.commit('accept', input, PERSON), 'says')
    },
    /** The session takes up what waits, in the Run at work or a new one; false when it stays at rest. */
    async takesUp(session: string): Promise<boolean> {
      const id = real(session)
      const now = await memory.read(id)
      if (now.run.kind !== 'active') {
        if (runStartInputs(now).length === 0) return false
        await memory.start(id)
      }
      await memory.take(id)
      return true
    },
    async isAtWork(session: string): Promise<boolean> {
      return (await memory.read(real(session))).run.kind === 'active'
    },
    async rests(session: string) {
      if (await this.isAtWork(session)) await memory.ends(real(session))
    },
    /** One tool call of the agent, asked for and answered; its name is counted per segment, as a model does. */
    calls(session: string, name: string, args: Readonly<Record<string, string>>, shown: string) {
      const at = seat(session)
      const segment = segmentNow(session)
      const ordinal =
        entriesOf(session).filter(
          ({ id, kind }) => kind === 'message.assistant' && segmentAt(at.entries, id) === segment,
        ).length + 1
      const callId = `call_${String(ordinal)}`
      const entries = Object.entries(args).map(([key, value]) => ({
        key,
        value: { kind: 'string', value },
      }))
      const asked = { kind: 'tool_call', callId, name, arguments: { kind: 'object', entries } }
      append(at, 'message.assistant', { message: { role: 'assistant', blocks: [asked] } })
      const blocks = [
        { kind: 'tool_result', callId },
        { kind: 'text', text: shown },
      ]
      append(at, 'message.tool', { message: { role: 'tool', blocks } })
      at.calls += 1
      const ref = `s${String(segment)}:${callId}`
      callNumbers.set(`${at.id}/${ref}`, at.calls)
      return { ref, callId }
    },
    /** The Run at work saves a handoff; false when none is, or it saved one before. */
    async handsOn(session: string): Promise<boolean> {
      const now = await memory.read(real(session))
      if (now.run.kind !== 'active' || handsOff(now)) return false
      await memory.handsOff(real(session))
      return true
    },
    /** A Run that saved a handoff ends, and the next segment is there. */
    async changesOver(session: string) {
      if (handsOff(await memory.read(real(session)))) await memory.ends(real(session))
    },
    /** Whatever of a handoff is not done yet is done, and the Run at work takes up what waits. */
    async goesOn(session: string) {
      await this.changesOver(session)
      const now = await memory.read(real(session))
      if (now.run.kind === 'active' || isBetween(now)) await this.takesUp(session)
    },
    /** A value as the work has it: a session, a place or a call named by what it is in its work. */
    inTermsOfTheWork(session: string, value: unknown): unknown {
      const { id: at } = seat(session)
      const text = JSON.stringify(value)
        .replace(placed, (_all, id: string, entry: string) => `@${String(placeOf(id, entry))}`)
        .replace(named, ref => `#${String(callNumbers.get(`${at}/${ref}`) ?? ref)}`)
        .replace(identity, (all, id: string, segment = '') => {
          const name = names.get(id)
          return name === undefined ? all : `${name}${segment}`
        })
      return JSON.parse(text)
    },
  }
}
export type SessionWorld = ReturnType<typeof sessionWorld>
