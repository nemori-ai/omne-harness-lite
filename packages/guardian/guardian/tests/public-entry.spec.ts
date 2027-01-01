import { expect, it } from 'vitest'
import * as root from '@omne-harness/guardian'
import * as testing from '@omne-harness/guardian/testing'

it('exports how a review goes and the names it is found by', () => {
  expect(Object.keys(root).toSorted()).toEqual(['contentOf', 'createGuardian', 'reviewName'])
  expect(Object.keys(testing).toSorted()).toEqual(['memoryReviews', 'reviewsConformance'])
})
