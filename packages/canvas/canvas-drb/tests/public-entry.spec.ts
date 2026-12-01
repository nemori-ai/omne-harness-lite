import { expect, it } from 'vitest'

it('exports the constructor of the pile kind and its key', async () => {
  const root = (await import('@omne-harness/canvas-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['CANVAS_PILE_KIND', 'createCanvasPileKind'])
})
