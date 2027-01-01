import { createHash } from 'node:crypto'
import {
  foldInputFate,
  judgeRunStart,
  loopSelectionText,
  runStartInputs,
  segmentOf,
  type InputFate,
  type InputId,
  type RunId,
  type WorkSnapshot,
} from '../src/index.ts'
import type { SessionEntry } from '../src/entries.ts'
import { evidence, inputId } from '../src/testing.ts'
import {
  OPERATIONS,
  RUN_LOOP,
  accept,
  keepsTheCall,
  takeBackFor,
  type Node,
  type Operation,
} from './changeover-operations.ts'
import {
  commit,
  committed,
  created,
  wordsOf,
  type Core,
  type Session,
} from './changeover-session.ts'

/** What must hold after every commit; the names are those of the model of a work thread, where it has one. */
export const RULES = {
  reduced: 'every batch that decide writes is reduced',
  OneCurrent:
    'a session opens with the end of the Run that handed off, in one commit, and never otherwise',
  HandedOffEndsSo: 'a Run that saved a handoff ends as handed off or cancelled',
  KnowsTheWork: 'a session that follows begins with the handoff',
  place: 'an input is in one place, and its fate tells it',
  AStopIsAStop: 'after a stop nothing goes on by itself',
  goesOn:
    'work that goes on waits as one input that opens the next Run, unless its unit was paused',
  loop: 'the work goes on in the loop it was in',
  anew: 'nothing the model read before counts as read in the session that follows',
  archived: 'an archived thread holds no input',
  OutcomeIsTold:
    'the outcome of a call in the background becomes one input, or is kept with its reason, whichever session it comes to',
  NumbersDiffer: 'the number of a call stays, and names the session it was started in',
  StoppedIsQuiet: 'the outcome of a stopped call opens no Run',
  Unheld: 'a call in the background, stopped or not, holds no compaction back',
} as const
export type Rule = keyof typeof RULES
export type Found = Readonly<{ path: readonly string[]; detail: string }>
type Violate = (rule: Rule, detail: string) => void
type Place = 'pending' | 'taken' | 'answered' | 'gone'

const text = (value: unknown): string => JSON.stringify(value)
const ofKind = <K extends SessionEntry['kind']>(entries: readonly SessionEntry[], kind: K) =>
  entries.filter((entry): entry is Extract<SessionEntry, { kind: K }> => entry.kind === kind)

/** Where every input is, from the log alone and by the words of the specification: what a Run that handed off took is where the input is that goes on for it. */
function placesOf({ log, snapshot }: Session): ReadonlyMap<InputId, Place> {
  const own = new Map<InputId, Place>()
  const goesWith = new Map<InputId, InputId>()
  let took: InputId[] = []
  const move = (inputs: Iterable<InputId>, to: Place, from: Place = 'pending'): void => {
    for (const input of inputs) if (own.get(input) === from) own.set(input, to)
  }
  let initial: readonly InputId[] = []
  let handed: InputId[] = []
  // A reply answers what the Run took before it, and taking is delivering: the log may tell of the take later.
  let replies = 0
  const shown = new Map<InputId, number>()
  let replied = new Set<InputId>()
  for (const entry of log)
    switch (entry.kind) {
      case 'intake.routed':
        if ('input' in entry) own.set(entry.input, 'pending')
        break
      case 'run.started':
        took = []
        handed = []
        replied = new Set()
        initial = entry.initial
        break
      case 'intake.handed-over':
        handed.push(entry.input)
        break
      case 'run.batch-taken':
        move(entry.batch.ordered, 'taken')
        took.push(...entry.batch.ordered)
        for (const input of entry.batch.ordered)
          if (replies > (shown.get(input) ?? replies)) replied.add(input)
        break
      case 'message.delivered':
        shown.set(entry.input, replies)
        break
      case 'message.assistant':
        replies += 1
        for (const input of took) replied.add(input)
        break
      case 'intake.taken-back':
      case 'intake.dropped':
        move([entry.input], 'gone')
        break
      case 'intake.released':
        move(entry.inputs, 'gone')
        break
      case 'session.archived':
        move(own.keys(), 'gone')
        break
      case 'run.terminal': {
        const { outcome } = entry.terminal
        const lapses = outcome === 'failed' && snapshot.attendance === 'unattended'
        if (lapses) move([...initial, ...handed], 'answered')
        if (outcome === 'cancelled') move(initial, 'gone')
        const to: Record<typeof outcome, Place> = {
          completed: 'answered',
          cancelled: 'gone',
          failed: lapses ? 'answered' : 'pending',
          'handed-off': 'taken',
        }
        if (outcome !== 'handed-off') move(replied, 'answered', 'taken')
        move(took, to[outcome], 'taken')
        break
      }
      case 'session.opened':
        for (const input of took)
          if (own.get(input) !== 'taken') continue
          else if (entry.goesOn === null) own.set(input, 'answered')
          else goesWith.set(input, entry.goesOn.input)
        break
    }
  const at = (input: InputId): Place => {
    const next = goesWith.get(input)
    if (next === undefined) return own.get(input)!
    const place = at(next)
    return place === 'pending' && !wasTaken(log, next) ? 'taken' : place
  }
  return new Map([...own.keys()].map(input => [input, at(input)]))
}

