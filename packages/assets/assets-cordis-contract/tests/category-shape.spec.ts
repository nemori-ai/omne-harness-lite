import type { CategoryContribution } from '@omne-harness/assets'
import { expect, it } from 'vitest'
import { assetCategoriesContract } from '../src/cordis.ts'

// Every member of the type stands here, or this does not compile.
const MEMBERS: Readonly<Record<keyof CategoryContribution, true>> = {
  contract: true,
  display: true,
  generalCreation: true,
  point: true,
  effect: true,
  portrait: true,
  brings: true,
  elsewhere: true,
}

it('the shape an author is told and judged by names every member a category may have', () => {
  const { shape } = assetCategoriesContract.item
  const fields = shape?.kind === 'object' ? Object.keys(shape.fields) : []
  expect(fields.toSorted()).toEqual(['category', ...Object.keys(MEMBERS)].toSorted())
})
