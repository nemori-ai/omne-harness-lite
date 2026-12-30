import type { ModelKind } from '@omne-harness/model-contract'
import type { AgentDefinition } from './definition.ts'
import type { LoopNodeCatalog, LoopNodeUse } from './loop-catalog.ts'
import { parseLoopGraph } from './loop-check.ts'
import { checkLoopExpression, evaluateLoopExpression } from './loop-expression.ts'
import { loopCalls, type LoopCallNode, type LoopGraph, type LoopRegion } from './loop-graph.ts'
import type { LoopData } from './loop-record.ts'

export type LoopNeeds = Readonly<{
  tools: readonly string[]
  definitions: readonly string[]
  modelKinds: readonly ModelKind[]
  workflows: readonly string[]
}>

export type LoopNames =
  | Readonly<{ kind: 'any' }>
  | Readonly<{ kind: 'listed'; names: readonly string[] }>

export type LoopKinds =
  | Readonly<{ kind: 'any' }>
  | Readonly<{ kind: 'listed'; kinds: readonly ModelKind[] }>

export type LoopStanding = Readonly<{
  default: string | null
  scope: LoopNames
  tools: readonly string[]
  definitions: LoopNames
  modelKinds: LoopKinds
  workflows: LoopNames
}>

export type LoopLack =
  | Readonly<{ what: 'scope'; loop: string }>
  | Readonly<{ what: 'tool' | 'definition' | 'workflow'; name: string }>
  | Readonly<{ what: 'model-kind'; kind: ModelKind }>
  | Readonly<{ what: 'live-loop'; node: string; loop: string }>

export type LoopFit =
  | Readonly<{ fits: true }>
  | Readonly<{ fits: false; lacks: readonly [LoopLack, ...LoopLack[]] }>

type Named = Exclude<LoopNodeUse['of'], 'model'>

// A field names something only when its expression reads no data: a name from the data is judged at the call.
export function writtenNames(node: LoopCallNode, field: string): string[] {
  const written = node.request[field]
  if (written === undefined) return []
  if (written.form === 'literal') return typeof written.value === 'string' ? [written.value] : []
  if (checkLoopExpression(written.source, []) !== null) return []
  const value = evaluateLoopExpression(written.source, {})
  return 'ok' in value && typeof value.ok === 'string' ? [value.ok] : []
}

export const LIVE_FROM_LIVE = 'a session a live loop dispatches cannot run a live loop'

const sorted = <T extends string>(found: Iterable<T>): T[] => [...new Set(found)].sort()

/** Everything the loop names for its calls, by the uses its catalog declares for each kind of node. */
export function loopNeeds(graph: LoopGraph, catalog: LoopNodeCatalog): LoopNeeds {
  const calls = loopCalls(graph)
  const uses = Object.entries(catalog).flatMap(([entry, { uses }]) =>
    calls.flatMap(([, node]) => (node.entry === entry ? uses.map(use => ({ node, use })) : [])),
  )
  const names = (of: Named) =>
    sorted(
      uses.flatMap(({ node, use }) =>
        use.of !== of ? [] : 'name' in use ? [use.name] : writtenNames(node, use.field),
      ),
    )
  const chosen = calls.flatMap(([, node]) => chosenModelKind(catalog, node))
  return {
    tools: names('tool'),
    definitions: names('definition'),
    modelKinds: sorted([
      ...uses.flatMap(({ node, use }) =>
        use.of === 'model' && (use.field === undefined || node.request[use.field] !== undefined)
          ? [use.kind]
          : [],
      ),
      ...chosen,
    ]),
    workflows: names('workflow'),
  }
}

function chosenModelKind(catalog: LoopNodeCatalog, node: LoopCallNode): ModelKind[] {
  const field = node.entry === 'agent' ? catalog[node.entry]?.fields['model'] : undefined
  return field !== undefined && writtenNames(node, 'model').length > 0 ? ['llm'] : []
}

const within = (names: LoopNames, name: string) =>
  names.kind === 'any' || names.names.includes(name)

