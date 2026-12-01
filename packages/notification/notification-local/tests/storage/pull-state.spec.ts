// @module-tag slow
// Opens a real SQLite storage, closes it and opens it again on the same directory.
import { expect, it } from 'vitest'
import {
  instantSchema,
  sourceNameSchema,
  type PullState,
} from '@omne-harness/notification-contract'
import { T1 } from '../fixture.ts'
import { openSqlWorld, temporaryRoot } from './world.ts'

it('keeps the pull state of a source across a reopen of the storage', async () => {
  const root = temporaryRoot()
  const state: PullState = {
    source: sourceNameSchema.parse('notes.feed'),
    cursor: 'c-3',
    failures: 5,
    nextAt: instantSchema.parse('2026-12-01T07:00:00.000Z'),
    downSince: instantSchema.parse('2026-12-01T06:00:00.000Z'),
  }
  const first = await openSqlWorld({ root })
  try {
    await first.bind(T1)
    expect(await first.store.setPullState(T1, { state })).toEqual({
      kind: 'committed',
      value: null,
    })
  } finally {
    await first.close()
  }
  const again = await openSqlWorld({ root })
  try {
    expect(await again.store.pullStates(T1)).toEqual({ kind: 'read', value: [state] })
  } finally {
    await again.close()
  }
})
