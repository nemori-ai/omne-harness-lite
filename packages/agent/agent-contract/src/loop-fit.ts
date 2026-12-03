import type { ModelKind } from '@omne-harness/model-contract'
import type { AgentDefinition } from './definition.ts'
import type { LoopNodeCatalog, LoopNodeUse } from './loop-catalog.ts'
import { checkLoopExpression, evaluateLoopExpression } from './loop-expression.ts'
import type { LoopCallNode, LoopGraph, LoopRegion } from './loop-graph.ts'

/** What a loop asks of the Agent definition it runs for, read from its graph. */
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

/** How one Agent definition stands to loops: its default, the loops it allows, what it gives. */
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

export type LoopFit =
  | Readonly<{ fits: true }>
  | Readonly<{ fits: false; lacks: readonly [LoopLack, ...LoopLack[]] }>

type Named = Exclude<LoopNodeUse['of'], 'model'>

function callsOf(region: LoopRegion): LoopCallNode[] {
  return Object.values(region.nodes).flatMap(node =>
    node.kind === 'call' ? [node] : node.kind === 'map' ? callsOf(node.body) : [],
  )
}

// A field names something only when its expression reads no data: a name from the data is judged at the call.
function named(node: LoopCallNode, field: string): string[] {
  const written = node.request[field]
  if (written === undefined) return []
  if (written.form === 'literal') return typeof written.value === 'string' ? [written.value] : []
  if (checkLoopExpression(written.source, []) !== null) return []
  const value = evaluateLoopExpression(written.source, {})
  return 'ok' in value && typeof value.ok === 'string' ? [value.ok] : []
}

const sorted = <T extends string>(found: Iterable<T>): T[] => [...new Set(found)].sort()

/** Everything the loop names for its calls, by the uses its catalog declares for each kind of node. */
export function loopNeeds(graph: LoopGraph, catalog: LoopNodeCatalog): LoopNeeds {
  const uses = callsOf(graph).flatMap(node =>
    (catalog[node.entry]?.uses ?? []).map(use => ({ node, use })),
  )
  const names = (of: Named) =>
    sorted(
      uses.flatMap(({ node, use }) =>
        use.of !== of ? [] : 'name' in use ? [use.name] : named(node, use.field),
      ),
    )
  return {
    tools: names('tool'),
    definitions: names('definition'),
    modelKinds: sorted(uses.flatMap(({ use }) => (use.of === 'model' ? [use.kind] : []))),
    workflows: names('workflow'),
  }
}

const within = (names: LoopNames, name: string) =>
  names.kind === 'any' || names.names.includes(name)

/** Whether the definition allows this loop and gives all it asks for; otherwise every thing that is missing. */
export function loopFit(loop: string, needs: LoopNeeds, standing: LoopStanding): LoopFit {
  const missing = (
    what: 'tool' | 'definition' | 'workflow',
    asked: readonly string[],
    given: LoopNames,
  ) => asked.filter(name => !within(given, name)).map((name): LoopLack => ({ what, name }))
  const listed = (names: readonly string[]): LoopNames => ({ kind: 'listed', names })
  const [first, ...rest]: LoopLack[] = [
    ...(within(standing.scope, loop) ? [] : [{ what: 'scope' as const, loop }]),
    ...missing('tool', needs.tools, listed(standing.tools)),
    ...missing('definition', needs.definitions, standing.definitions),
    ...needs.modelKinds
      .filter(
        kind => standing.modelKinds.kind === 'listed' && !standing.modelKinds.kinds.includes(kind),
      )
      .map((kind): LoopLack => ({ what: 'model-kind', kind })),
    ...missing('workflow', needs.workflows, standing.workflows),
  ]
  return first === undefined ? { fits: true } : { fits: false, lacks: [first, ...rest] }
}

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
  }
}
