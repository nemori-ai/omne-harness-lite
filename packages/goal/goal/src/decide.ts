import { createHash } from 'node:crypto'
import {
  attested,
  baseOf,
  judgeCard,
  keptProgress,
  NO_GOAL,
  cancelled,
  keptExamination,
  owingVerdict,
  NO_EXAMINATION,
  NO_PROGRESS,
  NO_READINGS,
  renderBody,
  reviseBody,
  spentUnder,
  transition,
  validateDraft,
  type AnsweredCard,
  type Attendance,
  type BodyCheck,
  type BodyContext,
  type JobAwaited,
  type GoalBody,
  type GoalCommand,
  type GoalEvent,
  type GoalKey,
  type GoalLimits,
  type GoalRecord,
  type GoalRefusal,
  type GoalState,
  type SetGoalState,
  type Proposal,
  type Proposed,
  type Provenance,
  type Readings,
} from '@omne-harness/goal-contract'
import type { Asked } from './sessions-port.ts'

export type Entrance =
  | Readonly<{ via: 'direct'; draftedBy: 'person' | 'creator' | 'agent'; by: string }>
  | Readonly<{ via: 'card'; card: AnsweredCard }>

export type Rules = Readonly<{ maxExaminations: number; job: JobAwaited; examining: boolean }>

export type WriteInput = Readonly<{
  key: GoalKey
  attendance: Attendance
  rules: Rules
  moment: string
  proposal: Proposal
  entrance: Entrance
  operation: string
  words: string | null
  asked: Asked | null
  at: string
  priorContext?: string | null | undefined
}>

export type Decided =
  | Readonly<{ kind: 'recalled'; record: GoalRecord }>
  | Readonly<{ kind: 'unchanged'; record: GoalRecord }>
  | Readonly<{ kind: 'refused'; reason: GoalRefusal }>
  | Readonly<{ kind: 'next'; record: GoalRecord }>

export const digestOf = (body: GoalBody): string =>
  `sha256:${createHash('sha256').update(renderBody(body)).digest('hex')}`

const refused = (reason: GoalRefusal): Decided => ({ kind: 'refused', reason })

export function proposedBody(
  current: GoalRecord | null,
  proposal: Proposal,
  context: BodyContext,
): BodyCheck | Readonly<{ kind: 'no-live-goal' }> {
  if (proposal.kind === 'set') return validateDraft(proposal.draft, context)
  const live = current !== null && current.state.status !== 'settled'
  return live ? reviseBody(current.body, proposal.changes, context) : { kind: 'no-live-goal' }
}

function contextOf(attendance: Attendance, rules: Rules, entrance: Entrance | null): BodyContext {
  const { maxExaminations, examining, job } = rules
  const byCreator = entrance?.via === 'direct' && entrance.draftedBy === 'creator'
  return { attendance, maxExaminations, examining, ...(byCreator ? { job } : {}) }
}

function keptReadings(before: GoalBody, after: GoalBody, readings: Readings): Readings {
  const same = (section: 'criteria' | 'metrics' | 'rules') => {
    const was = new Map(before[section].map(entry => [entry.id, JSON.stringify(entry)]))
    const kept = new Set<string>(
      after[section].filter(entry => was.get(entry.id) === JSON.stringify(entry)).map(e => e.id),
    )
    return Object.fromEntries(Object.entries(readings[section]).filter(([id]) => kept.has(id)))
  }
  return { criteria: same('criteria'), metrics: same('metrics'), rules: same('rules') } as Readings
}

export function revisedExamination(before: GoalRecord, body: GoalBody) {
  const was = new Map(before.body.criteria.map(entry => [entry.id, JSON.stringify(entry)]))
  const same = body.criteria.filter(entry => was.get(entry.id) === JSON.stringify(entry))
  return keptExamination(before.examination, new Set(same.map(entry => entry.id)))
}

const revisedOf = (before: GoalRecord, body: GoalBody, state: GoalState) =>
  owingVerdict(revisedExamination(before, body).examination, state.status === 'active')

function cardRefusal(entrance: Entrance, state: GoalState, attendance: Attendance) {
  if (entrance.via !== 'card') return null
  if (attendance === 'unattended') return refused({ kind: 'state', reason: 'nobody-attends' })
  const { card } = entrance
  const stale = judgeCard(card, { digest: card.digest, base: baseOf(state), used: false })
  return stale === null ? null : refused({ kind: 'card', reason: stale })
}

const WORDS_MAX = 2000

/** The words of a revision. On the direct way the caller says them; on a card they are what the person last said, once: words a revision before already has are not this one's. */
function wordsOf(input: WriteInput, before: readonly Provenance[]) {
  const { asked, entrance } = input
  if (entrance.via === 'direct') return { words: input.words }
  if (asked === null || before.some(entry => entry.wordsAt === asked.at)) return { words: null }
  return { words: [...asked.text].slice(0, WORDS_MAX).join(''), wordsAt: asked.at }
}

