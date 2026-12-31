import { expect, it } from 'vitest'
import { memoryReviews, reviewsConformance } from '../src/testing/index.ts'

it.each(reviewsConformance)('in memory: $name', async ({ run }) => {
  await expect(run(async () => memoryReviews())).resolves.toBeUndefined()
})
