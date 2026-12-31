import { expect, it } from 'vitest'
import {
  atLeast,
  BASES,
  concludes,
  floorOf,
  RISKS,
  type Facts,
} from '@omne-harness/guardian-contract'

it('concludes as the table of the product says, in every cell', () => {
  const told = RISKS.map(risk => [risk, ...BASES.map(basis => concludes(risk, basis))])
  expect(told).toEqual([
    ['low', 'pass', 'pass', 'hold', 'hold'],
    ['medium', 'pass', 'pass', 'hold', 'hold'],
    ['high', 'pass', 'to-person', 'hold', 'hold'],
    ['critical', 'to-person', 'to-person', 'hold', 'hold'],
  ])
})

it('never lets more through for a higher risk, nor for a weaker basis', () => {
  const order = ['pass', 'to-person', 'hold']
  for (const basis of BASES)
    for (const [at, risk] of RISKS.entries())
      for (const higher of RISKS.slice(at)) {
        if (concludes(higher, basis) === 'pass') expect(concludes(risk, basis)).toBe('pass')
        expect(atLeast(risk, higher)).toBe(higher)
        expect(atLeast(higher, risk)).toBe(higher)
      }
  for (const risk of RISKS)
    for (const [at, basis] of BASES.entries())
      for (const weaker of BASES.slice(at))
        expect(order.indexOf(concludes(risk, weaker))).toBeGreaterThanOrEqual(
          order.indexOf(concludes(risk, basis)),
        )
})

it('raises the risk for what is known, and the highest of what applies stands', () => {
  const call = { kind: 'call', tool: 'Shell', command: 'execute', arguments: {} } as const
  const facts: Facts = {
    now: '2027-01-05T10:20',
    where: 'sandbox',
    scripts: [],
    destinations: [],
    credential: false,
  }
  const floors = (['service', 'sandbox', 'host'] as const).flatMap(where =>
    [undefined, 'lasting' as const, 'grave' as const].flatMap(declared =>
      [true, false].flatMap(whole =>
        [false, true].map(credential => {
          const known = {
            ...facts,
            where,
            credential,
            ...(declared === undefined ? {} : { declared }),
          }
          const should =
            credential || declared === 'grave'
              ? 'critical'
              : !whole || declared === 'lasting'
                ? 'high'
                : where === 'host'
                  ? 'medium'
                  : 'low'
          return [floorOf({ facts: known, doing: call }, whole), should]
        }),
      ),
    ),
  )
  for (const [floor, should] of floors) expect(floor).toBe(should)
  const connection = { kind: 'connection', to: 'a.example:443', running: 'x' } as const
  expect(floorOf({ facts: { ...facts, where: 'host' }, doing: connection }, true)).toBe('low')
})
