import {
  compactionInputId,
  type EntryId,
  type Relation,
  type RunId,
  type SessionFrozen,
  type SessionId,
  type SessionOperationId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { creation } from '@omne-harness/session-contract/testing'
import { describe, expect, it } from 'vitest'
import { atLimit, handoffStanding, type AtLimit } from '../src/cordis/handoff-standing.ts'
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
  pending: [],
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

describe('the limit of the handoffs of a work thread', () => {
  const access = { tenant: 'tenant' as never, session: SESSION, principal: 'reader' }
  const session = (ordinal: number, more: Partial<Asked> = {}): Asked => ({
    ...active,
    ...more,
    ...(ordinal === 1 ? {} : { segment: { ordinal, from: '9' as EntryId } }),
  })
  const STANDS: Readonly<Record<string, boolean | null | undefined>> = {
    lifted: true,
    held: false,
    unreadable: null,
    broken: undefined,
  }

  it('is spent once the work was handed on so often, whatever that number is, unless it was lifted', async () => {
    for (const most of [1, 2, 5, 9])
      for (let ordinal = 1; ordinal <= most + 3; ordinal += 1)
        for (const [name, answer] of Object.entries(STANDS)) {
          const snapshot = session(ordinal)
          let asked = 0
          const lifted = async (_: unknown, work: unknown) => {
            asked += 1
            expect(work).toBe(snapshot)
            if (answer === undefined) throw new Error('the settings cannot be read')
            return answer
          }
          const past = ordinal > most
          const kind = !past || answer === true ? 'free' : answer === false ? 'spent' : 'unread'
          const at = await atLimit(snapshot, access, { most, lifted })
          expect([most, ordinal, name, at.kind]).toEqual([most, ordinal, name, kind])
          expect(asked).toBe(past ? 1 : 0)
          if (at.kind === 'spent') expect(at.most).toBe(most)
        }
  })

  it('is not known past the first session while nobody tells it', async () => {
    expect(await atLimit(session(1), access, null)).toEqual({ kind: 'free' })
    expect(await atLimit(session(2), access, null)).toEqual({ kind: 'unread' })
  })

  it('ends the work only where it is spent and nothing of it is awaited; unread, it only keeps the work here', () => {
    const told = (at: AtLimit, openWork: number) => {
      const { archive: _, ...standing } = handoffStanding(session(6), SESSION, openWork, at)
      return standing
    }
    const spent = { kind: 'spent', most: 5 } as const
    expect(told({ kind: 'free' }, 0)).toEqual({ canHandoff: true })
    expect(told(spent, 0)).toEqual({ canHandoff: false, handoffsSpent: true })
    expect(told(spent, 1)).toEqual({ canHandoff: false })
    expect(told({ kind: 'unread' }, 0)).toEqual({ canHandoff: false })
  })

  it('stays spent once the work ended for it, whatever is awaited, until it is lifted', () => {
    const ended = session(6, { outOfHandoffs: true })
    const told = (at: AtLimit) => handoffStanding(ended, SESSION, 3, at).handoffsSpent ?? false
    expect(told({ kind: 'spent', most: 5 })).toBe(true)
    expect(told({ kind: 'free' })).toBe(false)
    expect(told({ kind: 'unread' })).toBe(false)
  })

  it('does not wait for the very compaction that asks', () => {
    const spent = { kind: 'spent', most: 5 } as const
    const compactionRequest = 'op-compact' as SessionOperationId
    const own = compactionInputId(SESSION, compactionRequest)
    const told = (more: Partial<Asked>, openWork: number) =>
      handoffStanding(session(6, more), SESSION, openWork, spent).handoffsSpent ?? false
    for (const held of [{ pending: [own] }, { taken: [own] }]) {
      expect(told({ compactionRequest, ...held }, 1)).toBe(true)
      expect(told({ compactionRequest, ...held }, 2)).toBe(false)
      expect(told(held, 1)).toBe(false)
    }
    expect(told({ compactionRequest }, 0)).toBe(true)
    expect(told({ compactionRequest }, 1)).toBe(false)
  })

  it('is no reason for a session that hands off never', async () => {
    const relation: Relation = { kind: 'child', parent: SESSION, basis: evidence('child') }
    const limit = { most: 5, lifted: async () => false }
    expect(await atLimit(session(9, { relation }), access, limit)).toEqual({ kind: 'free' })
  })
})
