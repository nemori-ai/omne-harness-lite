import { expect, it } from 'vitest'
import * as root from '@omne-harness/guardian-contract'

it('exports the decisions of a review and nothing that waits, stores or asks', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'BASES',
    'CRITERIA_REVISION',
    'GUIDE',
    'QUESTIONS',
    'RISKS',
    'atLeast',
    'claimsIn',
    'concludes',
    'destinationsIn',
    'floorOf',
    'holds',
    'hostIn',
    'materialOf',
    'reviewStep',
    'toldOf',
  ])
})
