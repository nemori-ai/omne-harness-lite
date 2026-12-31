import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/browser-access/cordis')

it('the cordis entry gives the plugin that mounts browser/v2 and nothing else', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(['createBrowserAccessPlugin'])
})
