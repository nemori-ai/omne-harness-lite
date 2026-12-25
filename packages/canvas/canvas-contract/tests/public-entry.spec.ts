import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas-contract')

it('the root entry gives the schemas of the values and requests, the readings, the table and the canvas own kind', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CANVAS_APP',
    'CELLS',
    'MAIN_CANVAS',
    'PILE_HAPPENINGS',
    'arrangeRequestSchema',
    'canvasAppKind',
    'canvasIdSchema',
    'holderOf',
    'instantSchema',
    'itemChangeSchema',
    'itemIdSchema',
    'itemSchema',
    'kindNameSchema',
    'lockRequestSchema',
    'lookAwayRequestSchema',
    'lookRequestSchema',
    'moverSchema',
    'parseArrange',
    'parseLock',
    'parseLook',
    'parseLookAway',
    'parsePile',
    'parsePlace',
    'parseScatter',
    'parseTake',
    'pileChangeSchema',
    'pileEventSchema',
    'pileIdSchema',
    'pileRequestSchema',
    'pileSchema',
    'placeRequestSchema',
    'referenceSchema',
    'scatterRequestSchema',
    'sheetSchema',
    'sizeRangeSchema',
    'sizeSchema',
    'spotSchema',
    'statusOf',
    'takeRequestSchema',
    'tenantIdSchema',
  ])
})
