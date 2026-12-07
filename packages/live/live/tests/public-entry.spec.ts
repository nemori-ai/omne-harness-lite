import { expect, it } from 'vitest'

it('the public entry exports the registry, its policy and the system timers', async () => {
  const root = (await import('@omne-harness/live')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_LEG_POLICY',
    'ENDED_LEG_RETENTION_MS',
    'LEG_EXPIRY_MS',
    'LegRegistry',
    'SYSTEM_TIMERS',
  ])
})
