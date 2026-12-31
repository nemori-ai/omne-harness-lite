import { expect, it } from 'vitest'
import {
  commitRejectionNature,
  type CommitRejectReason,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import {
  COMMIT_REJECT_REASONS,
  refusedCommit,
  unknownCommit,
} from '@omne-harness/sql-contract/testing'
import { createScheduleDispatchSqlStore } from '../../src/storage/index.ts'
import { context } from '../storage/data.ts'

const beat = {
  kind: 'beat',
  owner: context.owner,
  at: '2026-01-01T00:00:00.000Z',
  gapMs: 1000,
} as never

function store(commit: SqlStorage['commit'], participant = 'guard') {
  return createScheduleDispatchSqlStore({
    storage: { commit } as SqlStorage,
    scope: { kind: 'tenant', tenant: 't1' },
    owner: context.owner,
    transactionDomain: 'schedule',
    combinationVersion: 'c',
    manifestDigest: 'm',
    guards: { participant: 'guard', dispatch: () => ({ participant, facts: {} }) },
  })
}
const refused = (reason: CommitRejectReason) =>
  store(async request => refusedCommit(request, reason, `said of ${reason}`))

it.each(COMMIT_REJECT_REASONS)(
  'a dispatch commit refused for %s was not done, and says why and whether it may come again',
  async reason => {
    expect(await refused(reason).commit(beat)).toEqual({
      kind: 'unavailable',
      retryable: commitRejectionNature(reason) === 'temporary',
      reason: `said of ${reason}`,
    })
  },
)

it('a commit that was sent and did not answer is unknown', async () => {
  const lost = store(async request => unknownCommit(request))
  expect(await lost.commit(beat)).toEqual({ kind: 'unknown' })
  const thrown = store(() => Promise.reject(new Error('lost')))
  expect(await thrown.commit(beat)).toEqual({ kind: 'unknown' })
})

it('a command the store never sent was not done', async () => {
  let sent = 0
  const counted: SqlStorage['commit'] = () => Promise.reject(new Error(String((sent += 1))))
  expect(await store(counted, 'another').commit(beat)).toMatchObject({
    kind: 'unavailable',
    retryable: false,
  })
  expect(await store(counted).commit({ kind: 'beat' } as never)).toMatchObject({
    kind: 'unavailable',
    retryable: false,
  })
  expect(sent).toBe(0)
})