function provenanceOf(
  input: WriteInput,
  revision: number,
  before: readonly Provenance[],
): Provenance {
  const { entrance } = input
  const byCard = entrance.via === 'card'
  return {
    revision,
    via: entrance.via,
    ...wordsOf(input, before),
    draftedBy: byCard ? 'agent' : entrance.draftedBy,
    confirmedBy: byCard ? entrance.card.by : entrance.by,
    operation: input.operation,
    at: input.at,
  }
}

/** Whom a goal stands for: a live goal for whoever set it; a new one for its creator, as a goal nobody in the session attends, or else for the person of the session. */
function standsFor(current: GoalRecord | null, setter: Attendance): Attendance {
  const live = current !== null && current.state.status !== 'settled'
  return live ? current.state.attendance : setter
}

type Stood = Readonly<{
  state: SetGoalState
  body: GoalBody
  wakes: boolean
}>

function attendanceOf(current: GoalRecord | null, input: WriteInput): Attendance {
  const { entrance } = input
  const byCreator = entrance.via === 'direct' && entrance.draftedBy === 'creator'
  return standsFor(current, byCreator ? 'unattended' : input.attendance)
}

const holdsBack = (current: GoalRecord | null, body: GoalBody | undefined): boolean =>
  current !== null && spentUnder(current, body) !== null

const revising = (
  current: GoalRecord | null,
  goesOn: boolean,
  checked: ReturnType<typeof proposedBody>,
): GoalEvent => ({
  kind: 'revise',
  goesOn,
  spent: checked.kind === 'valid' && holdsBack(current, checked.body),
})

/** The state and the body this write comes to, or why it does not stand: the card, then the state, then the body. */
function stand(current: GoalRecord | null, input: WriteInput): Stood | Decided {
  const { entrance, proposal } = input
  const state = current?.state ?? NO_GOAL
  const attendance = attendanceOf(current, input)
  const stop = cardRefusal(entrance, state, attendance)
  if (stop !== null) return stop
  const byCard = entrance.via === 'card'
  const checked = proposedBody(current, proposal, contextOf(attendance, input.rules, entrance))
  const event: GoalEvent =
    proposal.kind === 'set'
      ? { kind: 'set', attendance }
      : revising(current, byCard || proposal.goesOn === true, checked)
  const step = transition(state, event)
  if (step.kind === 'refused') return refused({ kind: 'state', reason: step.reason })
  if (checked.kind === 'invalid') return refused({ kind: 'invalid', issues: checked.issues })
  if (checked.kind !== 'valid' || step.kind !== 'changed')
    return refused({ kind: 'state', reason: 'no-live-goal' })
  if (byCard && digestOf(checked.body) !== entrance.card.digest)
    return refused({ kind: 'card', reason: 'content-differs' })
  // The agent that drafted it, on a card or on its own standing, is in its run and reads the result there: nobody is to be woken.
  const inItsRun = byCard || entrance.draftedBy === 'agent'
  return { state: step.next, body: checked.body, wakes: !inItsRun && step.effects.includes('wake') }
}

function wakeOf(input: WriteInput, state: SetGoalState, version: number) {
  const kind = input.proposal.kind === 'set' ? 'start' : 'resume'
  const request = `${kind}/${String(state.generation)}/${String(version)}`
  const prior =
    typeof input.priorContext === 'string' && input.priorContext.trim() !== ''
      ? { priorContext: input.priorContext }
      : {}
  return { kind, request, ...prior } as const
}

export function decideWrite(current: GoalRecord | null, input: WriteInput): Decided {
  if (current?.history.some(entry => entry.operation === input.operation))
    return { kind: 'recalled', record: current }
  const stood = stand(current, input)
  if ('kind' in stood) return stood
  const { state, body } = stood
  const before = input.proposal.kind === 'revise' ? current : null
  const version = (current?.version ?? 0) + 1
  const wake = stood.wakes ? wakeOf(input, state, version) : null
  const kept = before === null ? fresh(input.moment) : carried(before, body)
  const history = [...kept.history, provenanceOf(input, state.revision, kept.history)]
  return {
    kind: 'next',
    record: {
      session: input.key,
      version,
      state,
      body,
      ...kept,
      history,
      wake,
      observed: null,
      examination: before === null ? NO_EXAMINATION : revisedOf(before, body, state),
      closure: null,
      proposals: (current?.proposals ?? []).filter(({ card }) => card !== input.operation),
    },
  }
}

type Kept = Pick<GoalRecord, 'history' | 'readings' | 'progress' | 'since'>
const fresh = (since: string): Kept => ({
  history: [],
  readings: NO_READINGS,
  progress: NO_PROGRESS,
  since,
})
const carried = (before: GoalRecord, body: GoalBody): Kept => ({
  history: before.history,
  readings: keptReadings(before.body, body, before.readings),
  progress: keptProgress(before.body, body, before.progress),
  since: before.since,
})

