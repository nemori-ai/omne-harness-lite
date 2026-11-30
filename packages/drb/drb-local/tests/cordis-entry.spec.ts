import { expect, it } from 'vitest'

it('the cordis entry exports the plugin factory only', async () => {
  const cordis = (await import('@omne-harness/drb-local/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createDrbLocalPlugin'])
})
