import { createHash } from 'node:crypto'
import {
  foldInputFate,
  judgeRunStart,
  loopSelectionText,
  movedReadings,
  runStartInputs,
  segmentOf,
  selectedResource,
  waitingCalls,
  type InputFate,
  type InputId,
  type RunId,
  type WorkSnapshot,
} from '../src/index.ts'
import type { SessionEntry } from '../src/entries.ts'
import { untaken } from '../src/input-leases.ts'
import { evidence, inputId } from '../src/testing.ts'
import {
  OPERATIONS,
  RUN_LOOP,
  accept,
  keepsTheCall,
  takeBackFor,
  untold,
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
  toldLate: 'a take the log tells after the end of its Run changes the place of no input',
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
  toldMoved: 'a batch that changes a reading of the session has an entry of a kind that moves it',
} as const
export type Rule = keyof typeof RULES
export type Found = Readonly<{ path: readonly string[]; detail: string }>
type Violate = (rule: Rule, detail: string) => void
type Place = 'pending' | 'taken' | 'answered' | 'gone'

const text = (value: unknown): string => JSON.stringify(value)
const ofKind = <K extends SessionEntry['kind']>(entries: readonly SessionEntry[], kind: K) =>
  entries.filter((entry): entry is Extract<SessionEntry, { kind: K }> => entry.kind === kind)

type Whereabouts = Readonly<{
  /** Where each input is by itself: what the snapshot calls pending. */
  own: ReadonlyMap<InputId, Place>
  /** The same, where what a Run that handed off took is where the input is that goes on for it. */
  places: ReadonlyMap<InputId, Place>
}>

/** Where every input is, from the log alone and by the words of the specification. A Run takes an input with the commit that delivers it; what the log tells of the take later says nothing new, and nothing at all once the Run ended. */
function whereabouts({ log, snapshot }: Session): Whereabouts {
  const own = new Map<InputId, Place>()
  const goesWith = new Map<InputId, InputId>()
  const ever = new Set<InputId>()
  let running: RunId | null = null
  let goesOn: InputId | null = null
  let took: InputId[] = []
  let initial: readonly InputId[] = []
  let handed: InputId[] = []
  let replies = 0
  const shown = new Map<InputId, number>()
  let replied = new Set<InputId>()
  const move = (inputs: Iterable<InputId>, to: Place, from: Place = 'pending'): void => {
    for (const input of inputs) if (own.get(input) === from) own.set(input, to)
  }
  const take = (input: InputId): void => {
    if (own.get(input) !== 'pending') return
    own.set(input, 'taken')
    took.push(input)
    ever.add(input)
  }
  for (const entry of log)
    switch (entry.kind) {
      case 'intake.routed':
        if ('input' in entry) own.set(entry.input, 'pending')
        break
      case 'run.started':
        running = entry.run
        took = []
        handed = []
        replied = new Set()
        initial = entry.initial
        // Delivered by an earlier Run and not answered: this one goes on with it, and delivers it not again.
        for (const input of initial) if (shown.get(input) === replies) take(input)
        break
      case 'intake.handed-over':
        handed.push(entry.input)
        break
      case 'run.batch-taken':
        if (entry.run !== running) break
        for (const input of entry.batch.ordered) {
          if (own.get(input) === 'pending' && shown.get(input) !== replies) replied.add(input)
          take(input)
        }
        break
      case 'message.delivered':
        shown.set(entry.input, replies)
        if (running !== null) take(entry.input)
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
        running = null
        break
      }
      case 'session.opened':
        // What an earlier session showed the model is not before it in this one.
        replies += 1
        // Nobody is there to go on with the work: the input that goes on for it ends with what it carried.
        if (entry.goesOn === null && goesOn !== null) move([goesOn], 'answered')
        for (const input of took)
          if (own.get(input) !== 'taken') continue
          else if (entry.goesOn === null) own.set(input, 'answered')
          else if (input !== entry.goesOn.input) goesWith.set(input, entry.goesOn.input)
        goesOn = entry.goesOn?.input ?? null
        break
    }
  const at = (input: InputId): Place => {
    const next = goesWith.get(input)
    if (next === undefined) return own.get(input)!
    const place = at(next)
    return place === 'pending' && !ever.has(next) ? 'taken' : place
  }
  return { own, places: new Map([...own.keys()].map(input => [input, at(input)])) }
}

