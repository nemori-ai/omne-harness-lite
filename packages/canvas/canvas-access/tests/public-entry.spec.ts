import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas-access')

it('the root entry gives the contribution factory and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createCanvasContribution'])
})
