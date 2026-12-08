import { describe, it } from 'vitest'
import { createMemoryLegs, legsConformance } from '../src/testing/index.ts'

describe('the memory registry conforms to the contract of legs', () => {
  it.each(legsConformance.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(async sessionInput => createMemoryLegs(sessionInput))
  })
})
