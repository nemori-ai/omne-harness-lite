import { describe, expect, it } from 'vitest'
import { continuesFrom, type Relation } from '@omne-harness/session-contract'
import { sessionId } from '@omne-harness/session-contract/testing'

const id = sessionId
const basis = { owner: 'o', record: 'r', revision: '1', digest: 'd' }
const handoff = (origin: string, chain?: readonly string[]): Relation => ({
  kind: 'handoff',
  origin: id(origin),
  basis,
  ...(chain === undefined ? {} : { chain: chain.map(id) }),
})

describe('whether a session continues another by continuity handoffs', () => {
  it('the successor continues its origin, and every session before it in the chain', () => {
    expect(continuesFrom(handoff('s1'), id('s1'))).toBe(true)
    const third = handoff('s2', ['s1', 's2'])
    expect(continuesFrom(third, id('s2'))).toBe(true)
    expect(continuesFrom(third, id('s1'))).toBe(true)
  })

  it('a session outside the chain is not continued', () => {
    expect(continuesFrom(handoff('s2', ['s1', 's2']), id('other'))).toBe(false)
  })

  it('a main session, a child, and a session with no relation continue nothing', () => {
    expect(continuesFrom({ kind: 'main' }, id('s1'))).toBe(false)
    expect(continuesFrom({ kind: 'child', parent: id('s1'), basis }, id('s1'))).toBe(false)
    expect(continuesFrom(undefined, id('s1'))).toBe(false)
  })
})