const placeTold = (fate: InputFate): Place => {
  if (fate.kind === 'settled' || fate.kind === 'refused') return 'gone'
  return fate.kind === 'answered' && fate.terminal === 'active' ? 'taken' : fate.kind
}

function judgePlaces({ session }: Node, violate: Violate): void {
  const { log, snapshot } = session
  const { own, places } = whereabouts(session)
  for (const [input, place] of places) {
    const fate = foldInputFate(input, log, snapshot.attendance ?? 'attended')
    if (fate === null || placeTold(fate) !== place)
      violate('place', `${input} is ${place}, its fate says ${text(fate)}`)
  }
  const pending = [...own].flatMap(([input, place]) => (place === 'pending' ? [input] : [])).sort()
  const waits = untaken(snapshot)
  if (text(pending) !== text([...waits].sort()))
    violate('place', `pending ${text(waits)}, by the log ${text(pending)}`)
}

/** What the log tells late of a take changes nothing that stands: no input moves, and its fate says the same. */
function judgeToldLate(before: Node, after: Node, written: readonly SessionEntry[], v: Violate) {
  const { run, attendance = 'attended' } = before.session.snapshot
  const [told] = ofKind(written, 'run.batch-taken')
  if (told === undefined || (run.kind === 'active' && run.run === told.run)) return
  const was = before.session
  const now = after.session
  if (text(was.snapshot.pending) !== text(now.snapshot.pending))
    v('toldLate', `pending ${text(was.snapshot.pending)} became ${text(now.snapshot.pending)}`)
  for (const input of whereabouts(was).own.keys()) {
    const [old, told] = [was.log, now.log].map(log => text(foldInputFate(input, log, attendance)))
    if (old !== told) v('toldLate', `${input} was ${old} and became ${told}`)
  }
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

const readings = ({ snapshot }: Session) => ({
  places: text(selectedResource(snapshot)),
  queue: text(untaken(snapshot)),
  calls: text(waitingCalls(snapshot)),
})

function judgeMoved(before: Node, after: Node, written: readonly SessionEntry[], v: Violate): void {
  const [was, now] = [readings(before.session), readings(after.session)]
  const told = movedReadings(written.map(({ kind }) => kind))
  for (const reading of ['places', 'queue', 'calls'] as const)
    if (was[reading] !== now[reading] && !told.includes(reading))
      v('toldMoved', `${reading} by ${written.map(({ kind }) => kind).join()}`)
}

export function judge(before: Node, after: Node, name: string, violate: Violate): void {
  const written = after.session.log.slice(before.session.log.length)
  const now = after.session.snapshot
  judgeOpened(before, after, written, violate)
  judgeStop(before, after, name, violate)
  judgeLoop(before, written, now, violate)
  judgePlaces(after, violate)
  judgeToldLate(before, after, written, violate)
  judgeCall(before, after, written, violate)
  judgeMoved(before, after, written, violate)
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
  const all = text([standing, [...used].sort(), [...whereabouts(session).places], untold(session)])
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
  for (const input of whereabouts(node.session).own.keys()) {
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

// The first words are still being worked on by the work of the first Run, whichever Run does it. A Run that failed gave them back: what takes them after that is other work.
const worksOnFirst = ({ session, first }: Node): boolean =>
  whereabouts(session).places.get(inputId('first')) === 'taken' &&
  session.snapshot.executions?.find(item => item.run === first)?.terminal?.outcome !== 'failed'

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
