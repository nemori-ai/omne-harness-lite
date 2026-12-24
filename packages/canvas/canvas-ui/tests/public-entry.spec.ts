import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas-ui')

it('the root entry gives the back of the canvas, without Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['CanvasBack'])
})
