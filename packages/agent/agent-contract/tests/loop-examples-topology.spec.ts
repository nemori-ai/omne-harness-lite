// The topology each classic method has, judged on the official examples: the criteria were written before the graphs.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Route = Readonly<{ to?: string }>
type Node = Readonly<{
  kind: string
  output?: unknown
  body?: Graph
  exits?: Record<string, Route | Route[]>
}>
type Graph = Readonly<{ start: string; nodes: Record<string, Node> }>

const graphOf = (name: string): Graph =>
  JSON.parse(
    readFileSync(new URL(`../examples/loops/${name}/loop.json`, import.meta.url), 'utf8'),
  ) as Graph

const MODEL = new Set(['model', 'chat', 'decide', 'generate'])
const next = (graph: Graph, name: string): string[] =>
  Object.values(graph.nodes[name]?.exits ?? {}).flatMap(route =>
    (Array.isArray(route) ? route : [route]).flatMap(each =>
      each.to === undefined ? [] : [each.to],
    ),
  )

/** The nodes reached from a node by its exits, passing only nodes that pass. */
function reached(graph: Graph, from: string, through: (name: string) => boolean = () => true) {
  const seen = new Set<string>()
  const queue = next(graph, from)
  while (queue.length > 0) {
    const at = queue.shift() as string
    if (seen.has(at)) continue
    seen.add(at)
    if (through(at)) queue.push(...next(graph, at))
  }
  return seen
}

const named = (graph: Graph, kinds: readonly string[]) =>
  Object.keys(graph.nodes).filter(name => kinds.includes(graph.nodes[name]?.kind ?? ''))
const ends = (graph: Graph) => named(graph, ['finish', 'fail'])
const modelFree = (graph: Graph): boolean =>
  Object.values(graph.nodes).every(
    node => !MODEL.has(node.kind) && (node.body === undefined || modelFree(node.body)),
  )

describe('the official examples of the classic methods, by their topology (C212)', () => {
  it('ReAct: a model and an acting node take turns in a bounded cycle, and the model leaves to finish', () => {
    const graph = graphOf('react')
    const found = named(graph, ['model', 'chat']).some(
      thinker =>
        named(graph, ['act', 'tool']).some(
          doer => reached(graph, thinker).has(doer) && reached(graph, doer).has(thinker),
        ) && named(graph, ['finish']).some(end => reached(graph, thinker).has(end)),
    )
    expect(found).toBe(true)
  })

  it('ReWOO: one planning call, then tools with no model between, then one solving call that leads to finish', () => {
    const graph = graphOf('rewoo')
    const found = named(graph, ['chat', 'model']).some(planner => {
      const plain = (name: string) => !MODEL.has(graph.nodes[name]?.kind ?? '')
      const working = [...reached(graph, planner, plain)].filter(name =>
        ['act', 'tool', 'map'].includes(graph.nodes[name]?.kind ?? ''),
      )
      return working.some(work => {
        const body = graph.nodes[work]?.body
        const solvers = [...reached(graph, work, plain)].filter(
          name => name !== planner && MODEL.has(graph.nodes[name]?.kind ?? ''),
        )
        return (
          (body === undefined || modelFree(body)) &&
          solvers.some(solver =>
            named(graph, ['finish']).some(end => reached(graph, solver).has(end)),
          )
        )
      })
    })
    expect(found).toBe(true)
  })

  it('Reflexion: an actor, an evaluator that can lead to finish, and a reflection that goes back to the actor', () => {
    const graph = graphOf('reflexion')
    const found = named(graph, ['model', 'chat']).some(actor =>
      named(graph, ['decide', 'chat', 'code', 'model']).some(
        judge =>
          judge !== actor &&
          reached(graph, actor).has(judge) &&
          named(graph, ['finish']).some(end => reached(graph, judge).has(end)) &&
          named(graph, ['chat', 'model']).some(
            mirror =>
              mirror !== actor &&
              mirror !== judge &&
              reached(graph, judge).has(mirror) &&
              reached(graph, mirror).has(actor),
          ),
      ),
    )
    expect(found).toBe(true)
  })

  it('prompt chain: structured chats in a row, a code gate between each two, and a failed gate leaves without the next chat', () => {
    const graph = graphOf('prompt-chain')
    const chats = named(graph, ['chat']).filter(name => graph.nodes[name]?.output !== undefined)
    expect(chats.length).toBeGreaterThanOrEqual(2)
    expect(named(graph, ['chat']).every(name => graph.nodes[name]?.output !== undefined)).toBe(true)
    const gated = chats.some(first =>
      named(graph, ['code']).some(gate => {
        const notChat = (name: string) => graph.nodes[name]?.kind !== 'chat'
        const toGate = reached(graph, first, notChat).has(gate)
        const onward = chats.some(
          second => second !== first && reached(graph, gate, notChat).has(second),
        )
        const stops = Object.values(graph.nodes[gate]?.exits ?? {}).some(route =>
          (Array.isArray(route) ? route : [route]).some(
            each =>
              each.to !== undefined &&
              (ends(graph).includes(each.to) ||
                [...reached(graph, each.to, notChat)].some(n => ends(graph).includes(n))) &&
              !chats.includes(each.to),
          ),
        )
        return toGate && onward && stops
      }),
    )
    expect(gated).toBe(true)
  })
})
