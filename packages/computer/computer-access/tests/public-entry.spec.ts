import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/computer-access')
const cordisEntry = await import('@omne-harness/computer-access/cordis')

it('each entry gives one thing at run time: the contribution, and the plugin that mounts it', () => {
  const root = rootEntry as Record<string, unknown>
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createComputerContribution'])
  expect(Object.keys(cordis)).toEqual(['createComputerAccessPlugin'])
})
