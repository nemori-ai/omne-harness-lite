import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas-drb')

it('exports the constructor of the pile kind and its key', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['CANVAS_PILE_KIND', 'createCanvasPileKind'])
})
