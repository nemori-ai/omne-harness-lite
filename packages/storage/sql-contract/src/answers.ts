import { commitRejectionNature, readUnavailableNature, type RejectionNature } from './rejection.ts'
import type {
  CommitReceiptV2,
  CommitRejectReason,
  CommitResultV2,
  JsonValue,
  ReadResult,
} from './types.ts'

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

/** The reply of a commit whose one participant did its work, or why there is none; `lasting`: it would be refused again. */
export type SoleReply =
  | Readonly<{ kind: 'replied'; response: JsonValue }>
  | Readonly<{ kind: 'not-done'; lasting: boolean; said: string }>
  | Readonly<{ kind: 'unknown'; said: string }>

export function soleReply(result: CommitResultV2): SoleReply {
  const answer = commitAnswer(result)
  switch (answer.kind) {
    case 'unknown':
      return answer
    case 'not-done':
      return { kind: 'not-done', lasting: answer.nature === 'definite', said: answer.said }
    case 'settled': {
      const { receipt } = answer
      if (receipt.kind === 'committed')
        return { kind: 'replied', response: receipt.responses[0].reply.response }
      const stop = receipt.responses.at(-1)?.reply
      const why = stop?.kind === 'failed' ? stop.category : (stop?.kind ?? 'no reply')
      return { kind: 'not-done', lasting: false, said: `rolled back: ${why}` }
    }
  }
}

/** Why a read gave nothing: not that there is nothing. */
export type NotRead = Readonly<{ kind: 'not-read'; nature: RejectionNature; said: string }>

export function readAnswer(result: ReadResult): Extract<ReadResult, { kind: 'read' }> | NotRead {
  switch (result.kind) {
    case 'read':
      return result
    case 'cancelled':
      return { kind: 'not-read', nature: 'temporary', said: result.kind }
    case 'unavailable':
      return {
        kind: 'not-read',
        nature: readUnavailableNature(result.reason),
        said: result.diagnostic ?? result.reason,
      }
  }
}
