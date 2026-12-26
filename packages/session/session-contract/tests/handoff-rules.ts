import {
  foldInputFate,
  judgeRunStart,
  loopSelectionText,
  runLoopSelection,
  type InputFate,
  type InputId,
  type WorkSnapshot,
} from '../src/index.ts'
import type { SessionEntry } from '../src/entries.ts'
import {
  capturedBy,
  handoffTaskOf,
  mayHandOffNow,
  outcomeOf,
  undeliveredReason,
} from './handoff-adapter.ts'
import type { Node, Operation, Place } from './handoff-operations.ts'
import type { Answer } from './handoff-session.ts'

/** What the rulings say must hold; each is one case of the search. */
export const RULES = {
  reduced: 'every batch that decide writes is reduced',
  place: 'an input is in exactly one place, the one the rulings give it',
  fate: 'readInputFate tells the place the input is in',
  call: 'R3 an input that chose a loop never goes along',
  callTaken: 'R3 an input that chose a loop is taken at any phase of an open session',
  callRuns: 'R3 an input that chose a loop opens a Run here once the Run that handed off ended',
  captured: 'R1 after that Run ended the inputs that go along never change, in the order they came',
  settles: 'R1 a handoff settles only after the Run that handed off ended',
  opens: 'after that end only what a person says here, or a call of this session, opens a Run',
  kept: 'archive, unarchive and freeze lose nothing of who goes on with the work',
  oneRule: 'R4 one exported rule says whether a session hands off now, and the commit follows it',
  loop: 'R3 the loop that goes along is the one the Run was started on',
  outcome: 'R2 the handoff says how the Run that handed off ended',
  undelivered: 'R6 an input that could not go is told by its fate, with the reason',
  takeBack: 'R7 words that went along are answered with the successor, never as already read',
  answers:
    'what goes along is answered with the successor in every phase, before archived and frozen',
  compaction: 'R8 a compaction asked for while that Run ends is dropped with it',
  children: 'R9 an archive reaches the children only of a session that nobody continues',
} as const
export type Rule = keyof typeof RULES

export type Violate = (rule: Rule, detail: string) => void

/** The phase of a handoff that the session is in. */
export type Phase = 'before' | 'leaving' | 'ended' | 'settled'
export const PHASES: readonly Phase[] = ['before', 'leaving', 'ended', 'settled']

export const phaseOf = ({ session: { snapshot } }: Node): Phase => {
  if (snapshot.continuedBy === undefined) return 'before'
  if (snapshot.handedOffRun !== undefined) return 'leaving'
  return handoffTaskOf(snapshot) === undefined ? 'settled' : 'ended'
}

const isOpen = ({ lifecycle, frozen }: WorkSnapshot): boolean =>
  lifecycle !== 'archived' && frozen === null

/** Where each input is after the entries of one commit, as the rulings have it: not read from the snapshot. */
export function placesAfter(before: Node, entries: readonly SessionEntry[], said: Node['said']) {
  const places = new Map(before.places)
  const { snapshot } = before.session
  const move = (from: readonly Place[], to: Place, only?: (input: InputId) => boolean): void => {
    for (const [input, place] of places)
      if (from.includes(place) && (only?.(input) ?? true)) places.set(input, to)
  }
  const isOf = (inputs: readonly InputId[]) => (input: InputId) => inputs.includes(input)
  const leaves = (input: InputId): boolean => said.get(input)?.own !== true
  for (const entry of entries)
    switch (entry.kind) {
      case 'intake.routed':
        if ('input' in entry) places.set(entry.input, 'pending')
        break
      case 'run.batch-taken':
        move(['pending'], 'taken', isOf(entry.batch.ordered))
        break
      case 'intake.taken-back':
        move(['pending'], 'gone', isOf([entry.input]))
        break
      case 'intake.released':
        move(['pending'], 'gone', isOf(entry.inputs))
        break
      case 'session.archived':
        move(['pending'], 'gone')
        break
      case 'session.handed-off':
        move(['pending'], 'captured', isOf(entry.forwarded))
        break
      case 'run.terminal':
        if (snapshot.handedOffRun === entry.terminal.run) {
          move(['taken'], 'went')
          move(['pending'], 'captured', leaves)
        } else if (entry.terminal.outcome === 'failed') {
          const attended = snapshot.attendance !== 'unattended'
          const { initial } = snapshot.run as { initial: readonly InputId[] }
          if (!attended) move(['pending'], 'answered', isOf([...initial, ...snapshot.handed]))
          move(['taken'], attended ? 'pending' : 'answered')
        } else move(['taken'], entry.terminal.outcome === 'completed' ? 'answered' : 'gone')
        break
    }
  return places
}

