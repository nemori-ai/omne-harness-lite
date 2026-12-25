import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas-local')

it('the root entry gives the SQL store, its materials and the policy, without Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CanvasPolicyError',
    'canvasPersistenceParticipant',
    'canvasPolicySchema',
    'canvasSqlMaterials',
    'createSqlCanvasStore',
  ])
})
