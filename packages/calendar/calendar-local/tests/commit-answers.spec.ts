import { describe, expect, it } from 'vitest'
import { requestIsRefused } from '@omne-harness/sql-contract'
import {
  COMMIT_REJECT_REASONS,
  refusedCommit,
  unknownCommit,
} from '@omne-harness/sql-contract/testing'
import { acknowledgementResult, commitResult } from '../src/storage/results.ts'
import { openWorld, run } from './supply-storage/world.ts'

const identity = {
  scope: { kind: 'system' },
  transactionDomain: 'd',
  operation: 'calendar.publish',
  protocolVersion: '2',
  operationKey: 'k',
} as const

// `invalid` ends a run for good, so neither a full queue nor a broken domain may come to it.
const reasonFor = (reason: (typeof COMMIT_REJECT_REASONS)[number]) =>
  requestIsRefused(reason) ? 'invalid' : 'providerUnavailable'

describe('a calendar write the storage did not take', () => {
  it.each(COMMIT_REJECT_REASONS)('%s: a publication and an acknowledgement say so', reason => {
    const refused = refusedCommit({ identity }, reason)
    expect(commitResult(refused, run().command as never)).toEqual({
      kind: 'rejected',
      reason: reasonFor(reason),
      message: `${reason}: said by the storage`,
    })
    expect(acknowledgementResult(refused, {} as never)).toEqual({
      kind: 'rejected',
      reason: reasonFor(reason),
    })
  })

  it('a lost reply is unknown', () => {
    const { command } = run()
    expect(commitResult(unknownCommit({ identity }), command as never)).toMatchObject({
      kind: 'unknown',
    })
    expect(acknowledgementResult(unknownCommit({ identity }), {} as never)).toEqual({
      kind: 'unknown',
    })
  })

  it('the supply journal keeps the two apart, with the words of the storage', async () => {
    let reason: (typeof COMMIT_REJECT_REASONS)[number] = 'queue_full'
    const world = await openWorld(undefined, storage => ({
      ...storage,
      commit: async input => refusedCommit(input, reason),
    }))
    try {
      expect(await world.journal.prepareRun(run())).toEqual({
        kind: 'unavailable',
        reason: 'queue_full: said by the storage',
      })
      reason = 'command_limit'
      expect(await world.journal.prepareRun(run())).toEqual({
        kind: 'conflict',
        reason: 'command_limit: said by the storage',
      })
    } finally {
      await world.close()
    }
  })
})