export function placeTold(fate: InputFate): Place {
  if (undeliveredReason(fate) !== null) return 'undelivered'
  switch (fate.kind) {
    case 'pending':
      return fate.continuedBy === undefined ? 'pending' : 'captured'
    case 'taken':
      return fate.continuedBy === undefined ? 'taken' : 'went'
    case 'answered':
      return fate.continuedBy === undefined ? 'answered' : 'went'
    default:
      return 'gone'
  }
}

export const text = (value: unknown): string => JSON.stringify(value)

/** One commit: the state before it, what it wrote, and the state after it. */
type Commit = Readonly<{ before: Node; after: Node; entries: readonly SessionEntry[] }>
type Judgment = (commit: Commit) => string | null

const inputsAt = ({ places }: Node, place: Place): readonly InputId[] =>
  [...places].filter(([, now]) => now === place).map(([input]) => input)
const ownOf = ({ said }: Node): readonly InputId[] =>
  [...said].filter(([, { own }]) => own).map(([input]) => input)
const goingAlong = ({ session }: Node): readonly InputId[] | null => {
  const task = handoffTaskOf(session.snapshot)
  return task === undefined ? null : capturedBy(task)
}
const sorted = (inputs: readonly InputId[]): string => text([...inputs].sort())
const runEnded = ({ before, after }: Commit): boolean =>
  before.session.snapshot.handedOffRun !== undefined &&
  after.session.snapshot.handedOffRun === undefined
const opensWith = (snapshot: WorkSnapshot): readonly InputId[] => {
  const start = judgeRunStart(snapshot, 'interactive')
  return start.kind === 'eligible' ? start.initial : []
}

/** Where the log says each input is, when that is not where the rulings put it. */
function toldElsewhere({ after }: Commit, places: (place: Place) => boolean): string | null {
  const { snapshot, log } = after.session
  for (const [input, place] of after.places) {
    if (!places(place)) continue
    const fate = foldInputFate(input, log, snapshot.attendance ?? 'attended')
    if (fate === null || placeTold(fate) !== place)
      return `${input} is ${place}, told ${text(fate)}`
  }
  return null
}

const LIFECYCLE: ReadonlySet<SessionEntry['kind']> = new Set([
  'session.archived',
  'session.unarchived',
  'session.frozen',
])

