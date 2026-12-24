import { expect, it } from 'vitest'

it('each entry gives one thing at run time: the contribution, and the plugin that mounts it', async () => {
  const root = (await import('@omne-harness/computer-access')) as Record<string, unknown>
  const cordis = (await import('@omne-harness/computer-access/cordis')) as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createComputerContribution'])
  expect(Object.keys(cordis)).toEqual(['createComputerAccessPlugin'])
})
