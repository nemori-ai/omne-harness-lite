import { expect, it } from 'vitest'
import { lastChanged, type Changed, type Drb } from '../src/index.ts'
import { drb, id, inner, PERSON, RELEASED, tenantOf, workspace } from './world.ts'

const at = (minute: number, through?: string): Changed => ({
  at: `2026-11-30T10:0${String(minute)}:00.000Z` as Changed['at'],
  by: PERSON,
  ...(through === undefined ? {} : { through }),
})
const changed = (one: Drb, when: Changed): Drb => ({ ...one, changed: when })

it('is the newest among a DRB and those in it, however deep, and none while nobody changed any', () => {
  const [a, b, c] = [
    drb('a', [workspace('w'), inner('b')]),
    drb('b', [inner('c')]),
    drb('c', [workspace('x')]),
  ]
  expect(lastChanged(tenantOf(a, b, c), id('a'))).toBeNull()
  const deep = tenantOf(changed(a, at(1)), b, changed(c, at(2, 's1')))
  expect(lastChanged(deep, id('a'))).toEqual(at(2, 's1'))
  expect(lastChanged(deep, id('b'))).toEqual(at(2, 's1'))
  expect(lastChanged(tenantOf(changed(a, at(3)), b, changed(c, at(2))), id('a'))).toEqual(at(3))
  expect(lastChanged(deep, id('d'))).toBeNull()
})

it('counts a release of one in it as its change', () => {
  const released = { ...drb('b', [workspace('x')]), life: { ...RELEASED, at: at(5).at } }
  const tenant = tenantOf(changed(drb('a', [inner('b')]), at(1)), released)
  expect(lastChanged(tenant, id('a'))).toEqual({ at: at(5).at, by: PERSON })
})
