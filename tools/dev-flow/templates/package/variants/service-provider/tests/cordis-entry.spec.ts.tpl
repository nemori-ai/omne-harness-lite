import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/{{PACKAGE_NAME}}/cordis')

it('draft cordis entry exports nothing until the accepted binding replaces it', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual([])
})
