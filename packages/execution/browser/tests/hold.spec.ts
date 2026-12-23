import { describe, expect, it } from 'vitest'
import type { TabHold } from '@omne-harness/browser-contract'
import { AGENT_HOLD, givenBackHold, givenHold, personHiddenHold } from '../src/hold.ts'

describe('the pure hold transitions', () => {
  it('moves an agent-held tab to the person and reports the move', () => {
    expect(givenHold(AGENT_HOLD, 't1')).toEqual({
      kind: 'moved',
      hold: { holder: 'person', window: 'hidden', why: 'card', token: 't1' },
    })
  })

  it('leaves an agent-held tab unchanged when the person hides it', () => {
    expect(personHiddenHold(AGENT_HOLD)).toEqual({ holder: 'agent' })
  })

  it('returns an agent-held tab as returned and unused', () => {
    expect(givenBackHold(AGENT_HOLD, null)).toEqual({
      kind: 'returned',
      hold: { holder: 'agent' },
      hide: false,
      used: false,
    })
  })

  it('returns a person-held tab as returned and used, reporting the hidden window', () => {
    const held: TabHold = { holder: 'person', window: 'hidden', why: 'card', token: 't1' }
    expect(givenBackHold(held, { token: 't1', waits: 'no' })).toEqual({
      kind: 'returned',
      hold: { holder: 'agent' },
      hide: false,
      used: true,
    })
  })
})
