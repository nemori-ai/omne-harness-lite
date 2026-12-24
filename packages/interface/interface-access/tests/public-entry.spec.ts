import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/interface-access')

it('exports the ledger, the inspections that run it and the contribution', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EMPTY_LEDGER',
    'createInspections',
    'createInterfaceContribution',
    'stepLedger',
  ])
})
