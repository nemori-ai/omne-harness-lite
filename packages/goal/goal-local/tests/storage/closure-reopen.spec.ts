// @module-tag slow
// Opens real SQLite storage twice on one directory.
import { describe, expect, it } from 'vitest'
import { conformanceGoal } from '@omne-harness/goal/testing'
import { openSqlWorld, temporaryRoot } from './world.ts'

const TENANT = 'tenant-closure'

describe('a closure owed when the process ends', () => {
  it('is still owed when the storage is opened again', async () => {
    const root = temporaryRoot()
    const live = conformanceGoal()
    const { attendance, generation, revision, rounds } = live.state
    const state = { status: 'settled', attendance, generation, revision, rounds } as const
    const closed = {
      ...live,
      state: { ...state, outcome: { kind: 'achieved' } } as const,
      closure: { at: '2026-12-01T00:00:00.000Z' },
    }
    const first = await openSqlWorld({ root })
    await first.bind(TENANT)
    await first.store.commit(TENANT, { session: live.session, expected: 0, next: live })
    await first.store.commit(TENANT, { session: live.session, expected: 1, next: closed })
    await first.close()
    const again = await openSqlWorld({ root })
    await again.bind(TENANT)
    const owing = await again.store.owing(TENANT)
    await again.close()
    expect(owing).toEqual({ kind: 'read', value: [{ ...closed, version: 2 }] })
  })
})