const wasTaken = (log: readonly SessionEntry[], input: InputId): boolean =>
  log.some(entry => entry.kind === 'run.batch-taken' && entry.batch.ordered.includes(input))

const placeTold = (fate: InputFate): Place => {
  if (fate.kind === 'settled' || fate.kind === 'refused') return 'gone'
  return fate.kind === 'answered' && fate.terminal === 'active' ? 'taken' : fate.kind
}

function judgePlaces({ session }: Node, violate: Violate): void {
  const { log, snapshot } = session
  const places = placesOf(session)
  for (const [input, place] of places) {
    const fate = foldInputFate(input, log, snapshot.attendance ?? 'attended')
    if (fate === null || placeTold(fate) !== place)
      violate('place', `${input} is ${place}, its fate says ${text(fate)}`)
  }
  const pending = [...ownPending(log, places)].sort()
  if (text(pending) !== text([...snapshot.pending].sort()))
    violate('place', `pending ${text(snapshot.pending)}, by the log ${text(pending)}`)
}

// An input that goes with another is not pending itself, wherever that other one is.
function ownPending(log: readonly SessionEntry[], places: ReadonlyMap<InputId, Place>) {
  const carried = new Set<InputId>()
  let took: InputId[] = []
  for (const entry of log) {
    if (entry.kind === 'run.started') took = []
    if (entry.kind === 'run.batch-taken') took.push(...entry.batch.ordered)
    if (entry.kind === 'session.opened' && entry.goesOn !== null)
      for (const input of took) if (input !== entry.goesOn.input) carried.add(input)
  }
  return [...places].flatMap(([input, place]) =>
    place === 'pending' && !carried.has(input) ? [input] : [],
  )
}

function judgeOpened(
  before: Node,
  after: Node,
  written: readonly SessionEntry[],
  violate: Violate,
) {
  const was = before.session.snapshot
  const now = after.session.snapshot
  const [opened, ...more] = ofKind(written, 'session.opened')
  const [ended] = ofKind(written, 'run.terminal')
  const saved = was.handedOff?.run
  const closes = saved !== undefined && ended?.terminal.run === saved
  if (more.length > 0 || (opened !== undefined) !== closes)
    violate('OneCurrent', `opened ${text(opened ?? null)} with the end ${text(ended ?? null)}`)
  if (segmentOf(now) !== segmentOf(was) + (opened === undefined ? 0 : 1))
    violate('OneCurrent', `session ${segmentOf(was)} to ${segmentOf(now)}`)
  if (closes && !['handed-off', 'cancelled'].includes(ended!.terminal.outcome))
    violate('HandedOffEndsSo', ended!.terminal.outcome)
  if (opened === undefined) return
  const at = after.session.log.indexOf(opened)
  const first = after.session.log[at + 1]
  if (now.segment?.from !== after.session.rows[at]?.id || first?.kind !== 'message.system_reminder')
    violate('KnowsTheWork', `begins at ${text(now.segment)} with ${text(first)}`)
  if (now.deliveredTail !== undefined || now.adoptsAnew !== true || now.residents !== was.residents)
    violate('anew', text([now.deliveredTail, now.residents.length, now.adoptsAnew === undefined]))
  judgeGoesOn(now, ended!.terminal.outcome === 'cancelled', ended?.bounded?.kind, violate)
}

function judgeGoesOn(
  now: WorkSnapshot,
  cancelled: boolean,
  bounded: string | undefined,
  violate: Violate,
): void {
  const { goingOn } = now
  const paused = bounded === 'unit-paused'
  const lapses = paused && now.attendance === 'unattended'
  if (cancelled || lapses) {
    if (goingOn !== undefined) violate('AStopIsAStop', `${goingOn.input} goes on`)
    return
  }
  if (goingOn === undefined || !now.pending.includes(goingOn.input))
    return violate('goesOn', 'no input goes on with the work')
  const started = judgeRunStart(now, 'interactive').kind
  if (started !== (paused ? 'awaiting-person' : 'eligible')) violate('goesOn', started)
}

const STOPS: ReadonlySet<string> = new Set(['stop', 'stop-first'])

