import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/server-entry')
const cordisEntry = await import('@omne-harness/server-entry/cordis')

it("the public entry exports the constructor, the way a tenant's protocol is written, and nothing that the SPEC keeps internal", () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ServerEntryConfigError',
    'createServerEntry',
    'createStandaloneRegistry',
    'guestItem',
    'guestProtocol',
    'settleCall',
    'systemClock',
  ])
  expect(typeof root.createServerEntry).toBe('function')
})

it('the Cordis entry adds the registry provider to the definition name mapping', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toContain('AccessRegistryProvider')
})
