import {
  commitAnswer,
  type CommitRequestV2,
  type CommittedV2,
  type SqlStorage,
} from '@omne-harness/sql-contract'

/** The receipt of a capture, which writes nothing. Why there is none goes to the log: its caller answers no more than unavailable, and asks again. */
export async function capturedBy(
  storage: Pick<SqlStorage, 'commit'>,
  request: CommitRequestV2,
  warn?: (message: string) => void,
): Promise<CommittedV2 | undefined> {
  const answer = commitAnswer(await storage.commit(request))
  if (answer.kind === 'settled' && answer.receipt.kind === 'committed') return answer.receipt
  const why =
    answer.kind === 'settled'
      ? 'it was rolled back'
      : answer.kind === 'not-done' && answer.nature === 'definite'
        ? `${answer.said}, and asking again does not help`
        : answer.said
  warn?.(`${request.identity.operation} captured nothing: ${why}`)
  return undefined
}
