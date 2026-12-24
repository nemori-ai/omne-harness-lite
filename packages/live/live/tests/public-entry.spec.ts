import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/live')

it('the public entry exports the registry, its policy and the system timers', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_INTAKE_POLICY',
    'DEFAULT_LEG_POLICY',
    'ENDED_LEG_RETENTION_MS',
    'INTAKE_INTERVAL_MS',
    'INTAKE_START_MS',
    'IntakeRunner',
    'LEG_EXPIRY_MS',
    'LEG_REGIVE_MS',
    'LegRegistry',
    'SYSTEM_TIMERS',
  ])
})
