import { describe, expect, it } from 'vitest'
import { createManagementTypes } from '@omne-harness/workspace'
import { fakeTenant, fakeWorld } from '@omne-harness/workspace/testing'

const T1 = fakeTenant(1)
const T2 = fakeTenant(2)

describe('management types are contributions', () => {
  it('orders the types so that the one that extends the most is first', () => {
    const things = fakeWorld()
    const types = createManagementTypes()
    types.contribute(things.type('base'))
    types.contribute(things.type('leaf', { extends: 'middle' }))
    types.contribute(things.type('middle', { extends: 'base' }))
    types.contribute(things.type('aside'))
    expect(types.specificFirst(T1).map(type => type.name)).toEqual([
      'leaf',
      'middle',
      'aside',
      'base',
    ])
  })

  it('counts every type a type extends, and a cycle no further than itself', () => {
    const things = fakeWorld()
    const types = createManagementTypes()
    types.contribute(things.type('a-middle', { extends: 'base' }))
    types.contribute(things.type('z-leaf', { extends: 'a-middle' }))
    types.contribute(things.type('base'))
    types.contribute(things.type('ring-a', { extends: 'ring-b' }))
    types.contribute(things.type('ring-b', { extends: 'ring-a' }))
    expect(types.specificFirst(T1).map(type => type.name)).toEqual([
      'z-leaf',
      'a-middle',
      'ring-a',
      'ring-b',
      'base',
    ])
  })

  it('two different types of one name are none, whoever came first; withdrawing one, the other stands at once', () => {
    const things = fakeWorld()
    const types = createManagementTypes()
    const first = types.contribute(things.type('base'))
    const second = things.type('base')
    types.contribute(second)
    types.contribute(things.type('leaf', { extends: 'base' }))
    expect(types.named('base', T1)).toBeNull()
    expect(types.specificFirst(T2).map(type => type.name)).toEqual(['leaf'])
    first.release()
    expect(types.named('base', T1)).toBe(second)
    expect(types.specificFirst(T2).map(type => type.name)).toEqual(['leaf', 'base'])
  })

  it('one type contributed twice is one type, there until both are withdrawn', () => {
    const things = fakeWorld()
    const types = createManagementTypes()
    const base = things.type('base')
    const first = types.contribute(base)
    const second = types.contribute(base)
    expect(types.specificFirst(T1)).toEqual([base])
    first.release()
    expect(types.named('base', T1)).toBe(base)
    second.release()
    expect(types.named('base', T1)).toBeNull()
  })

  it('releasing withdraws that contribution and no other', () => {
    const things = fakeWorld()
    const types = createManagementTypes()
    const base = types.contribute(things.type('base'))
    types.contribute(things.type('other'))
    base.release()
    base.release()
    expect(types.named('base', T1)).toBeNull()
    expect(types.specificFirst(T1).map(type => type.name)).toEqual(['other'])
    const again = things.type('base')
    types.contribute(again)
    base.release()
    expect(types.named('base', T1)).toBe(again)
  })

  it('a type that extends itself, or a type that is not there, still has an order', () => {
    const things = fakeWorld()
    const types = createManagementTypes()
    types.contribute(things.type('loop', { extends: 'loop' }))
    types.contribute(things.type('orphan', { extends: 'missing' }))
    expect(types.specificFirst(T1).map(type => type.name)).toEqual(['orphan', 'loop'])
  })
})
