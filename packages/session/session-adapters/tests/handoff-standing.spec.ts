import type {
  Relation,
  RunId,
  SessionFrozen,
  SessionId,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { creation } from '@omne-harness/session-contract/testing'
import { describe, expect, it } from 'vitest'
import { handoffStanding } from '../src/cordis/handoff-standing.ts'
import { evidence } from './fixtures/journal-facts.ts'

const SESSION = 'a'.repeat(64) as SessionId
type Asked = NonNullable<Parameters<typeof handoffStanding>[0]>
const active: Asked = {
  session: SESSION,
  lifecycle: 'active',
  frozen: null,
  run: { kind: 'none' },
  relation: { kind: 'main' },
  creation: creation(),
}
const runOf = (initial: readonly string[]) =>
  ({ kind: 'active', run: 'run-1', initial }) as unknown as WorkSnapshot['run']
const offered = (more: Partial<Asked>, openWork = 0) =>
  handoffStanding({ ...active, ...more }, SESSION, openWork).canHandoff

describe('what a compaction may know of its session', () => {
  it('names the session as the archive and lets a main one with no open work go on in the next', () => {
    expect(handoffStanding(active, SESSION, 0)).toEqual({ archive: SESSION, canHandoff: true })
  })

  it('lets a session that another agent handed its work to go on in the next as well', () => {
    const relation: Relation = { kind: 'handoff', origin: SESSION, basis: evidence('dispatch') }
    expect(offered({ relation })).toBe(true)
  })

  it('offers none to a child, to one created to keep its work, and to one that is asked once', () => {
    const relation: Relation = { kind: 'child', parent: SESSION, basis: evidence('child') }
    expect(offered({ relation })).toBe(false)
    expect(offered({ creation: creation({ noHandoff: true }) })).toBe(false)
    expect(offered({ creation: creation({ once: true }) })).toBe(false)
  })

  it('offers none while the session is unknown, not active or frozen, or work of it is open', () => {
    expect(handoffStanding(null, SESSION, 0)).toEqual({ archive: SESSION, canHandoff: false })
    expect(offered({ lifecycle: 'dormant' })).toBe(false)
    const frozen: SessionFrozen = {
      cause: 'tool-shape-lost',
      capability: 'Files',
      evidence: evidence('frozen'),
      commit: evidence('frozen-commit'),
    }
    expect(offered({ frozen })).toBe(false)
    expect(offered({}, 1)).toBe(false)
  })

  it('offers none to a Run that saved a handoff already', () => {
    const run = runOf(['input-1'])
    expect(offered({ run })).toBe(true)
    const baton = { text: 'baton', archive: SESSION, diagnostic: 'sensor' }
    expect(offered({ run, handedOff: { run: 'run-1' as RunId, baton } })).toBe(false)
  })
})
