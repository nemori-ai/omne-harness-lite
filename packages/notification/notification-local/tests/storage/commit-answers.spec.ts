import { describe, expect, it } from 'vitest'
import type { CommitRequestV2, CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import { UNWRITTEN_COMMITS } from '@omne-harness/sql-contract/testing'
import { createSqlNotificationStore } from '../../src/storage/store.ts'

const BINDING = { transactionDomain: 'd', combinationVersion: 'c/1', manifestDigest: 'm' }

const over = (
  commit: (request: CommitRequestV2) => CommitResultV2,
  binding: typeof BINDING | null = BINDING,
) =>
  createSqlNotificationStore({
    storage: { commit: async (request: CommitRequestV2) => commit(request) } as SqlStorage,
    bind: async () => binding,
  })
const write = (store: ReturnType<typeof over>) => store.accept('t' as never, {} as never)

describe('a write that did not write', () => {
  it.each(UNWRITTEN_COMMITS)(
    '$name says whether that is known, why, and whether it would be refused again',
    async ({ answer, known, lasting, said }) => {
      expect(await write(over(answer))).toEqual(
        known ? { kind: 'rolled-back', said, lasting } : { kind: 'unknown' },
      )
    },
  )

  it('with no storage domain was not made, and may be once there is one', async () => {
    const never = () => {
      throw new Error('asked')
    }
    expect(await write(over(never, null))).toEqual({
      kind: 'rolled-back',
      said: expect.stringContaining('no storage domain'),
    })
  })
})
