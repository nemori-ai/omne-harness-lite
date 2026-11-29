import { expect, it } from 'vitest'
import {
  guestModulesConformance,
  guestModulesConformanceNames,
  runConformanceCase,
} from '@omne-harness/execution-environment-contract/testing'
import { createGuestModules } from '@omne-harness/execution-environment-program'

const cases = guestModulesConformance({
  async subject() {
    const modules = await createGuestModules({ limits: { interruptGraceMs: 20, idleMs: 500 } })
    return { modules, close: () => modules.close() }
  },
})

it('covers every case of the suite', () => {
  expect(cases.map(test => test.name)).toEqual([...guestModulesConformanceNames])
})

for (const test of cases)
  it(`${test.name} holds on the restricted execution domain`, { timeout: 30_000 }, async () => {
    expect(await runConformanceCase(test)).toEqual({ name: test.name, status: 'pass' })
  })
