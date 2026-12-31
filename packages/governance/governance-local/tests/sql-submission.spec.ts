import { expect, it } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { UNWRITTEN_COMMITS } from '@omne-harness/sql-contract/testing'
import { submitSql } from '../src/sql-submission.ts'

const request = {
  identity: {
    scope: { kind: 'tenant', tenant: 't' },
    transactionDomain: 'tenant/governance',
    operation: 'governance.accept',
    protocolVersion: '2',
    operationKey: 'k',
  },
  combinationVersion: 'c/1',
  manifestDigest: 'm',
  commands: [{ participant: 'p', facts: {} }],
} as const

it.each(UNWRITTEN_COMMITS.filter(({ name }) => !name.startsWith('rolled back')))(
  'a submission $name is told apart, with the words of the storage',
  async ({ answer, known, lasting, said }) => {
    const storage = {
      commit: async () => answer(request),
      query: async () => ({ kind: 'unknown', identity: request.identity, diagnostic: null }),
    } as unknown as SqlStorage
    expect(await submitSql(storage, request)).toEqual(
      known
        ? { kind: 'unavailable', owner: 'sql-coordination', said, lasting }
        : { kind: 'unknown', identity: request.identity },
    )
  },
)