const JUDGMENTS: Readonly<Partial<Record<Rule, Judgment>>> = {
  place: ({ after }) => {
    const { pending } = after.session.snapshot
    if (sorted(pending) !== sorted(inputsAt(after, 'pending')))
      return `pending ${text(pending)}, by the rulings ${text(inputsAt(after, 'pending'))}`
    const along = goingAlong(after)
    return along === null || sorted(along) === sorted(inputsAt(after, 'captured'))
      ? null
      : `goes along ${text(along)}, by the rulings ${text(inputsAt(after, 'captured'))}`
  },
  fate: commit => toldElsewhere(commit, place => place !== 'undelivered'),
  undelivered: commit => toldElsewhere(commit, place => place === 'undelivered'),
  call: ({ after }) => {
    const along = ownOf(after).filter(input => goingAlong(after)?.includes(input))
    return along.length === 0 ? null : `goes along: ${text(along)}`
  },
  loop: ({ before, entries }) => {
    const { snapshot } = before.session
    const handing = entries.find(entry => entry.kind === 'session.handed-off')
    if (handing === undefined || snapshot.run.kind !== 'active') return null
    const loop = handing.carried?.initialLoop
    const ran = loopSelectionText(runLoopSelection(snapshot, snapshot.run.run))
    return loop !== undefined && 'name' in loop && loop.name === ran
      ? null
      : `${text(loop)} goes along, the Run was started on ${String(ran)}`
  },
  callRuns: commit => {
    const { snapshot } = commit.after.session
    if (!runEnded(commit) || !isOpen(snapshot)) return null
    const waits = ownOf(commit.after).filter(input => snapshot.pending.includes(input))
    const opened = opensWith(snapshot)
    return waits.every(input => opened.includes(input))
      ? null
      : `${text(waits)} waits, the session answers ${text(judgeRunStart(snapshot, 'interactive'))}`
  },
  compaction: commit => {
    const { compactionRequest } = commit.after.session.snapshot
    return runEnded(commit) && compactionRequest !== undefined
      ? `still asked for: ${compactionRequest}`
      : null
  },
  outcome: ({ after }) => {
    const task = handoffTaskOf(after.session.snapshot)
    if (task === undefined || phaseOf(after) !== 'ended' || outcomeOf(task) === after.outcome)
      return null
    return `it ended ${text(after.outcome)}, the task says ${text(outcomeOf(task))}`
  },
  captured: commit => {
    const [was, now] = [commit.before, commit.after].map(({ session }) =>
      handoffTaskOf(session.snapshot),
    )
    if (was === undefined || now === undefined || phaseOf(commit.after) !== 'ended') return null
    const expected = runEnded(commit)
      ? [...commit.after.places.keys()].filter(input => now.forwarded.includes(input))
      : was.forwarded
    return text(expected) === text(now.forwarded)
      ? null
      : `${text(expected)} became ${text(now.forwarded)}`
  },
  opens: ({ after }) => {
    const { snapshot } = after.session
    if (snapshot.continuedBy === undefined || snapshot.run.kind === 'active') return null
    const strange = opensWith(snapshot).filter(input => {
      const said = after.said.get(input)
      return said?.own !== true && !(said?.here === true && said.late)
    })
    return strange.length === 0 ? null : `a Run would open with ${text(strange)}`
  },
  kept: commit => {
    if (!commit.entries.some(entry => LIFECYCLE.has(entry.kind))) return null
    const [was, now] = [commit.before, commit.after].map(({ session }) => session.snapshot)
    if (was!.continuedBy !== now!.continuedBy)
      return `continuedBy ${text(was!.continuedBy)} became ${text(now!.continuedBy)}`
    const [before, after] = [handoffTaskOf(was!), handoffTaskOf(now!)]
    const same = runEnded(commit) ? after !== undefined : text(before) === text(after)
    return same ? null : `${text(before)} became ${text(after)}`
  },
  children: ({ before, entries }) => {
    const archived = entries.find(entry => entry.kind === 'session.archived')
    if (archived === undefined) return null
    const reaches = archived.tasks.some(task => task.kind === 'cascade')
    if (reaches === (before.session.snapshot.continuedBy === undefined)) return null
    return reaches ? 'the archive goes to the children' : 'no child is archived'
  },
}

export function judgeCommit(commit: Commit, violate: Violate): void {
  for (const [rule, judgment] of Object.entries(JUDGMENTS)) {
    const detail = judgment(commit)
    if (detail !== null) violate(rule as Rule, detail)
  }
}

const toldOf = (answer: Answer): string =>
  answer.kind === 'refused' ? text(answer.failure) : answer.kind

/** The answers of one command, in the state it was given in. */
export function judgeAnswer(
  node: Node,
  operation: Operation,
  answer: Answer,
  violate: Violate,
): void {
  const { snapshot } = node.session
  const { continuedBy: successor } = snapshot
  const { said } = operation
  const failure = answer.kind === 'refused' ? answer.failure : null
  const told = toldOf(answer)
  if (said !== undefined && successor !== undefined && !said.here)
    if (failure?.kind !== 'continued' || failure.successor !== successor) violate('answers', told)
  if (said !== undefined && said.here && isOpen(snapshot) && failure !== null)
    violate(said.own ? 'callTaken' : 'answers', `refused: ${told}`)
  if (operation.name === 'handoff') {
    const may = mayHandOffNow(snapshot)
    if ((answer.kind === 'committed') !== may)
      violate('oneRule', `the rule says ${String(may)}, the commit answers ${told}`)
  }
  if (operation.name.startsWith('settle') && phaseOf(node) === 'leaving' && failure === null)
    violate('settles', 'settled while the Run is going')
}

export function judgeTakeBack(
  { session, places, said }: Node,
  input: InputId,
  answer: Answer,
  violate: Violate,
): void {
  const place = places.get(input)
  const failure = answer.kind === 'refused' ? answer.failure : null
  const { continuedBy } = session.snapshot
  const goesOn = failure?.kind === 'continued' && failure.successor === continuedBy
  const answered: Readonly<Partial<Record<Place, boolean>>> = {
    pending: failure?.kind !== 'continued',
    captured: goesOn,
  }
  const right =
    said.get(input)?.sender === 'system'
      ? failure !== null
      : (answered[place!] ?? (failure !== null && failure.kind !== 'continued'))
  if (!right) violate('takeBack', `${input} is ${String(place)}: ${toldOf(answer)}`)
}
