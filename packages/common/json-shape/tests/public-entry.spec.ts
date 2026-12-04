import { expect, it } from 'vitest'

it('exports the four functions of the subset', async () => {
  const root = (await import('@omne-harness/json-shape')) as Record<string, unknown>
  expect(Object.keys(root).toSorted()).toEqual([
    'readShape',
    'shapeDefect',
    'shapeMisfit',
    'valueUnder',
  ])
})
