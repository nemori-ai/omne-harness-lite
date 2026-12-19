import type { Relation, SessionFrozen, SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { handoffStanding } from '../src/cordis/handoff-standing.ts'
import { evidence } from './fixtures/journal-facts.ts'

const SESSION = 'a'.repeat(64) as SessionId
const active = { lifecycle: 'active', frozen: null } as const

describe('what a compaction may know of where its history came from', () => {
  it('lets an active main session with no open work hand off, naming itself as the archive', () => {
    expect(handoffStanding({ ...active, relation: { kind: 'main' } }, SESSION, 0)).toEqual({
      archive: SESSION,
      originChain: [],
      canHandoff: true,
    })
  })

  it('carries the chain of a session that was handed off to, its last sixteen at most', () => {
    const chain = Array.from({ length: 20 }, (_, at) => String(at).padStart(64, '0') as SessionId)
    const origin = chain[19]!
    const relation: Relation = { kind: 'handoff', origin, basis: evidence('handoff'), chain }
    expect(handoffStanding({ ...active, relation }, SESSION, 0).originChain).toEqual(chain.slice(4))
    const first: Relation = { kind: 'handoff', origin: chain[0]!, basis: evidence('handoff') }
    expect(handoffStanding({ ...active, relation: first }, SESSION, 0).originChain).toEqual([
      chain[0],
    ])
  })

  it('never hands off a child, an unknown, a session that is not active or frozen, or open work', () => {
    const child: Relation = { kind: 'child', parent: SESSION, basis: evidence('child') }
    expect(handoffStanding({ ...active, relation: child }, SESSION, 0).canHandoff).toBe(false)
    expect(handoffStanding(null, SESSION, 0)).toEqual({
      archive: SESSION,
      originChain: [],
      canHandoff: false,
    })
    expect(handoffStanding({ ...active, lifecycle: 'dormant' }, SESSION, 0).canHandoff).toBe(false)
    const frozen: SessionFrozen = {
      cause: 'tool-shape-lost',
      capability: 'Files',
      evidence: evidence('frozen'),
      commit: evidence('frozen-commit'),
    }
    expect(handoffStanding({ ...active, frozen }, SESSION, 0).canHandoff).toBe(false)
    expect(handoffStanding(active, SESSION, 1).canHandoff).toBe(false)
  })
})
