import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/dispatch-cordis-contract')
const cordisEntry = await import('@omne-harness/dispatch-cordis-contract/cordis')

it('exports nothing on the root: the root does not know Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})

it('exports the two service definitions, their keys and the point of the workflow definition category on the cordis entry', () => {
  const cordis = cordisEntry
  expect(Object.keys(cordis).sort()).toEqual([
    'DispatchReconcilingService',
    'DispatchingService',
    'dispatchReconcilingKey',
    'dispatchWorkflowsPoint',
    'dispatchingKey',
  ])
  expect(cordis.dispatchWorkflowsPoint).toMatchObject({ name: 'dispatch.workflows' })
  expect(cordis.dispatchingKey).toBe('dispatching')
  expect(cordis.dispatchReconcilingKey).toBe('dispatchReconciling')
  expect(cordis.DispatchingService.provide).toBe(cordis.dispatchingKey)
  expect(cordis.DispatchReconcilingService.provide).toBe(cordis.dispatchReconcilingKey)
})
