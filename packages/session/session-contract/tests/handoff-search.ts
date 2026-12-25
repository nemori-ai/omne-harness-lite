import { createHash } from 'node:crypto'
import { foldInputFate, type InputId } from '../src/index.ts'
import { evidence, inputId } from '../src/testing.ts'
import { handoffTaskOf, outcomeOf } from './handoff-adapter.ts'
import {
  CHILD,
  OPERATIONS,
  RUN_LOOP,
  accept,
  takeBackFor,
  type Node,
  type Operation,
  type Place,
} from './handoff-operations.ts'
import {
  judgeAnswer,
  judgeCommit,
  judgeTakeBack,
  phaseOf,
  placeTold,
  placesAfter,
  text,
  type Rule,
  type Violate,
} from './handoff-rules.ts'
import {
  append,
  commit,
  committed,
  created,
  wordsOf,
  type Answer,
  type Core,
} from './handoff-session.ts'

/** What one state may still do, without the identities a log gives: two histories that agree on it go on alike. */
function digest({ session: { snapshot }, used, places, outcome }: Node): string {
  const { run, tasks } = snapshot
  const active = run.kind === 'active' ? run.run : null
  const standing = {
    lifecycle: snapshot.lifecycle,
    frozen: snapshot.frozen !== null,
    run:
      run.kind === 'active'
        ? [run.initial, run.loop]
        : run.kind === 'terminal'
          ? run.terminal.outcome
          : null,
    loops: (snapshot.changes ?? []).map(change => (change.kind === 'loop' ? change.name : null)),
    pending: snapshot.pending,
    handed: snapshot.handed,
    taken: snapshot.taken,
    unanswered: snapshot.unanswered,
    waits: snapshot.awaitingPerson,
    deferred: snapshot.deferredInputs?.map(({ input, run: of }) => [input, of && of === active]),
    quiet: snapshot.quietInputs,
    handedOff: [snapshot.continuedBy !== undefined, snapshot.handedOffRun !== undefined],
    compaction: snapshot.compactionRequest,
    tasks: tasks.map(task =>
      task.kind === 'continuity-handoff' ? [task.forwarded, task.held, outcomeOf(task)] : task.kind,
    ),
  }
  const all = text([standing, [...used].sort(), [...places], outcome])
  return createHash('sha1').update(all).digest('base64')
}

function after(before: Node, operation: Operation, name: string, answer: Answer): Node {
  if (answer.kind !== 'committed') throw new Error('nothing was committed')
  const { session, entries } = answer
  const input = inputId(operation.name)
  const late = ['ended', 'settled'].includes(phaseOf(before))
  const said =
    operation.said === undefined
      ? before.said
      : new Map([...before.said, [input, { ...operation.said, name, late }]])
  const places = placesAfter(before, entries, said)
  const { handedOffRun } = before.session.snapshot
  const [refused] = handoffTaskOf(before.session.snapshot)?.forwarded ?? []
  if (name === 'settle-undelivered' && refused !== undefined) places.set(refused, 'undelivered')
  const ended = entries.find(
    entry => entry.kind === 'run.terminal' && entry.terminal.run === handedOffRun,
  )
  return {
    session,
    path: [...before.path, name],
    used: [...before.used, name],
    said,
    places,
    outcome: ended?.kind === 'run.terminal' ? ended.terminal.outcome : before.outcome,
  }
}

/** The state is told as it is once a rule was broken: the next rule is judged on its own. */
function asFound(node: Node): Node {
  const { snapshot, log } = node.session
  const places = new Map<InputId, Place>()
  for (const input of node.places.keys()) {
    const fate = foldInputFate(input, log, snapshot.attendance ?? 'attended')
    if (fate !== null) places.set(input, placeTold(fate))
  }
  return { ...node, places }
}

export type Found = Readonly<{ path: readonly string[]; detail: string }>
export type Search = Readonly<{
  /** The shortest history that breaks each rule. */
  broken: ReadonlyMap<Rule, Found>
  /** `operation@phase` of every command that was committed. */
  reached: ReadonlySet<string>
  states: number
  commits: number
  /** Every state within the bounds was seen, however long its history. */
  exhausted: boolean
}>

