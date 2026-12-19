import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { landedSessionCommand, type JournalCombination } from '../src/journal-commit.ts'

const domain: DomainRef = {
  scope: { kind: 'tenant', tenant: 'tenant-a' },
  transactionDomain: 'session-domain',
}

function storage(standing: string, lookup: () => Promise<unknown>) {
  const looked: string[] = []
  const fake = {
    query: () => Promise.resolve({ kind: standing }),
    commit: ({ identity }: { identity: { operation: string } }) => {
      looked.push(identity.operation)
      return lookup()
    },
  }
  return { storage: fake as unknown as SqlStorage, looked }
}

const landed = (store: SqlStorage) =>
  landedSessionCommand({
    storage: store,
    domain,
    combination: {} as JournalCombination,
    tenant: 'tenant-a',
    session: 'session-a',
    operation: 'remind',
    generations: new Map(),
  })

describe('whether a Session command sent with no receipt landed', () => {
  it('does not know while an attempt of it has not settled, and does not look in the Session table', async () => {
    const store = storage('unknown', () => Promise.reject(new Error('not to be asked')))
    expect(await landed(store.storage)).toBe('unknown')
    expect(store.looked).toEqual([])
  })

  it('does not know when the look in the Session table fails or its answer is lost', async () => {
    const failed = storage('settled', () => Promise.reject(new Error('the storage went away')))
    expect(await landed(failed.storage)).toBe('unknown')
    expect(failed.looked).toEqual(['session.lookup'])
    const lost = storage('settled', () => Promise.resolve({ kind: 'unknown', diagnostic: 'lost' }))
    expect(await landed(lost.storage)).toBe('unknown')
  })
})
