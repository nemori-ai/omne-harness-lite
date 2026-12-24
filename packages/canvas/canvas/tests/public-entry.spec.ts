import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas')
const testingEntry = await import('@omne-harness/canvas/testing')

it('the root entry gives the canvas, the reads, the scripts every store runs and the changes', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'arrangeBatch',
    'arrangementOf',
    'awayOf',
    'createCanvas',
    'createCanvasChanges',
    'createPileDrain',
    'lockItems',
    'observed',
    'pendingPileEventsOf',
    'pileHappenings',
    'pileItems',
    'placeReference',
    'placingOf',
    'scatterPile',
    'settlePileEvents',
    'takeItems',
  ])
})

it('the testing entry gives the memory store, the fakes and the conformance cases', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'PROPERTY_CONFIG',
    'context',
    'createMemoryStore',
    'fakeAuthority',
    'fakeClock',
    'fakeKinds',
    'fakeMovers',
    'runCanvasProperties',
    'storeConformanceCases',
    'tenantOf',
  ])
})