export type Described = Readonly<{ proposed: Proposed }> | Readonly<{ refusal: GoalRefusal }>

export function describeProposal(
  current: GoalRecord | null,
  proposal: Proposal,
  attendance: Attendance,
  rules: Rules,
): Described {
  const owner = standsFor(current, attendance)
  if (owner === 'unattended') return { refusal: { kind: 'state', reason: 'nobody-attends' } }
  const checked = proposedBody(current, proposal, contextOf(owner, rules, null))
  if (checked.kind === 'no-live-goal') return { refusal: { kind: 'state', reason: 'no-live-goal' } }
  if (checked.kind === 'invalid') return { refusal: { kind: 'invalid', issues: checked.issues } }
  const { body } = checked
  const changed = proposal.kind === 'set' ? [] : changedIn(current?.body, body)
  const base = baseOf(current?.state ?? NO_GOAL)
  const rendered = renderBody(body)
  return { proposed: { kind: proposal.kind, rendered, digest: digestOf(body), base, changed } }
}

type Attest = Extract<GoalCommand, { kind: 'attest' }>
export type StateCommand = Exclude<GoalCommand, Attest>

function eventOf(current: GoalRecord | null, command: StateCommand): GoalEvent | null {
  if (command.kind === 'resume') return { kind: 'resume', spent: holdsBack(current, current?.body) }
  if (command.kind !== 'settle-by-exit') return { kind: command.kind }
  const exit = current?.body.exits.find(entry => entry.id === command.exit)
  return exit === undefined ? null : { kind: 'settle-by-exit', exit: exit.id, counts: exit.counts }
}

/** A command of the owner: pause, resume, cancel, abort, or settle by the exit that paused it. Null: there is no goal and nothing to do. */
export function decideCommand(
  current: GoalRecord | null,
  command: StateCommand,
  generation?: number,
): Decided | null {
  if (generation !== undefined && current?.state.generation !== generation)
    return refused({ kind: 'another-goal' })
  if (current === null) return commandedNothing(command)
  const event = eventOf(current, command)
  if (event === null) return refused({ kind: 'state', reason: 'not-its-cause' })
  const step = transition(current.state, event)
  if (step.kind === 'refused') return refused({ kind: 'state', reason: step.reason })
  return step.kind === 'unchanged'
    ? { kind: 'unchanged', record: current }
    : { kind: 'next', record: commanded(current, step.next, step.effects.includes('wake')) }
}

type Standing = Readonly<{ written: string; running: boolean }>
export function decideAttested(
  current: GoalRecord | null,
  { criterion, holds, note }: Attest,
  {
    generation,
    limits,
    written,
    running,
  }: Standing & Readonly<{ generation: number | undefined; limits: GoalLimits }>,
): Decided {
  if (current === null) return refused({ kind: 'state', reason: 'no-live-goal' })
  if (generation !== undefined && current.state.generation !== generation)
    return refused({ kind: 'another-goal' })
  if (current.state.status === 'settled') return refused({ kind: 'state', reason: 'no-live-goal' })
  if (current.state.attendance === 'unattended')
    return refused({ kind: 'state', reason: 'nobody-attends' })
  const said = attested(current, { criterion, holds, note, written, running, limits })
  return said === null
    ? refused({ kind: 'state', reason: 'not-its-cause' })
    : { kind: 'next', record: said.record }
}

function commandedNothing(command: StateCommand): Decided | null {
  const event = eventOf(null, command)
  if (event === null) return refused({ kind: 'state', reason: 'no-live-goal' })
  const step = transition(NO_GOAL, event)
  return step.kind === 'refused' ? refused({ kind: 'state', reason: step.reason }) : null
}

function commanded(current: GoalRecord, state: GoalRecord['state'], wakes: boolean): GoalRecord {
  const version = current.version + 1
  const request = `resume/${String(current.state.generation)}/${String(version)}`
  const { examination } = state.status === 'settled' ? cancelled(current.examination) : current
  return {
    ...current,
    version,
    state,
    examination,
    wake: wakes ? { kind: 'resume', request } : null,
  }
}

const NUMBERED = ['criteria', 'metrics', 'rules', 'exits', 'references'] as const

/** What differs between two bodies, by number: entries added, replaced or removed, then `purpose` and `method` by name. */
export function changedIn(before: GoalBody | undefined, after: GoalBody): readonly string[] {
  if (before === undefined) return []
  const entries = (body: GoalBody) =>
    new Map(NUMBERED.flatMap(name => body[name].map(e => [e.id as string, JSON.stringify(e)])))
  const [was, now] = [entries(before), entries(after)]
  const ids = [...new Set([...was.keys(), ...now.keys()])].filter(id => was.get(id) !== now.get(id))
  const named = (['purpose', 'method'] as const).filter(
    name => JSON.stringify(before[name]) !== JSON.stringify(after[name]),
  )
  return [...ids, ...named]
}
