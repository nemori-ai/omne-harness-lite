import { expect, it } from 'vitest'

it('exports the functions of the subset and the projection a description reads', async () => {
  const root = (await import('@omne-harness/json-shape')) as Record<string, unknown>
  expect(Object.keys(root).toSorted()).toEqual([
    'readShape',
    'shapeDefect',
    'shapeMisfit',
    'shapeOfSchema',
    'valueUnder',
  ])
})