function judgeStop(before: Node, after: Node, name: string, violate: Violate): void {
  if (!STOPS.has(name.split('#')[0]!)) return
  const { snapshot } = after.session
  if (snapshot.run.kind === 'active') return violate('AStopIsAStop', 'a Run is still going')
  if (snapshot.goingOn !== undefined) violate('AStopIsAStop', 'the work still goes on')
  const said = new Set(before.session.snapshot.pending)
  const opens = runStartInputs(snapshot).filter(input => !said.has(input))
  if (opens.length > 0) violate('AStopIsAStop', `${text(opens)} would open a Run`)
}

function judgeLoop(before: Node, written: readonly SessionEntry[], now: WorkSnapshot, v: Violate) {
  const [started] = ofKind(written, 'run.started')
  const { goingOn } = before.session.snapshot
  if (started === undefined || now.run.kind !== 'active' || goingOn === undefined) return
  if (!started.initial.includes(goingOn.input)) return v('goesOn', 'the next Run leaves it behind')
  const [ran, runs] = [goingOn.loop, now.run.loop!].map(loopSelectionText)
  if (ran !== runs) v('loop', `${ran} became ${runs}`)
}

const eligible = (snapshot: WorkSnapshot) =>
  judgeRunStart(snapshot, 'interactive').kind === 'eligible'

function judgeCall(before: Node, after: Node, written: readonly SessionEntry[], violate: Violate) {
  const was = before.session.snapshot
  const now = after.session.snapshot
  const routed = ofKind(written, 'intake.routed').flatMap(entry =>
    'input' in entry && entry.input.startsWith('bg_') ? [entry.input] : [],
  )
  const [settled] = ofKind(written, 'call.background-settled')
  const told = settled?.disposition.kind === 'input' ? [settled.disposition.input] : []
  if (text(routed) !== text(told))
    violate('OutcomeIsTold', `${text(settled ?? null)} with ${text(routed)}`)
  const all = ofKind(after.session.log, 'call.background-settled')
  if (all.length > 1) violate('OutcomeIsTold', `told ${all.length} times`)
  const wasTakenIn = ofKind(before.session.log, 'session.archived').length > 0
  const closed = wasTakenIn || (was.run.kind !== 'active' && was.frozen !== null)
  if (settled !== undefined && (told.length === 0) !== closed)
    violate('OutcomeIsTold', text(settled.disposition))
  const numbers = ({ backgroundCalls = [] }: WorkSnapshot) =>
    backgroundCalls.map(({ ordinal, startedIn }) => [ordinal, startedIn])
  const [moved] = ofKind(written, 'call.backgrounded')
  const expected = moved === undefined ? numbers(was) : [[1, segmentOf(was)]]
  if (text(numbers(now)) !== text(expected)) violate('NumbersDiffer', text(numbers(now)))
  const stopped = before.used.includes('stop-call')
  if (settled !== undefined && stopped && !eligible(was) && eligible(now))
    violate('StoppedIsQuiet', 'a Run would open')
  const kinds = ['call.backgrounded', 'control.requested', 'session.opened']
  if (now.backgroundCalls !== undefined && written.some(({ kind }) => kinds.includes(kind)))
    if (keepsTheCall(after.session)) violate('Unheld', written.map(({ kind }) => kind).join())
}

export function judge(before: Node, after: Node, name: string, violate: Violate): void {
  const written = after.session.log.slice(before.session.log.length)
  const now = after.session.snapshot
  judgeOpened(before, after, written, violate)
  judgeStop(before, after, name, violate)
  judgeLoop(before, written, now, violate)
  judgePlaces(after, violate)
  judgeCall(before, after, written, violate)
  if (now.lifecycle === 'archived' && now.pending.length > 0) violate('archived', text(now.pending))
}

/** What one state may still do, without the identities a log gives: two histories that agree on it go on alike. */
function digest({ session, used, first }: Node): string {
  const { snapshot } = session
  const { run, handedOff, goingOn, segment } = snapshot
  const active = run.kind === 'active' ? run.run : null
  const names = (id: RunId | null | undefined) => [id === active, id === first]
  const standing = [
    snapshot.lifecycle,
    snapshot.frozen !== null,
    run.kind === 'active' ? [names(run.run), run.initial, run.loop] : null,
    run.kind === 'terminal' ? [names(run.terminal.run), run.terminal.outcome] : null,
    (snapshot.changes ?? []).map(change => (change.kind === 'loop' ? change.name : null)),
    [snapshot.pending, snapshot.handed, snapshot.taken, snapshot.unanswered],
    snapshot.deliveredTail,
    snapshot.awaitingPerson,
    snapshot.deferredInputs?.map(({ input, run: of }) => [input, of === null, names(of)]),
    [handedOff !== undefined, snapshot.compactionRequest, segment?.ordinal],
    goingOn === undefined ? null : [goingOn.input, goingOn.loop, goingOn.runs.map(names)],
    snapshot.controls.map(item => item.state),
    session.caller === undefined ? null : [names(session.caller.run as RunId)],
    (snapshot.backgroundCalls ?? []).map(item => [
      item.startedIn,
      item.stop?.operation,
      item.settled,
    ]),
  ]
  const all = text([standing, [...used].sort(), [...placesOf(session)]])
  return createHash('sha1').update(all).digest('base64')
}

