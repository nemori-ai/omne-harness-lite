import { expect, it } from 'vitest'

it('the public entry gives the six functions a reader of a shape needs', async () => {
  const root = (await import('@omne-harness/shape')) as Record<string, unknown>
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
