import { describe, expect, it } from 'vitest'
import { commitAnswer, readAnswer, soleReply } from '../src/index.ts'
import type { CommitResultV2, SqlIdentity } from '../src/index.ts'
import { UNWRITTEN_COMMITS, unavailableRead } from '../src/testing/index.ts'

const identity: SqlIdentity = {
  scope: { kind: 'system' },
  transactionDomain: 'domain',
  operation: 'op',
  protocolVersion: '2',
  operationKey: 'key',
}
const receipt = { identity, inputDigest: 'i', combinationVersion: '1', manifestDigest: 'm' }
const committed = {
  ...receipt,
  kind: 'committed',
  responses: [
    { participant: 'p', protocol: '1', reply: { kind: 'participated', response: 'done' } },
  ],
} as const
const rolledBack = {
  ...receipt,
  kind: 'rolled_back',
  responses: [{ participant: 'p', protocol: '1', reply: { kind: 'conflict', basis: 'taken' } }],
} as const

const refused = (
  reason: Extract<CommitResultV2, { kind: 'rejected_before_accept' }>['reason'],
  diagnostic: string | null,
) => commitAnswer({ kind: 'rejected_before_accept', identity, reason, diagnostic } as never)

describe('commitAnswer', () => {
  it.each([committed, rolledBack])('a $kind receipt is settled, and is handed on', stood => {
    const result = { ...stood, recalled: false }
    expect(commitAnswer(result)).toEqual({ kind: 'settled', receipt: result })
  })

  it('not knowing stays not knowing, with the words of the storage', () => {
    expect(commitAnswer({ kind: 'unknown', identity, diagnostic: 'reply_wait_expired' })).toEqual({
      kind: 'unknown',
      said: 'reply_wait_expired',
    })
    expect(commitAnswer({ kind: 'unknown', identity, diagnostic: null })).toEqual({
      kind: 'unknown',
      said: 'unknown',
    })
  })

  it('a refusal the state of the storage gave was not done, and may be done later', () => {
    expect(refused('queue_full', 'queue_full')).toEqual({
      kind: 'not-done',
      nature: 'temporary',
      reason: 'queue_full',
      said: 'queue_full',
    })
  })

  it('a refusal the request gave was not done, never will be, and says what it ran into', () => {
    const said = 'command_limit: maxCommandBytes 2 > 1 (participant p)'
    expect(refused('command_limit', said)).toEqual({
      kind: 'not-done',
      nature: 'definite',
      reason: 'command_limit',
      said,
    })
    expect(refused('command_limit', null)).toMatchObject({ said: 'command_limit' })
  })

  it('an identity another input holds was not done, and never will be under it', () => {
    expect(commitAnswer({ kind: 'identity_conflict', identity, existing: committed })).toEqual({
      kind: 'not-done',
      nature: 'definite',
      reason: 'identity_conflict',
      said: 'identity_conflict',
    })
  })
})

describe('readAnswer', () => {
  const requestKey = 'r'

  it('hands on what was read, an empty answer included', () => {
    const read = { kind: 'read', requestKey, output: null } as const
    expect(readAnswer(read)).toEqual(read)
  })

  it.each([
    [{ kind: 'cancelled', requestKey }, 'temporary', 'cancelled'],
    [
      unavailableRead({ requestKey }, 'queue_timeout', 'waited 1000 ms'),
      'temporary',
      'waited 1000 ms',
    ],
    [unavailableRead({ requestKey }, 'read_limit', null as never), 'definite', 'read_limit'],
  ] as const)(
    'a read that gave nothing says why, and whether it may give later: %o',
    (result, nature, said) => {
      expect(readAnswer(result)).toEqual({ kind: 'not-read', nature, said })
    },
  )
})

describe('soleReply', () => {
  it('hands on the reply of the one participant of a commit that stood', () => {
    expect(soleReply({ ...committed, recalled: false })).toEqual({
      kind: 'replied',
      response: 'done',
    })
  })

  it.each(UNWRITTEN_COMMITS)('a commit $name', ({ answer, known, lasting, said }) => {
    const request = { identity, combinationVersion: '1', manifestDigest: 'm', commands: [] }
    expect(soleReply(answer(request as never))).toEqual(
      known ? { kind: 'not-done', lasting, said } : { kind: 'unknown', said },
    )
  })
})