export type Bounds = Readonly<{
  core: Core
  depth: number
  /** The history every other one begins with, after the first Run took the words of a person. */
  given?: readonly string[]
  operations?: readonly string[]
  attendance?: 'unattended'
}>

const named = (name: string): Operation => {
  const found = OPERATIONS.find(item => item.name === name)
  if (found === undefined) throw new Error(`no operation ${name}`)
  return found
}

function after(before: Node, name: string, session: Session): Node {
  const { run } = session.snapshot
  return {
    session,
    path: [...before.path, name],
    used: [...before.used, name],
    first: before.first ?? (run.kind === 'active' ? run.run : null),
  }
}

export function origin({ core, attendance }: Pick<Bounds, 'core' | 'attendance'>): Node {
  const empty = created(core, {
    initialLoop: { name: RUN_LOOP, basis: evidence(RUN_LOOP) },
    ...(attendance === undefined ? {} : { attendance }),
  })
  const session = committed(commit(empty, accept(wordsOf('person', 'first'))))
  let node: Node = { session, path: [], used: [], first: null }
  for (const name of ['start', 'hand', 'take'])
    node = after(node, name, committed(named(name).act(node, `first-${name}`)!))
  return { ...node, path: ['the Run took first'], used: [] }
}

function* nextOf(node: Node, operations: readonly Operation[], takesBack: boolean) {
  for (const operation of operations) {
    const times = node.used.filter(item => item.split('#')[0] === operation.name).length
    if (times >= (operation.most ?? 1)) continue
    yield { operation, name: times === 0 ? operation.name : `${operation.name}#${times + 1}` }
  }
  if (!takesBack) return
  for (const input of placesOf(node.session).keys()) {
    const name = `take-back:${input}`
    if (!node.used.includes(name)) yield { operation: takeBackFor(input), name }
  }
}

export type Search = Readonly<{
  /** The shortest history that breaks each rule. */
  broken: ReadonlyMap<Rule, Found>
  states: number
  /** The operations that were committed while a Run was closing, and after a session had followed. */
  reached: ReadonlySet<string>
}>

// The first words are still being worked on, whichever Run does it.
const worksOnFirst = ({ session }: Node): boolean =>
  placesOf(session).get(inputId('first')) === 'taken'

const phaseOf = ({ session: { snapshot } }: Node): string => {
  if (snapshot.handedOff !== undefined) return 'closing'
  if (snapshot.goingOn !== undefined) return snapshot.run.kind === 'active' ? 'goes-on' : 'between'
  return snapshot.segment === undefined ? 'first' : 'later'
}

/** Every history of the operations up to `depth` long, breadth first; histories that end in one state count once. */
export function search(bounds: Bounds): Search {
  const { depth, given = [], operations: names } = bounds
  const operations = OPERATIONS.filter(({ name }) => names?.includes(name) ?? true)
  const broken = new Map<Rule, Found>()
  const reached = new Set<string>()
  const step = (node: Node, operation: Operation, name: string): Node | null => {
    const answer = operation.act(node, name)
    const path = [...node.path, name]
    const violate: Violate = (rule, detail) => {
      if (!broken.has(rule)) broken.set(rule, { path, detail })
    }
    if (answer?.kind === 'quarantined') violate('reduced', answer.diagnostic)
    if (answer?.kind === 'answered' && worksOnFirst(node))
      violate('AStopIsAStop', `the work goes on, and the stop is answered ${text(answer.answer)}`)
    if (answer?.kind !== 'committed') return null
    reached.add(`${operation.name}@${phaseOf(node)}`)
    const made = after(node, name, answer.session)
    judge(node, made, name, violate)
    return made
  }
  let start = origin(bounds)
  for (const name of given) {
    const next = step(start, named(name), name)
    if (next === null) throw new Error(`${name} is not taken after ${start.path.join(' > ')}`)
    start = next
  }
  const seen = new Set([digest(start)])
  let level: Node[] = [start]
  for (let at = 0; at < depth && level.length > 0; at += 1) {
    const found: Node[] = []
    for (const node of level)
      for (const { operation, name } of nextOf(node, operations, names === undefined)) {
        const next = step(node, operation, name)
        const key = next === null ? null : digest(next)
        if (next === null || key === null || seen.has(key)) continue
        seen.add(key)
        found.push(next)
      }
    level = found
  }
  return { broken, states: seen.size, reached }
}
