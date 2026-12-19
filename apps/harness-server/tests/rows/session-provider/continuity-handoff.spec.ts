import { describe, expect, it } from 'vitest'
import { SESSION_HANDOFF_SOURCE_DECLARATION } from '../../../src/rows/session-provider/continuity-handoff.ts'

describe('SESSION_HANDOFF_SOURCE_DECLARATION', () => {
  it('uses wake as-requested so forwarded silent inputs stay silent in the successor', () => {
    expect(SESSION_HANDOFF_SOURCE_DECLARATION.wake).toBe('as-requested')
  })
})
