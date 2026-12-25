import type {
  Relation,
  SessionFrozen,
  SessionId,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { creation, memoryAccess } from '@omne-harness/session-contract/testing'
import { describe, expect, it } from 'vitest'
import { handoffOffered, handoffStanding } from '../src/cordis/handoff-standing.ts'
import { evidence } from './fixtures/journal-facts.ts'

const SESSION = 'a'.repeat(64) as SessionId
const active = {
  lifecycle: 'active',
  frozen: null,
  creation: creation(),
} as const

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

  it('never hands off a session that another one continues, or one created to keep its work', () => {
    const relation: Relation = { kind: 'main' }
    const continuedBy = 'b'.repeat(64) as SessionId
    expect(handoffStanding({ ...active, relation, continuedBy }, SESSION, 0).canHandoff).toBe(false)
    const keeping = { ...active, relation, creation: creation({ noHandoff: true }) }
    expect(handoffStanding(keeping, SESSION, 0).canHandoff).toBe(false)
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

describe('a handoff that is offered to a compaction', () => {
  const { tenant } = memoryAccess('system')
  const origin = { ...active, relation: { kind: 'main' } } as unknown as WorkSnapshot
  const offered = async (admitted: Parameters<typeof handoffOffered>[3], of = origin) =>
    (await handoffOffered(of, { tenant, session: SESSION }, 0, admitted)).canHandoff

  it('is one whose next session can be created now; else the compaction ends in this session', async () => {
    expect(await offered(async () => true)).toBe(true)
    expect(await offered(async () => false)).toBe(false)
    expect(await offered(() => Promise.reject(new Error('not now')))).toBe(false)
    expect(await offered(undefined)).toBe(false)
  })

  it('is not asked about for a session that would not hand its work on', async () => {
    const asked: unknown[] = []
    const ask = async (_tenant: unknown, at: WorkSnapshot) => asked.push(at) > 0
    expect(await offered(ask, { ...origin, lifecycle: 'archived' })).toBe(false)
    expect(asked).toEqual([])
  })
})
