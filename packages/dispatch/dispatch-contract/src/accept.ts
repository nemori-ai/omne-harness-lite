import type { DispatchMode } from './values.ts'

export type AcceptRefusal =
  | 'not-permitted'
  | 'dispatcher-archived'
  | 'unknown-agent'
  | 'agent-not-master'
  | 'too-deep'
  | 'no-such-workflow'
  | 'input-unfit'
  | 'graph-refused'
  | 'loop-unfit'
  | 'model-unfit'
  | 'allow-unfit'
  | 'place-unusable'
  | 'shape-outside-subset'
  | 'too-many-open'
  | 'context-unavailable'
  | 'conflict'
  | 'name-taken'
  | 'isolation-unsaid'
  | 'copies-not-laid'
  | IsolationRefusal

const ISOLATION_REFUSALS = [
  'isolation-not-here',
  'main-place-unusable',
  'nothing-to-copy',
  'source-not-writable',
  'asks-a-person',
] as const
export type IsolationRefusal = (typeof ISOLATION_REFUSALS)[number]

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
  model: 'none' | 'fits' | 'unfit'
  /** Whether the dispatcher itself may do now, unasked, all that the request lets its session do. */
  allow: 'none' | 'fits' | 'unfit'
  place: 'usable' | 'unusable'
  isolation: 'none' | 'ready' | IsolationRefusal
  graph: Readonly<{ kind: 'none' }> | GraphFact
  definition:
    | Readonly<{ kind: 'none' | 'absent' }>
    | Readonly<{ kind: 'found'; misfit: string | null }>
}>

export type GraphFact =
  | Readonly<{ kind: 'fits'; layers: 1 | 2 }>
  | Readonly<{ kind: 'problems'; problems: readonly string[] }>

export type AcceptDecision =
  | Readonly<{ kind: 'accept' }>
  | Readonly<{ kind: 'refuse'; reason: Exclude<AcceptRefusal, 'graph-refused' | 'input-unfit'> }>
  | Readonly<{ kind: 'refuse'; reason: 'input-unfit'; detail: string }>
  | Readonly<{ kind: 'refuse'; reason: 'graph-refused'; problems: readonly string[] }>

const problemsOf = ({ graph }: AcceptFacts): readonly string[] =>
  graph.kind === 'problems' ? graph.problems : []
const layersOf = ({ graph }: AcceptFacts): number => (graph.kind === 'fits' ? graph.layers : 1)
const misfitOf = ({ definition }: AcceptFacts): string | null =>
  definition.kind === 'found' ? definition.misfit : null

const CHECKS: readonly (readonly [(facts: AcceptFacts) => boolean, AcceptRefusal])[] = [
  [facts => !facts.permitted, 'not-permitted'],
  [facts => facts.dispatcher.archived, 'dispatcher-archived'],
  [facts => facts.agentType === null, 'unknown-agent'],
  [facts => facts.mode === 'handoff' && facts.agentType !== 'master', 'agent-not-master'],
  [facts => facts.definition.kind === 'absent', 'no-such-workflow'],
  [facts => misfitOf(facts) !== null, 'input-unfit'],
  [facts => problemsOf(facts).length > 0, 'graph-refused'],
  [facts => facts.mode !== 'handoff' && facts.dispatcher.room < layersOf(facts), 'too-deep'],
  [facts => facts.loop === 'unfit', 'loop-unfit'],
  [facts => facts.model === 'unfit', 'model-unfit'],
  [facts => facts.allow === 'unfit', 'allow-unfit'],
  [facts => facts.place === 'unusable', 'place-unusable'],
  ...ISOLATION_REFUSALS.map(
    refusal => [(facts: AcceptFacts) => facts.isolation === refusal, refusal] as const,
  ),
  [facts => facts.open >= facts.maxOpen, 'too-many-open'],
  [facts => facts.mode === 'spawn' && facts.contextCopy === 'none', 'context-unavailable'],
]

/** A request that does not hold when it is asked for is refused with the first reason that fits. */
export function decideAccept(facts: AcceptFacts): AcceptDecision {
  const failed = CHECKS.find(([fails]) => fails(facts))
  if (failed === undefined) return { kind: 'accept' }
  const reason = failed[1]
  if (reason === 'graph-refused') return { kind: 'refuse', reason, problems: problemsOf(facts) }
  if (reason === 'input-unfit') return { kind: 'refuse', reason, detail: misfitOf(facts) ?? '' }
  return { kind: 'refuse', reason }
}