export type Bounds = Readonly<{
  core: Core
  depth: number
  /** The history every other one begins with, after the Run began. */
  given?: readonly string[]
  /** The Run has not taken the input it began with. */
  untaken?: boolean
  operations?: readonly string[]
  attendance?: 'unattended'
}>

const operationNamed = (name: string): Operation => {
  const found = OPERATIONS.find(item => item.name === name)
  if (found === undefined) throw new Error(`no operation ${name}`)
  return found
}

/** A session with a child, whose Run took the words of a person. */
function origin({ core, attendance, untaken }: Bounds): Node {
  const empty = created(core, {
    initialLoop: { name: RUN_LOOP, basis: evidence(RUN_LOOP) },
    ...(attendance === undefined ? {} : { attendance }),
  })
  const child = {
    kind: 'session.child-recorded',
    child: CHILD,
    basis: evidence('child'),
  } as const
  const session = committed(commit(append(empty, child), accept(wordsOf('person', 'first'))))
  const first = inputId('first')
  let node: Node = {
    session,
    path: [],
    used: [],
    said: new Map([
      [first, { name: 'first', sender: 'person', here: true, own: false, late: false }],
    ]),
    places: new Map([[first, 'pending']]),
    outcome: null,
  }
  for (const name of untaken === true ? ['start'] : ['start', 'hand', 'take']) {
    const operation = operationNamed(name)
    node = after(node, operation, `first-${name}`, operation.act(node, `first-${name}`)!)
  }
  return { ...node, path: [untaken === true ? 'the Run began' : 'the Run took first'], used: [] }
}

/** The operations a state may try next, each under the name this history gives it. */
function* nextOf(node: Node, operations: readonly Operation[], takesBack: boolean) {
  for (const operation of operations) {
    const times = node.used.filter(item => item.split('#')[0] === operation.name).length
    if (times >= (operation.most ?? 1)) continue
    const name = times === 0 ? operation.name : `${operation.name}#${String(times + 1)}`
    yield { operation, name, input: undefined }
  }
  if (!takesBack) return
  for (const input of node.places.keys()) {
    const name = `take-back:${input}`
    if (!node.used.includes(name)) yield { operation: takeBackFor(input), name, input }
  }
}

/** Every history of the operations up to `depth` long, breadth first; histories that end in one state count once. */
export function search(bounds: Bounds): Search {
  const { depth, given = [], operations: names } = bounds
  const operations = OPERATIONS.filter(({ name }) => names?.includes(name) ?? true)
  const takesBack = names?.includes('take-back') ?? true
  const broken = new Map<Rule, Found>()
  const reached = new Set<string>()
  let commits = 0

  const step = (node: Node, operation: Operation, name: string, input?: InputId): Node | null => {
    const answer = operation.act(node, name)
    if (answer === null) return null
    let clean = true
    const violate: Violate = (rule, detail) => {
      clean = false
      if (!broken.has(rule)) broken.set(rule, { path: [...node.path, name], detail })
    }
    judgeAnswer(node, operation, answer, violate)
    if (input !== undefined) judgeTakeBack(node, input, answer, violate)
    if (answer.kind === 'quarantined') violate('reduced', answer.diagnostic)
    if (answer.kind !== 'committed') return null
    commits += 1
    reached.add(`${operation.name}@${phaseOf(node)}`)
    clean = true
    const made = after(node, operation, name, answer)
    judgeCommit({ before: node, after: made, entries: answer.entries }, violate)
    return clean ? made : asFound(made)
  }

  let start = origin(bounds)
  for (const name of given) {
    const next = step(start, operationNamed(name), name)
    if (next === null) throw new Error(`${name} is not taken after ${start.path.join(' > ')}`)
    start = next
  }
  const seen = new Set([digest(start)])
  let level: Node[] = [start]
  for (let at = 0; at < depth && level.length > 0; at += 1) {
    const reachedNow: Node[] = []
    for (const node of level)
      for (const { operation, name, input } of nextOf(node, operations, takesBack)) {
        const next = step(node, operation, name, input)
        if (next === null) continue
        const key = digest(next)
        if (seen.has(key)) continue
        seen.add(key)
        reachedNow.push(next)
      }
    level = reachedNow
  }
  return { broken, reached, states: seen.size, commits, exhausted: level.length === 0 }
}
