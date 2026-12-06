import type { DispatchMode } from './values.ts'

export type AcceptRefusal =
  | 'not-permitted'
  | 'dispatcher-archived'
  | 'unknown-agent'
  | 'agent-not-master'
  | 'too-deep'
  | 'graph-refused'
  | 'loop-unfit'
  | 'shape-outside-subset'
  | 'too-many-open'
  | 'context-unavailable'
  | 'conflict'

/** What is known when a dispatch is asked for. Each fact has its own owner; this only judges. */
export type AcceptFacts = Readonly<{
  mode: DispatchMode
  permitted: boolean
  dispatcher: Readonly<{ room: number; archived: boolean }>
  /** The type of the target definition as the tenant sees it now, or null when it sees none. */
  agentType: 'master' | 'non-master' | null
  /** How many dispatches of the dispatching session are accepted or started. */
  open: number
  maxOpen: number
  /** Whether the moment of the dispatching call to fork the session at is known. Only `spawn` needs it. */
  contextCopy: 'given' | 'none'
  /** The loop the request names, as Agent judges it against the target definition now; `none`: it names none. */
  loop: 'none' | 'fits' | 'unfit'
  graph: 'none' | GraphFact
}>

export type GraphFact =
  | Readonly<{ kind: 'fits'; layers: 1 | 2 }>
  | Readonly<{ kind: 'problems'; problems: readonly string[] }>

export type AcceptDecision =
  | Readonly<{ kind: 'accept' }>
  | Readonly<{ kind: 'refuse'; reason: Exclude<AcceptRefusal, 'graph-refused'> }>
  | Readonly<{ kind: 'refuse'; reason: 'graph-refused'; problems: readonly string[] }>

const problemsOf = ({ graph }: AcceptFacts): readonly string[] =>
  graph !== 'none' && graph.kind === 'problems' ? graph.problems : []
const layersOf = ({ graph }: AcceptFacts): number =>
  graph !== 'none' && graph.kind === 'fits' ? graph.layers : 1

const CHECKS: readonly (readonly [(facts: AcceptFacts) => boolean, AcceptRefusal])[] = [
  [facts => !facts.permitted, 'not-permitted'],
  [facts => facts.dispatcher.archived, 'dispatcher-archived'],
  [facts => facts.agentType === null, 'unknown-agent'],
  [facts => facts.mode === 'handoff' && facts.agentType !== 'master', 'agent-not-master'],
  [facts => problemsOf(facts).length > 0, 'graph-refused'],
  [facts => facts.mode !== 'handoff' && facts.dispatcher.room < layersOf(facts), 'too-deep'],
  [facts => facts.loop === 'unfit', 'loop-unfit'],
  [facts => facts.open >= facts.maxOpen, 'too-many-open'],
  [facts => facts.mode === 'spawn' && facts.contextCopy === 'none', 'context-unavailable'],
]

/** A request that does not hold when it is asked for is refused with the first reason that fits. */
export function decideAccept(facts: AcceptFacts): AcceptDecision {
  const failed = CHECKS.find(([fails]) => fails(facts))
  if (failed === undefined) return { kind: 'accept' }
  const reason = failed[1]
  return reason === 'graph-refused'
    ? { kind: 'refuse', reason, problems: problemsOf(facts) }
    : { kind: 'refuse', reason }
}
