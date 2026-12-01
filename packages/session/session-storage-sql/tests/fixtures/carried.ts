import type { CommitResultV2, ReceiptV2 } from '@omne-harness/sql-contract'

export function withoutCarried<T extends CommitResultV2 | ReceiptV2>(result: T): T {
  if (result.kind !== 'committed') return result
  const responses = result.responses.map(response =>
    response.reply.kind === 'participated' && response.reply.carried !== undefined
      ? { ...response, reply: { kind: 'participated', response: response.reply.response } }
      : response,
  )
  return { ...result, responses } as unknown as T
}
