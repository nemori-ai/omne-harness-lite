import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/request-context-cordis/cordis')

it('the cordis entry exports the provider, the name of its point and the settings it brings', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'PROMPT_POINT',
    'RequestContextProvider',
    'requestContextRewriteSettingsPlugin',
  ])
})
