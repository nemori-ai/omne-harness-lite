import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas-tools')

it('the root entry gives the tool module, its binding and its declaration, and nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'answerCanvas',
    'attachCanvas',
    'bindCanvas',
    'canvasAdoption',
    'canvasCommandNames',
    'canvasContract',
    'canvasExecutor',
    'canvasOf',
    'canvasParameterCodec',
    'canvasToolModule',
    'createCanvasAuthor',
  ])
})
