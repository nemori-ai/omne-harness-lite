import {
  deliveryOf,
  foldInputFate,
  judgeRunStart,
  sendAlongLine,
  type InputId,
  type RunId,
  type RunTerminal,
  type SessionFailure,
  type SessionId,
  type TodoItemId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  TESTING_SOURCES,
  evidence,
  inputId,
  operationId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { decodeEntries } from '../src/entries.ts'
import {
  atRest,
  capturedBy,
  handoffTaskOf,
  undeliveredReason,
  type Undelivered,
} from './handoff-adapter.ts'
import {
  begin,
  continuation,
  createOf,
  end,
  handIn,
  handOff,
  inputOf,
  settle,
  take,
  valueFrom,
  world,
  type Ordinary,
  type Sender,
} from './line-scene.ts'

const ORIGIN = 'session-1' as SessionId
export const SEGMENTS = 3
const STEPS = 45
const LOST = 0.3

/** What the rulings say of a line, each one case of the random run. */
export const LINE_RULES = {
  runs: 'no act meets an answer that the rulings do not give',
  once: 'every input is processed once, or its end is on record',
  here: 'an input of the system or of a plugin opens no Run in a session that another one continues',
  call: 'R3 an input that chose a loop is processed in the session it was sent to',
  callTaken: 'R3 an input that chose a loop is taken by the open session it is sent to',
  stop: 'R2 after a stop nothing on the line starts until somebody speaks',
  takenBack: 'R7 an input whose take-back was answered as done starts no Run',
  unread: 'R7 words that no Run read are never answered as already read',
  goes: 'R2 R6 what waited goes along, at rest from an archived session; only a closed session refuses it',
  undelivered: 'R6 an input that could not go is on record with its reason',
  along:
    'the title and the to-dos of the handoff go along; what is changed there later stays there',
  head: 'a line has one head, and no handoff stops half way',
} as const
export type LineRule = keyof typeof LINE_RULES

/** The phase of a handoff that a session is in. */
const LINE_PHASES = ['head', 'leaving', 'owed', 'created', 'settled'] as const
type Phase = (typeof LINE_PHASES)[number]

type Sent = {
  sender: Sender
  name: string
  to: SessionId
  own: boolean
  more: Partial<Ordinary>
  known: boolean
  refused: SessionFailure['kind'] | null
}
type Todo = { session: SessionId; id: TodoItemId; status: 'pending' | 'completed' }

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

function lineOf(seed: number) {
  const next = random(seed)
  return {
    favourite: PAIRS[seed % PAIRS.length],
    next,
    pick: <T>(items: readonly T[]): T | undefined => items[Math.floor(next() * items.length)],
    w: world(),
    sessions: [ORIGIN] as SessionId[],
    made: new Set<string>([ORIGIN]),
    sequence: new Map<string, number>(),
    /** Every input a session took in, by the identity it has there. */
    names: new Map<InputId, string>(),
    values: new Map<InputId, Ordinary>(),
    sends: [] as Sent[],
    processed: [] as Readonly<{ name: string; session: SessionId; run: RunId }>[],
    takenBack: new Set<string>(),
    undelivered: new Set<string>(),
    /** `session/input` of what came to be there and starts nothing by itself. */
    resting: new Set<string>(),
    outcomes: new Map<string, RunTerminal['outcome']>(),
    titles: new Map<string, string>([[ORIGIN, 'input first']]),
    carriedTitles: new Map<string, string>(),
    todos: new Map<string, Todo>(),
    broken: new Map<LineRule, string>(),
    landed: new Map<string, number>(),
    trace: [] as string[],
    at: 0,
  }
}
type Line = ReturnType<typeof lineOf>

const violate = (l: Line, rule: LineRule, detail: string): void => {
  if (!l.broken.has(rule)) l.broken.set(rule, detail)
}
const read = (l: Line, session: SessionId): Promise<WorkSnapshot> => l.w.at(session).read()
const unique = (l: Line, what: string) => operationId(`${what}-${String((l.at += 1))}`)
const sequenceOf = (l: Line, session: SessionId): string => {
  const at = (l.sequence.get(session) ?? 0) + 1
  l.sequence.set(session, at)
  return String(at)
}
const NOT_CREATED = { failure: { kind: 'denied', action: 'accept' } } as const
const LOST_ANSWER = {
  failure: { kind: 'unavailable', owner: 'test', diagnostic: 'the answer was lost' },
} as const

function phaseOf(l: Line, session: SessionId, snapshot: WorkSnapshot): Phase {
  if (snapshot.continuedBy === undefined) return 'head'
  if (snapshot.handedOffRun !== undefined) return 'leaving'
  if (handoffTaskOf(snapshot) === undefined) return 'settled'
  return l.made.has(snapshot.continuedBy) ? 'created' : 'owed'
}

function fateIn(l: Line, session: SessionId, input: InputId, snapshot: WorkSnapshot) {
  const { access, port } = l.w.at(session)
  const rows = decodeEntries(port.controls.entriesOf(access.tenant, session), null)
  const entries = rows.flatMap(entry => ('ok' in entry ? [entry.ok] : []))
  return foldInputFate(input, entries, snapshot.attendance ?? 'attended')
}

/** Sends one request along the line; an answer that is lost leaves the sender with its debt. */
async function deliver(l: Line, sent: Sent, loses: boolean): Promise<string> {
  const { w } = l
  const answer = await sendAlongLine(sent.to, async session => {
    if (!l.made.has(session)) return NOT_CREATED
    const { name, sender, more, own } = sent
    const said = own
      ? await w.call(session, name, 'live')
      : await w.send(session, sender, name, more)
    if ('failure' in said) return said
    const input = inputOf(w.at(session), name)
    l.names.set(input, name)
    l.values.set(input, { ...valueFrom(sender, input), ...more })
    return loses ? LOST_ANSWER : said
  })
  if ('ok' in answer) {
    sent.known = true
    return 'taken'
  }
  const { kind } = answer.failure
  if (deliveryOf(answer).kind === 'refused') sent.refused = kind
  return kind
}

type Act = (l: Line, session: SessionId, snapshot: WorkSnapshot) => Promise<string | null>

const says =
  (sender: Sender, more: Partial<Ordinary> = {}, own = false): Act =>
  async (l, session, { lifecycle }) => {
    const to = sender === 'person' ? session : ORIGIN
    const name = `${sender}-${String(l.sends.length)}`
    const sent: Sent = { sender, name, to, own, more, known: false, refused: null }
    l.sends.push(sent)
    const answer = await deliver(l, sent, l.next() < LOST)
    const taken = l.names.has(inputOf(l.w.at(to), name))
    if (own && !taken && lifecycle !== 'archived')
      violate(l, 'callTaken', `${name} is refused: ${answer}`)
    if (sender === 'person' && !taken) l.trace.push(`${name} to ${to} is not taken: ${answer}`)
    return sender === 'person' && !taken ? null : `${name} ${answer}`
  }

const urgent: Act = async (l, session, { run }) => {
  if (run.kind !== 'active') return null
  const name = `person-${String(l.sends.length)}`
  const answer = await l.w.urgent(session, name, run.run)
  if ('failure' in answer) return null
  const input = inputOf(l.w.at(session), name)
  const base = { sender: 'person', name, to: session, own: false, more: {} } as const
  l.sends.push({ ...base, known: true, refused: null })
  l.names.set(input, name)
  l.values.set(input, valueFrom('person', input))
  return name
}

const again: Act = async l => {
  const sent = l.pick(l.sends.filter(item => !item.known && item.refused === null))
  return sent === undefined ? null : `${sent.name} ${await deliver(l, sent, false)}`
}

const takesBack: Act = async (l, session) => {
  const mine = l.sends.filter(
    ({ sender, to, name }) =>
      sender === 'person' &&
      to === session &&
      !l.takenBack.has(name) &&
      l.names.has(inputOf(l.w.at(to), name)),
  )
  const sent = l.pick(mine)
  if (sent === undefined) return null
  const { name } = sent
  const input = inputOf(l.w.at(session), name)
  const wasRead = l.processed.some(item => item.name === name)
  const answer = await sendAlongLine(session, async at => {
    if (!l.made.has(at)) return NOT_CREATED
    const said = await l.w.takeBack(at, input)
    if ('ok' in said || said.failure.kind !== 'conflict' || wasRead) return said
    const fate = fateIn(l, at, input, await read(l, at))
    if (fate !== null && fate.kind !== 'settled')
      violate(l, 'unread', `${name} is ${fate.kind} in ${at}, answered as already read`)
    return said
  })
  if ('failure' in answer) return `${name} ${answer.failure.kind}`
  l.takenBack.add(name)
  if (wasRead) violate(l, 'takenBack', `${name} was read before`)
  return `${name} taken back`
}

const runs: Act = async (l, session, before) => {
  const eligible = judgeRunStart(before, 'interactive')
  if (eligible.kind !== 'eligible') return null
  const s = l.w.at(session)
  const { initial } = eligible
  const names = initial.map(input => l.names.get(input) ?? String(input))
  if (initial.every(input => l.resting.has(`${session}/${input}`)))
    violate(l, 'stop', `${session} starts with ${names.join('+')}`)
  await s.start(String(unique(l, 'start')))
  l.sequence.delete(session)
  for (const input of initial) await handIn(s, input)
  await take(s, sequenceOf(l, session), initial)
  const { run } = (await s.active()).run
  for (const name of names) {
    const sent = l.sends.find(item => item.name === name)
    if (l.takenBack.has(name)) violate(l, 'takenBack', `${name} starts a Run in ${session}`)
    if (sent?.own === true && sent.to !== session)
      violate(l, 'call', `${name} was sent to ${sent.to} and starts a Run in ${session}`)
    if (before.continuedBy !== undefined && (sent?.sender !== 'person' || sent.to !== session))
      violate(l, 'here', `${name} starts a Run in ${session}`)
    l.processed.push({ name, session, run })
  }
  return names.join('+')
}

const ends =
  (outcome: 'completed' | 'failed'): Act =>
  async (l, session, { run }) => {
    if (run.kind !== 'active') return null
    await end(l.w.at(session), sequenceOf(l, session), outcome)
    return outcome
  }

const stops: Act = async (l, session, { run }) => {
  if (run.kind !== 'active') return null
  const s = l.w.at(session)
  const input = {
    ...s.base,
    operation: unique(l, 'stop'),
    run: run.run,
    urgency: 'graceful',
  } as const
  succeeded(await s.commit({ kind: 'cancelRun', input }), 'stop')
  return 'stopped'
}

const controls =
  (kind: 'archive' | 'unarchive'): Act =>
  async (l, session, { lifecycle }) => {
    if ((lifecycle === 'archived') !== (kind === 'unarchive')) return null
    await l.w.at(session).control(kind, String(unique(l, kind)))
    return kind
  }

const handsOff: Act = async (l, session, { run, continuedBy, creation }) => {
  if (run.kind !== 'active') return null
  const goesOn = continuedBy === undefined
  if (goesOn && l.sessions.length === SEGMENTS) return null
  const answer = await handOff(l.w.at(session), String(unique(l, 'handoff')))
  if ('ok' in answer !== goesOn)
    violate(l, 'head', `${session} hands off: ${JSON.stringify(answer)}`)
  if (!('ok' in answer) || !goesOn) return null
  const { successor } = handoffTaskOf(await read(l, session))!
  l.sessions.push(successor)
  l.carriedTitles.set(successor, l.titles.get(session) ?? creation.title ?? '')
  for (const todo of l.todos.values())
    if (todo.session === session && todo.status === 'pending') todo.session = successor
  return successor
}

/** The session that goes on, once the Run that handed off ended: its baton wakes it unless that Run was stopped. */
const creates: Act = async (l, session, origin) => {
  if (phaseOf(l, session, origin) !== 'owed') return null
  const successor = origin.continuedBy!
  const name = `baton-${String(l.sessions.indexOf(successor))}`
  const input = inputId(name)
  const rests = l.outcomes.get(session) === 'cancelled'
  const source = rests ? TESTING_SOURCES.quiet : TESTING_SOURCES.system
  const initial = { ...valueFrom('system', input), source }
  const s = l.w.at(successor)
  const made = continuation(origin, { initial })
  succeeded(await l.w.as('system', () => createOf(s, made)), 'create')
  l.made.add(successor)
  l.names.set(input, name)
  if (rests) l.resting.add(`${successor}/${input}`)
  const title = (await s.read()).creation.title
  const expected = l.carriedTitles.get(successor)
  l.titles.set(successor, String(expected))
  if (title !== expected)
    violate(l, 'along', `the title is ${String(title)}, not ${String(expected)}`)
  await todosHold(l, successor)
  return rests ? 'at rest' : 'waking'
}

const forwards: Act = async (l, session, origin) => {
  if (phaseOf(l, session, origin) !== 'created') return null
  const task = handoffTaskOf(origin)!
  const loses = l.next() < LOST
  const rests = origin.lifecycle === 'archived'
  const undelivered: Undelivered[] = []
  for (const input of capturedBy(task)) {
    const name = l.names.get(input) ?? String(input)
    const spoken = l.sends.find(item => item.name === name)?.sender === 'person'
    const sender: Sender = spoken ? 'person' : 'system'
    const value = spoken ? l.values.get(input)! : valueFrom('system', input)
    let taker: SessionId = task.successor
    const answer = await sendAlongLine(task.successor, async to => {
      taker = to
      if (!l.made.has(to)) return NOT_CREATED
      return l.w.forward(to, sender, input, rests ? atRest(value) : value)
    })
    const delivery = deliveryOf(answer)
    if (delivery.kind === 'later') return `waits for ${delivery.diagnostic}`
    if (delivery.kind === 'unknown') return 'waits for an answer'
    if (delivery.kind === 'refused') {
      if (delivery.reason !== 'archived')
        violate(l, 'goes', `${name} cannot go: ${JSON.stringify(answer)}`)
      undelivered.push({ input, reason: delivery.reason })
    } else if ('ok' in answer && rests && !(answer.ok as { recovered?: boolean }).recovered)
      l.resting.add(`${taker}/${input}`)
  }
  if (loses) return 'the answers were lost'
  succeeded(await settle(l.w.at(session), task, undelivered), 'settle')
  const after = await read(l, session)
  for (const { input, reason } of undelivered) {
    const name = l.names.get(input)!
    const fate = fateIn(l, session, input, after)
    l.undelivered.add(name)
    if (fate === null || undeliveredReason(fate) !== reason)
      violate(
        l,
        'undelivered',
        `${name} could not go (${reason}), its fate is ${JSON.stringify(fate)}`,
      )
  }
  return `settled ${undelivered.map(({ input }) => l.names.get(input)).join('+')}`
}

const renames: Act = async (l, session, { lifecycle }) => {
  if (lifecycle === 'archived') return null
  const s = l.w.at(session)
  const operation = unique(l, 'title')
  const value = String(operation)
  const declaration = { kind: 'title', value, authorization: evidence('login') } as const
  succeeded(
    await s.commit({ kind: 'change', input: { ...s.base, operation, declaration } }),
    'title',
  )
  l.titles.set(session, value)
  return value
}

const adds: Act = async (l, session, { lifecycle }) => {
  if (lifecycle === 'archived') return null
  const s = l.w.at(session)
  const operation = unique(l, 'todo')
  const text = String(operation)
  const made = succeeded(
    await s.commit({ kind: 'addTodo', input: { ...s.base, operation, text } }),
    'todo',
  )
  l.todos.set(text, { session, id: made.item.id, status: 'pending' })
  return text
}

const completes: Act = async (l, session, { lifecycle }) => {
  const open = [...l.todos].filter(
    ([, todo]) => todo.session === session && todo.status === 'pending',
  )
  const found = l.pick(open)
  if (lifecycle === 'archived' || found === undefined) return null
  const [text, todo] = found
  const s = l.w.at(session)
  const input = { ...s.base, operation: unique(l, 'done'), item: todo.id }
  succeeded(await s.commit({ kind: 'markTodoComplete', input }), 'done')
  todo.status = 'completed'
  return text
}

async function todosHold(l: Line, session: SessionId): Promise<void> {
  const { todos } = await read(l, session)
  const there = (todos ?? []).map(({ text, status }) => `${text} ${status}`).sort()
  const expected = [...l.todos]
    .filter(([, todo]) => todo.session === session)
    .map(([text, { status }]) => `${text} ${status}`)
    .sort()
  if (JSON.stringify(there) !== JSON.stringify(expected))
    violate(l, 'along', `${session} has ${there.join()}, not ${expected.join()}`)
}

const EVERY: readonly Phase[] = LINE_PHASES

/** Each act with its weight, and the phases in which it can land. */
const ACTS: Readonly<
  Record<
    string,
    Readonly<{ weight: number; act: Act; lands: readonly Phase[]; run?: 'active' | 'idle' }>
  >
> = {
  person: { weight: 3, act: says('person'), lands: EVERY },
  later: { weight: 1, act: says('person', { afterRun: true }), lands: EVERY },
  call: { weight: 2, act: says('person', {}, true), lands: EVERY },
  urgent: { weight: 2, act: urgent, lands: EVERY, run: 'active' },
  system: { weight: 2, act: says('system'), lands: EVERY },
  plugin: { weight: 1, act: says('plugin'), lands: EVERY },
  again: { weight: 2, act: again, lands: EVERY },
  'take-back': { weight: 3, act: takesBack, lands: EVERY },
  run: {
    weight: 4,
    act: runs,
    lands: EVERY.filter(phase => phase !== 'leaving'),
    run: 'idle',
  },
  complete: { weight: 2, act: ends('completed'), lands: EVERY, run: 'active' },
  fail: { weight: 1, act: ends('failed'), lands: EVERY, run: 'active' },
  stop: { weight: 1, act: stops, lands: EVERY, run: 'active' },
  handoff: { weight: 4, act: handsOff, lands: ['head'], run: 'active' },
  create: { weight: 1, act: creates, lands: ['owed'] },
  forward: { weight: 2, act: forwards, lands: ['created'] },
  archive: { weight: 1, act: controls('archive'), lands: EVERY },
  unarchive: {
    weight: 2,
    act: controls('unarchive'),
    // An archive ends the Run that is leaving.
    lands: EVERY.filter(phase => phase !== 'leaving'),
  },
  rename: { weight: 1, act: renames, lands: EVERY },
  'todo-add': { weight: 2, act: adds, lands: EVERY },
  'todo-done': { weight: 1, act: completes, lands: EVERY },
}

/** Each `act@phase` that can land. */
export const PAIRS: readonly string[] = Object.entries(ACTS).flatMap(([name, { lands }]) =>
  lands.map(phase => `${name}@${phase}`),
)
/** The weight of the one pair that the seed of a line gives it. */
const FAVOURED = 12

/** An act that can land in a session as it is now, drawn by weight; most of the sessions drawn have handed off. */
async function draw(l: Line): Promise<readonly [string, SessionId]> {
  const made = l.sessions.filter(session => l.made.has(session))
  const earlier = l.next() < 0.6 ? made.slice(0, -1) : []
  const session = l.pick(earlier.length > 0 ? earlier : made)!
  const snapshot = await read(l, session)
  const phase = phaseOf(l, session, snapshot)
  const state = snapshot.run.kind === 'active' ? 'active' : 'idle'
  const names = Object.entries(ACTS).flatMap(([name, { weight, lands, run }]) =>
    lands.includes(phase) && (run ?? state) === state
      ? Array.from({ length: `${name}@${phase}` === l.favourite ? FAVOURED : weight }, () => name)
      : [],
  )
  return [l.pick(names)!, session]
}

/** One act on one session, and what follows from it for the inputs of its Run. */
async function perform(l: Line, name: string, session: SessionId, counts = true): Promise<boolean> {
  const before = await read(l, session)
  const phase = phaseOf(l, session, before)
  let landed: string | null
  try {
    landed = await ACTS[name]!.act(l, session, before)
  } catch (error) {
    violate(l, 'runs', `${name} in ${session} (${phase}): ${String(error).slice(0, 300)}`)
    landed = 'failed'
  }
  if (landed === null) return false
  const segment = String(l.sessions.indexOf(session) + 1)
  l.trace.push(`${name}(${segment}, ${phase}): ${landed}`)
  if (counts) l.landed.set(`${name}@${phase}`, (l.landed.get(`${name}@${phase}`) ?? 0) + 1)
  const after = await read(l, session)
  if (before.run.kind !== 'active' || after.run.kind !== 'terminal') return true
  const { run, outcome } = after.run.terminal
  if (before.handedOffRun === run) l.outcomes.set(session, outcome)
  // A failed Run that did not hand off gives back what it took: a later one processes it.
  else if (outcome === 'failed') l.processed = l.processed.filter(item => item.run !== run)
  return true
}

const retries = async (l: Line, session: SessionId): Promise<void> => {
  const { awaitingPerson, run, lifecycle } = await read(l, session)
  if (awaitingPerson !== true || run.kind !== 'terminal' || lifecycle === 'archived') return
  const s = l.w.at(session)
  const input = { ...s.base, operation: unique(l, 'retry'), run: run.terminal.run }
  await s.commit({ kind: 'retryRun', input })
}

/** What is at rest goes on when somebody speaks. */
const speaks = async (l: Line, session: SessionId): Promise<void> => {
  const snapshot = await read(l, session)
  const waits = judgeRunStart(snapshot, 'interactive').kind === 'no-input'
  if (waits && snapshot.pending.length > 0) await perform(l, 'person', session, false)
}

/** Everything that is owed is done: what is left then is lost. */
async function closes(l: Line): Promise<void> {
  for (let round = 0; round < 2 * SEGMENTS + 2; round += 1) {
    const acts = l.trace.length
    for (const session of l.sessions) {
      if (!l.made.has(session)) continue
      await perform(l, 'complete', session, false)
      await perform(l, 'create', session, false)
      for (let at = 0; at < 20 && (await perform(l, 'forward', session, false)); at += 1);
      await retries(l, session)
      if (round >= SEGMENTS) await speaks(l, session)
      await perform(l, 'run', session, false)
      await perform(l, 'complete', session, false)
    }
    for (const sent of l.sends)
      if (!sent.known && sent.refused === null) await deliver(l, sent, false)
    if (round > SEGMENTS && l.trace.length === acts) return
  }
}

async function judgesTheEnd(l: Line): Promise<void> {
  const snapshots = new Map<SessionId, WorkSnapshot>()
  for (const session of l.sessions)
    if (l.made.has(session)) snapshots.set(session, await read(l, session))
  const dropped = new Set<string>()
  for (const [input, name] of l.names)
    for (const [session, snapshot] of snapshots)
      if (fateIn(l, session, input, snapshot)?.kind === 'settled') dropped.add(name)
  const all = [...l.sends.map(sent => sent.name), ...l.names.values()]
  for (const name of new Set(all)) {
    const times = l.processed.filter(item => item.name === name).length
    const refused = l.sends.find(sent => sent.name === name)?.refused != null
    const onRecord =
      l.takenBack.has(name) || l.undelivered.has(name) || dropped.has(name) || refused
    if (times > 1 || (times === 0 && !onRecord))
      violate(l, 'once', `${name}: ${String(times)} times`)
  }
  const heads = [...snapshots.values()].filter(item => item.continuedBy === undefined)
  if (heads.length !== 1) violate(l, 'head', `${String(heads.length)} heads`)
  for (const [session, snapshot] of snapshots) {
    if (handoffTaskOf(snapshot) !== undefined) violate(l, 'head', `${session} is not settled`)
    if (snapshot.lifecycle !== 'archived' && snapshot.pending.length > 0)
      violate(
        l,
        'once',
        `${session} still holds ${snapshot.pending.map(id => l.names.get(id)).join()}`,
      )
    await todosHold(l, session)
  }
}

export type Driven = Readonly<{
  broken: ReadonlyMap<LineRule, string>
  landed: ReadonlyMap<string, number>
  trace: readonly string[]
  /** How many acts of the trace the seed drew; the rest bring the line to its end. */
  drawn: number
  segments: number
}>

/** A line of up to three sessions, driven at random by the seed for so many steps, then to its end. */
export async function drive(seed: number, steps = STEPS): Promise<Driven> {
  const l = lineOf(seed)
  await begin(l.w.first)
  const first = inputId('first')
  l.names.set(first, 'person-first')
  l.values.set(first, valueFrom('person', first))
  await handIn(l.w.first, first)
  await take(l.w.first, sequenceOf(l, ORIGIN), [first])
  const { run } = (await l.w.first.active()).run
  l.processed.push({ name: 'person-first', session: ORIGIN, run })
  for (let step = 0; step < steps; step += 1) {
    const [name, session] = await draw(l)
    await perform(l, name, session)
  }
  const drawn = l.trace.length
  await closes(l)
  await judgesTheEnd(l)
  const { broken, landed, trace, sessions } = l
  trace.splice(drawn, 0, '-- to its end --')
  return { broken, landed, trace, drawn, segments: sessions.length }
}

/** A short prefix of the steps of a seed that still breaks the rule, by halves. */
export async function shortened(seed: number, rule: LineRule): Promise<Driven> {
  let least = await drive(seed)
  for (let [low, high] = [0, STEPS]; low < high;) {
    const half = Math.floor((low + high) / 2)
    const driven = await drive(seed, half)
    if (driven.broken.has(rule)) [high, least] = [half, driven]
    else low = half + 1
  }
  return least
}
