import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/static-scope-holder')

it('exports the holder factory and the two pure functions of the reference', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createStaticScopeHolder',
    'staticScopeOf',
    'staticScopeTenant',
  ])
})
