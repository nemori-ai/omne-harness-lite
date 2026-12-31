import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/canvas-local/cordis')

it('the cordis entry gives the plugin factory and nothing else at run time', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createCanvasLocalPlugin'])
})
