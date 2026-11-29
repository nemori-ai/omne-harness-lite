import type { CommittedV2, RolledBackV2 } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { heardJournal, type JournalCommitResult } from '../src/journal-commit.ts'

describe('what the view of the work hears of a commit of the journal', () => {
  const receipt = { kind: 'committed', responses: [] } as unknown as CommittedV2
  const rolledBack = { kind: 'rolled_back', responses: [] } as unknown as RolledBackV2

  it.each<[string, JournalCommitResult, string]>([
    ['rolled back', { kind: 'rolled-back', receipt: rolledBack }, 'not-applied'],
    ['the storage could not take', { kind: 'unavailable', diagnostic: 'closing' }, 'not-applied'],
    [
      'the storage refused',
      { kind: 'refused', reason: 'command_limit', said: 'too large', diagnostic: 'too large' },
      'not-applied',
    ],
    ['of unknown outcome', { kind: 'unknown', diagnostic: 'no reply', attempt: 1 }, 'unknown'],
  ])('a commit %s is heard as %s, and as nothing else', (_name, outcome, expected) => {
    expect(heardJournal(outcome, 3)).toEqual({ kind: expected })
  })

  it('a commit that applied is heard with its receipt, whether it was recalled, and the count it published', () => {
    const outcome: JournalCommitResult = { kind: 'committed', receipt, recalled: true }
    expect(heardJournal(outcome, 3)).toEqual({
      kind: 'applied',
      receipt,
      recalled: true,
      journal: { published: '3' },
    })
    expect(heardJournal({ ...outcome, recalled: false }, 0)).toMatchObject({
      recalled: false,
      journal: { published: '0' },
    })
    expect(heardJournal(outcome, null)).toMatchObject({ journal: { published: null } })
  })
})
