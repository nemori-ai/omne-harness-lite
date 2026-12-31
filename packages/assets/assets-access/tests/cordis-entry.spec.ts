import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/assets-access/cordis')

it('the cordis entry gives the plugin factory and nothing else at run time', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createAssetsAccessPlugin'])
})
