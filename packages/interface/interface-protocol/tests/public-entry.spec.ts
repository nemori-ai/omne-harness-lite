import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/interface-protocol')

it('exports the protocol, the reasons, the themes and size tiers, the tryout step limit and time, the default mode, its bounds and how a mode is made', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_MODE',
    'INSPECTION_REASONS',
    'MODE_BOUNDS',
    'PART_ROLES',
    'SIZE_TIERS',
    'THEMES',
    'TRYOUT_REASONS',
    'TRYOUT_STEP_LIMIT',
    'TRYOUT_STEP_MS',
    'interfaceProtocol',
    'modeOf',
  ])
})
