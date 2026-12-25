import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/json-shape')

it('exports the functions of the subset and the projection a description reads', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).toSorted()).toEqual([
    'readShape',
    'shapeDefect',
    'shapeMisfit',
    'shapeOfSchema',
    'valueUnder',
  ])
})