/** Whether the definition allows this loop and gives all it asks for; otherwise every thing that is missing. */
export function loopFit(loop: string, needs: LoopNeeds, standing: LoopStanding): LoopFit {
  const missing = (
    what: 'tool' | 'definition' | 'workflow',
    asked: readonly string[],
    given: (name: string) => boolean,
  ) => asked.filter(name => !given(name)).map((name): LoopLack => ({ what, name }))
  const [first, ...rest]: LoopLack[] = [
    ...(within(standing.scope, loop) ? [] : [{ what: 'scope' as const, loop }]),
    ...missing('tool', needs.tools, name => standing.tools.includes(name)),
    ...missing('definition', needs.definitions, name => within(standing.definitions, name)),
    ...needs.modelKinds
      .filter(
        kind => standing.modelKinds.kind === 'listed' && !standing.modelKinds.kinds.includes(kind),
      )
      .map((kind): LoopLack => ({ what: 'model-kind', kind })),
    ...missing('workflow', needs.workflows, name => within(standing.workflows, name)),
  ]
  return first === undefined ? { fits: true } : { fits: false, lacks: [first, ...rest] }
}

const NOTHING: LoopNeeds = { tools: [], definitions: [], modelKinds: [], workflows: [] }

const DISPATCHING: ReadonlySet<string> = new Set(['agent', 'workflow'])

export function loopGraphDispatches(graph: LoopRegion): boolean {
  return Object.values(graph.nodes).some(
    node =>
      (node.kind === 'call' && DISPATCHING.has(node.entry)) ||
      (node.kind === 'map' && loopGraphDispatches(node.body)),
  )
}

/** What the graph of a loop definition asks for. A graph that does not pass the check asks for nothing and is still held to the scope: refusing it is the decider's. */
export function loopGraphNeeds(graph: LoopData, catalog: LoopNodeCatalog): LoopNeeds {
  const parsed = parseLoopGraph(graph, catalog)
  return 'ok' in parsed ? loopNeeds(parsed.ok, catalog) : NOTHING
}

export type LoopAsks = LoopNeeds

/** What the moment gives of what a loop asks. `found`: of the tools it asks, those `Tools` finds now: an agent that is given `Tools` reaches them. */
export type LoopFacts = Pick<LoopStanding, 'definitions' | 'modelKinds' | 'workflows'> &
  Readonly<{ found: readonly string[] }>

const FINDS_THE_OTHERS = 'Tools'

export const withLoopFacts = (
  standing: LoopStanding,
  { found, ...facts }: LoopFacts,
): LoopStanding => ({
  ...standing,
  ...facts,
  tools: standing.tools.includes(FINDS_THE_OTHERS)
    ? [...new Set([...standing.tools, ...found])]
    : standing.tools,
})

/** Whether what is missing may be there at a later moment with nothing changed: `Tools` finds what a source lists, and a source that starts again lists nothing for a while. */
export const loopLackMayPass = (lack: LoopLack, { tools }: Pick<LoopStanding, 'tools'>): boolean =>
  lack.what === 'tool' && tools.includes(FINDS_THE_OTHERS)

const OPEN: LoopNames = { kind: 'any' }

/** How a definition stands to loops by what it writes itself; what only the moment can say is left open. */
export function definitionLoopStanding(
  definition: Pick<AgentDefinition, 'references' | 'defaultLoop' | 'allowedLoops'>,
): LoopStanding {
  const { defaultLoop, allowedLoops } = definition
  return {
    default: defaultLoop ?? null,
    scope: allowedLoops === undefined ? OPEN : { kind: 'listed', names: allowedLoops },
    tools: definition.references.flatMap(({ capability }) =>
      capability.category === 'tool' ? [capability.name] : [],
    ),
    definitions: OPEN,
    modelKinds: { kind: 'any' },
    workflows: OPEN,
  }
}

export function loopLackText(lack: LoopLack): string {
  switch (lack.what) {
    case 'scope':
      return `the definition does not allow the loop ${lack.loop}`
    case 'tool':
      return `the definition references no tool named ${lack.name}`
    case 'definition':
      return `no Agent definition named ${lack.name} can be dispatched to now`
    case 'workflow':
      return `no workflow definition named ${lack.name} is given`
    case 'model-kind':
      return `no ${lack.kind} model can be chosen now`
    case 'live-loop':
      return `the node ${lack.node} dispatches to the live loop ${lack.loop}, and ${LIVE_FROM_LIVE}`
  }
}
