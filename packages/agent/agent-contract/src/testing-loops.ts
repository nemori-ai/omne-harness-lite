import { fail, succeed } from '@omne-harness/operation-result'
import type { AssetReference } from './definition.ts'
import type { Failure } from './evaluation.ts'
import { LOOP_DEFINITION_CATALOG } from './loop-catalog.ts'
import { parseLoopGraph } from './loop-check.ts'
import { loopNeeds } from './loop-fit.ts'
import type { AgentLoopJournal } from './loop-journal.ts'
import type { LoopPointDeclaration } from './loop-definition.ts'
import type { LoopFacts } from './loop-fit.ts'
import type { LoopDefinitions, RunCancels, LoopSelection } from './loop-ports.ts'
import type { LoopData } from './loop-record.ts'

const GIVEN: LoopFacts = { definitions: { kind: 'any' }, modelKinds: { kind: 'any' } }

const unchosen: Failure = {
  kind: 'unavailable',
  owner: 'testing-loops',
  diagnostic: 'no session in this assembly chose a loop',
}

/** The loop ports of an assembly in which no session chooses a loop: every execution runs the current loop. */
export function unchosenLoops<P>(): Readonly<{
  journal: AgentLoopJournal<P>
  selection: LoopSelection<P>
  definitions: LoopDefinitions<P>
  runs: RunCancels<P>
}> {
  const refused = () => Promise.resolve(fail(unchosen))
  return {
    journal: { openLoop: refused, appendLoop: refused, loadLoop: refused },
    selection: { read: () => Promise.resolve(succeed({ kind: 'none' })) },
    definitions: { resolve: refused, facts: () => Promise.resolve(succeed(GIVEN)) },
    runs: { request: refused },
  }
}

const absent = (name: string): Failure => ({
  kind: 'unavailable',
  owner: 'testing-loops',
  diagnostic: `no loop is named ${name}`,
})

/** The loop ports of an assembly whose loops are graphs: a session chooses one by `choose`. */
export function graphLoops<P>(
  graphs: Readonly<Record<string, LoopData>>,
  points: Readonly<Record<string, readonly LoopPointDeclaration[]>> = {},
): Readonly<{
  selection: LoopSelection<P>
  definitions: LoopDefinitions<P>
  choose(name: string | null): void
  /** The references a definition needs for every one of these graphs to fit it. */
  references(): readonly AssetReference[]
}> {
  let chosen: string | null = null
  const resolved = (name: string, graph: LoopData) => ({
    name,
    version: '1',
    definition: {
      name,
      summary: `The graph ${name}.`,
      description: `The graph ${name}.`,
      graph,
      points: points[name] ?? [],
    },
  })
  return {
    selection: {
      read: () =>
        Promise.resolve(
          succeed(chosen === null ? { kind: 'none' } : { kind: 'named', name: chosen }),
        ),
    },
    definitions: {
      resolve: ({ name }) => {
        const graph = graphs[name]
        return Promise.resolve(
          graph === undefined ? fail(absent(name)) : succeed(resolved(name, graph)),
        )
      },
      facts: () => Promise.resolve(succeed(GIVEN)),
    },
    choose(name) {
      chosen = name
    },
    references() {
      const tools = Object.values(graphs).flatMap(graph => {
        const parsed = parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)
        return 'ok' in parsed ? loopNeeds(parsed.ok, LOOP_DEFINITION_CATALOG).tools : []
      })
      return [...new Set(tools)].map(name => ({ capability: { category: 'tool', name } }))
    },
  }
}
