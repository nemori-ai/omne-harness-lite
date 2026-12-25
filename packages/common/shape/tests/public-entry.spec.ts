import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/shape')

it('the public entry gives the six functions a reader of a shape needs', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).toSorted()).toEqual([
    'describe',
    'describedPaths',
    'misfit',
    'misfitText',
    'returnMisfit',
    'shapeProblem',
    'withheldMisfit',
  ])
})
