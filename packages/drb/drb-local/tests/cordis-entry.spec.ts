import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/drb-local/cordis')

it('the cordis entry exports the plugin factory only', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createDrbLocalPlugin'])
})
