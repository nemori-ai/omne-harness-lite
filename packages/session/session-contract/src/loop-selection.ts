import type { JsonValue } from '@omne-harness/json-text'
import { completeEvidence } from './decision-support.ts'
import { digestOf } from './operations.ts'
import type { SavedLoopSelection } from './control-values.ts'
import type { SessionCreation } from './values.ts'
import type { DeclarationChange, WorkSnapshot } from './values.ts'
import type { DurableEvidence } from './identity.ts'

type LoopChange = Extract<DeclarationChange, { kind: 'loop' }>

export type SessionLoopSelection =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'named'; name: string }>
  | Readonly<{ kind: 'graph'; digest: string }>

const NONE: SessionLoopSelection = Object.freeze({ kind: 'none' })

type LoopHistory = Pick<WorkSnapshot, 'changes' | 'creation'>

function selectionAfter(
  changes: readonly DeclarationChange[],
  creation: LoopHistory['creation'],
): SessionLoopSelection {
  const last = changes.findLast((change): change is LoopChange => change.kind === 'loop')
  if (last !== undefined) return last.name === null ? NONE : { kind: 'named', name: last.name }
  const initial = creation.initialLoop
  if (initial === undefined) return NONE
  return 'digest' in initial
    ? { kind: 'graph', digest: initial.digest }
    : { kind: 'named', name: initial.name }
}

/** The loop a session runs: its last selection, a cleared one included; before any, the loop it was created with, a graph handed in by its digest. */
export function loopSelection(snapshot: LoopHistory): SessionLoopSelection {
  return selectionAfter(snapshot.changes ?? [], snapshot.creation)
}

export function runLoopSelection(
  snapshot: LoopHistory & Pick<WorkSnapshot, 'run'>,
  run: string,
): SessionLoopSelection {
  const active = snapshot.run.kind === 'active' && snapshot.run.run === run ? snapshot.run : null
  return active?.loop ?? loopSelection(snapshot)
}

export const reselectedInRun = (snapshot: LoopHistory & Pick<WorkSnapshot, 'run'>): boolean =>
  snapshot.run.kind === 'active' &&
  loopSelectionText(runLoopSelection(snapshot, snapshot.run.run)) !==
    loopSelectionText(loopSelection(snapshot))

/** The selection the Run going on was started with, as a creation records it; a later one is not of its work. */
export function savedLoopOfRun(
  snapshot: LoopHistory & Pick<WorkSnapshot, 'run'>,
): SavedLoopSelection | undefined {
  const { run } = snapshot
  const ran = loopSelectionText(
    run.kind === 'active' ? runLoopSelection(snapshot, run.run) : loopSelection(snapshot),
  )
  const saved = [
    ...(snapshot.creation.initialLoop === undefined ? [] : [snapshot.creation.initialLoop]),
    ...(snapshot.changes ?? []).flatMap(change =>
      change.kind === 'loop' && change.name !== null
        ? [{ name: change.name, basis: change.authorization }]
        : [],
    ),
  ]
  return saved.findLast(loop => ('digest' in loop ? loop.digest : loop.name) === ran)
}

export type SessionLoopSelections = Readonly<{
  current: SessionLoopSelection
  previous: SessionLoopSelection
}>

/** The loop a session runs, and the one it ran before its last reselection: none before any. */
export function loopSelections(snapshot: LoopHistory): SessionLoopSelections {
  const changes = snapshot.changes ?? []
  const last = changes.findLastIndex(change => change.kind === 'loop')
  return {
    current: selectionAfter(changes, snapshot.creation),
    previous: last === -1 ? NONE : selectionAfter(changes.slice(0, last), snapshot.creation),
  }
}

export const LOOP_SELECTION_BLOCK = 'session.loop-selection'

export type LoopSelectionBlock = Readonly<{ current: string | null; previous: string | null }>

export function loopSelectionBlock(snapshot: LoopHistory): LoopSelectionBlock {
  const { current, previous } = loopSelections(snapshot)
  return { current: loopSelectionText(current), previous: loopSelectionText(previous) }
}

/** The selection as one text: the name, the digest of the graph, or null for none. */
export function loopSelectionText(selection: SessionLoopSelection): string | null {
  switch (selection.kind) {
    case 'none':
      return null
    case 'named':
      return selection.name
    case 'graph':
      return selection.digest
  }
}

export const loopGraphDigest = (graph: JsonValue): string => `sha256:${digestOf(graph)}`

type Problem = Readonly<{ field: string; reason: string }> | null
const problem = (field: string, reason: string): Problem => ({ field, reason })

type LoopChoice = Readonly<{ name: string | null; authorization: DurableEvidence }>

/** A loop is chosen by a name, on complete evidence, and never away from the graph the session was created with. */
export function loopChoiceProblem(
  snapshot: LoopHistory,
  choice: LoopChoice,
  fields: Readonly<{ choice: string; name: string }>,
): Problem {
  if (!completeEvidence(choice.authorization)) return problem(fields.choice, 'incomplete evidence')
  if (choice.name === '') return problem(fields.name, 'empty loop selection')
  return loopSelection(snapshot).kind === 'graph'
    ? problem(fields.choice, 'the session runs the graph it was created with')
    : null
}

/** What a creation records of its loop: a name or a digest, either with the judgment that let it in. */
export function initialLoopProblem(loop: SessionCreation['initialLoop']): Problem {
  if (loop === undefined) return null
  if ('digest' in loop) {
    if ('name' in loop) return problem('creation.initialLoop', 'both a name and a graph')
    return loop.digest && completeEvidence(loop.basis)
      ? null
      : problem('creation.initialLoop', 'empty digest or incomplete evidence')
  }
  return loop.name && completeEvidence(loop.basis)
    ? null
    : problem('creation.initialLoop', 'empty name or incomplete evidence')
}

/** At intake: a graph comes with a creation exactly when its loop is one by digest, and it is that graph. */
export function handedGraphProblem(
  loop: SessionCreation['initialLoop'],
  graph: JsonValue | undefined,
): Problem {
  const digest = loop !== undefined && 'digest' in loop ? loop.digest : null
  if (digest === null)
    return graph === undefined
      ? null
      : problem('loopGraph', 'no loop of the creation names the graph')
  if (graph === undefined) return problem('loopGraph', 'the graph the loop names is not handed in')
  return loopGraphDigest(graph) === digest
    ? null
    : problem('loopGraph', 'the graph differs from its digest')
}
