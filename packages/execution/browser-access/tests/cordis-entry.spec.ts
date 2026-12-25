import { expect, it } from 'vitest'

it('the cordis entry gives the plugin that mounts browser/v2 and nothing else', async () => {
  const cordis = (await import('@omne-harness/browser-access/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(['createBrowserAccessPlugin'])
})
