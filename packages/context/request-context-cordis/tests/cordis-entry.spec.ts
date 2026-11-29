import { expect, it } from 'vitest'

it('the cordis entry exports the provider and the name of its point', async () => {
  const cordis = (await import('@omne-harness/request-context-cordis/cordis')) as Record<
    string,
    unknown
  >
  expect(Object.keys(cordis).sort()).toEqual(['PROMPT_POINT', 'RequestContextProvider'])
})
