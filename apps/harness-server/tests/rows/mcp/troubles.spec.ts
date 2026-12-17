import { describe, expect, it } from 'vitest'
import { heldTroubles } from '../../../src/rows/mcp/troubles.ts'

const TROUBLE = { source: 'mail', type: 'message', since: '2026-12-15T00:00:00Z', title: 'lost' }

describe('the troubles of the events of a tenant, as its holder told', () => {
  it('are what the holder answers, none included', () => {
    expect(heldTroubles({ kind: 'answered', answer: { items: [TROUBLE] } })).toEqual([TROUBLE])
    expect(heldTroubles({ kind: 'answered', answer: { items: [] } })).toEqual([])
  })

  it('are not known, never none, when the holder never looked or cannot be asked', () => {
    for (const asked of [
      { kind: 'absent' },
      { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
    ] as const)
      expect(heldTroubles(asked)).toBe(null)
  })
})
