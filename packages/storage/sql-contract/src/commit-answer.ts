import { commitRejectionNature, type RejectionNature } from './rejection.ts'
import type { CommitReceiptV2, CommitRejectReason, CommitResultV2 } from './types.ts'

/** Nothing was written. `temporary`: the same identity may be sent again; `definite`: it would be refused again. */
export type NotDone = Readonly<{
  kind: 'not-done'
  nature: RejectionNature
  reason: CommitRejectReason | 'identity_conflict'
  /** The storage's own words, for a diagnostic: which limit was passed, and by how much. */
  said: string
}>

/** What a commit comes to for the caller: the operation has its end, was never done, or nobody knows. */
export type CommitAnswer =
  | Readonly<{ kind: 'settled'; receipt: CommitReceiptV2 }>
  | NotDone
  | Readonly<{ kind: 'unknown'; said: string }>

export function commitAnswer(result: CommitResultV2): CommitAnswer {
  switch (result.kind) {
    case 'committed':
    case 'rolled_back':
      return { kind: 'settled', receipt: result }
    case 'unknown':
      return { kind: 'unknown', said: result.diagnostic ?? 'unknown' }
    case 'identity_conflict':
      return { kind: 'not-done', nature: 'definite', reason: result.kind, said: result.kind }
    case 'rejected_before_accept':
      return {
        kind: 'not-done',
        nature: commitRejectionNature(result.reason),
        reason: result.reason,
        said: result.diagnostic ?? result.reason,
      }
  }
}
