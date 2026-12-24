import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-contract')

it('the public entry exports the value parsers, the standing of a relation and the policy', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'decide',
    'govern',
    'instanceId',
    'loadBasis',
    'operationId',
    'reason',
    'standingOf',
    'typeName',
  ])
})
