import { decisionAnswersOf, type ResultPart, type Settlement } from '@omne-harness/model-contract'

/** What a call gave as text: the reply of a chat, the answers of a decide as JSON. Undefined: it cannot be read. */
export function contentOf(purpose: string, parts: readonly ResultPart[]): string | undefined {
  if (purpose !== 'decide')
    return parts
      .flatMap(part => {
        if (part.kind === 'sealed') return part.block.kind === 'text' ? [part.block.text] : []
        return part.content === 'text' ? [part.value] : []
      })
      .join('\n')
  const answers = decisionAnswersOf(parts)
  return answers === null ? undefined : JSON.stringify(answers)
}

/** The text a session reads when a Models call stopped waiting before its Model call ended. */
export function lateText(
  toolCall: string,
  purpose: string,
  settlement: Settlement,
  content: string | undefined,
): string {
  const head = `The Models ${purpose} of call ${toolCall} ended after the call stopped waiting for it`
  const { termination } = settlement
  if (termination.kind === 'failed')
    return `${head}: it failed (${termination.fault.cause}: ${termination.fault.diagnostic}).`
  if (termination.kind === 'interrupted') return `${head}: it was stopped before it finished.`
  return content === undefined
    ? `${head}: it finished, and what it gave cannot be read.`
    : `${head}. What it gave:\n${content}`
}
