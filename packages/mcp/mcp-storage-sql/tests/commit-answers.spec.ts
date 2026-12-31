import { expect, it } from 'vitest'
import type { CommitRequestV2, SqlStorage } from '@omne-harness/sql-contract'
import { UNWRITTEN_COMMITS } from '@omne-harness/sql-contract/testing'
import { createSqlContinuationRecords, createSqlHoldingRows } from '@omne-harness/mcp-storage-sql'
import { tenantOf } from './world.ts'

it.each(UNWRITTEN_COMMITS)(
  'a write $name leaves the ports unavailable, and the reason is told once',
  async ({ answer, known, lasting, said }) => {
    const told: string[] = []
    const options = {
      storage: { commit: async (request: CommitRequestV2) => answer(request) } as SqlStorage,
      bind: async () => ({
        transactionDomain: 'd',
        combinationVersion: 'c/1',
        manifestDigest: 'm',
      }),
      warn: (message: string) => void told.push(message),
    }
    const tenant = tenantOf('s')
    expect(await createSqlHoldingRows(options).forget(tenant, 'h' as never)).toEqual({
      failure: 'unavailable',
    })
    expect(told).toHaveLength(1)
    expect(told[0]).toContain(said)
    expect(told[0]?.includes('no known result')).toBe(!known)
    expect(told[0]?.includes('would not be the next time')).toBe(lasting)
    const mark = { tenant, invocation: 'i', checkpoint: 'c' } as never
    expect(await createSqlContinuationRecords(options).mark(mark)).toEqual({
      failure: 'unavailable',
    })
  },
)
