import { expect, it } from 'vitest'
import { memberPath, walkModules } from '../module-graph.ts'

it('imports only the contract of the graph, the result type and its own files', () => {
  const layer = memberPath('src/graph-engine/')
  const { imports } = walkModules(memberPath('src/graph-engine/index.ts'), 'source')
  const own = imports.filter(({ from }) => from.startsWith(layer))

  expect(own.length).toBeGreaterThan(5)
  expect(
    [
      ...new Set(
        own.map(({ specifier }) => specifier).filter(specifier => !specifier.startsWith('./')),
      ),
    ].sort(),
  ).toEqual(['@omne-harness/agent-contract', '@omne-harness/operation-result'])
})
