import { loopRegionReach, type LoopGraph, type LoopNode } from './loop-graph.ts'

/** Whether a person can be waited for in an execution: said by its coordinator when it starts, and not changed after. */
export type LoopAttendance = 'attended' | 'unattended'

function unattendedNode(node: LoopNode): LoopNode {
  if (node.kind !== 'call' || node.unattended === null) return node
  return { kind: 'choice', evaluated: node.exits[node.unattended]! }
}

// When nobody can be waited for, a node that waits for a person leaves, without a call, by its exit for
// nobody; what only its other exits reached goes.
export function unattendedLoopGraph(graph: LoopGraph): LoopGraph {
  const nodes = Object.fromEntries(
    Object.entries(graph.nodes).map(([name, node]) => [name, unattendedNode(node)]),
  )
  const reach = loopRegionReach({ ...graph, nodes })
  return {
    ...graph,
    nodes: Object.fromEntries(Object.entries(nodes).filter(([name]) => reach.has(name))),
  }
}
