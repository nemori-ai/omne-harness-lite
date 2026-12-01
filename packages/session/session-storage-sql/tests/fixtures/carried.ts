import type { CommitResultV2 } from '@omne-harness/sql-contract'

export function withoutCarried(result: CommitResultV2): CommitResultV2 {
  if (result.kind !== 'committed') return result
  const responses = result.responses.map(response => {
    const reply = response.reply as { kind: string; response?: { work?: { carried?: unknown } } }
    const work = reply.kind === 'participated' ? reply.response?.work : undefined
    if (work?.carried === undefined) return response
    const { carried: _carried, ...rest } = work
    return {
      ...response,
      reply: { ...reply, response: { ...reply.response, work: rest } },
    } as typeof response
  })
  return { ...result, responses: responses as unknown as typeof result.responses }
}
