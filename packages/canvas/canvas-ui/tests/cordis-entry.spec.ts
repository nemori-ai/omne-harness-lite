import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/canvas-ui/cordis')

it('the Cordis entry gives the module, its parts and the four client points with their names', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'CANVAS_APP_RENDER',
    'CANVAS_BACK_ID',
    'CANVAS_ELEMENT',
    'CANVAS_INTAKE',
    'CANVAS_KINDS',
    'CANVAS_PICKER',
    'canvasAppRender',
    'canvasElement',
    'canvasIntake',
    'canvasParts',
    'canvasPicker',
    'createCanvasUiModule',
  ])
  const create = cordis['createCanvasUiModule'] as (options: unknown) => unknown
  expect(create({ preferences: { read: () => null, write: () => undefined } })).toMatchObject({
    name: 'canvas-ui',
  })
})
