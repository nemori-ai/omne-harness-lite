import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/canvas-cordis-contract')

it('the root entry gives nothing at run time: the service and the point are on ./cordis', () => {
  expect(Object.keys(rootEntry)).toEqual([])
})
