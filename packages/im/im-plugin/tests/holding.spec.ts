import { expect, it } from 'vitest'
import { createHolding } from '../src/holding.ts'

/** An application that writes down whom it hears for. */
function application() {
  const hears = new Set<string>()
  return {
    hears,
    holds(tenant: string) {
      hears.add(tenant)
      return async () => void hears.delete(tenant)
    },
  }
}

it('hears for whom this process holds, whichever of the two is there first', async () => {
  const holding = createHolding()
  const first = application()
  const early = holding.start('a')
  holding.serve(first)
  const late = holding.start('b')
  expect([...first.hears]).toEqual(['a', 'b'])
  await early()
  await late()
  expect([...first.hears]).toEqual([])
})

it('an application in the place of another hears for the same tenants, and lets go of those that end after', async () => {
  const holding = createHolding()
  const [first, second] = [application(), application()]
  const release = holding.start('a')
  const goes = holding.serve(first)
  goes()
  holding.serve(second)
  expect([...second.hears]).toEqual(['a'])
  // The one that went lets go late: the one that is there keeps hearing.
  goes()
  await release()
  expect([...second.hears]).toEqual([])
})
