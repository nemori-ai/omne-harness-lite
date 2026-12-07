import type { ContentBlock } from '@omne-harness/content-block'
import {
  decisionAnswersOf,
  namedCallProducts,
  namedCallReply,
  type DispatchRecord,
  type ResultPart,
  type Settlement,
} from '@omne-harness/model-contract'

type Account = Pick<NonNullable<DispatchRecord['account']>, 'usage' | 'cost'>

/** The products of a generation as blocks only the person sees: the model reads them in the text. */
export function shownProducts(parts: readonly ResultPart[]): ContentBlock[] {
  return parts.flatMap(part =>
    part.kind === 'sealed' && 'ref' in part.block
      ? [{ ...part.block, visibility: { toHuman: true, toModel: false } }]
      : [],
  )
}

/** What a generation gave, with the account of its dispatch when it is known. */
export function generationContent(parts: readonly ResultPart[], account: Account | null): string {
  const accounted = account === null ? {} : { usage: account.usage, cost: account.cost }
  return JSON.stringify({ products: namedCallProducts(parts), ...accounted })
}

/** What a call gave as text: the reply of a chat, the answers of a decide as JSON, the products of a
 * generate as JSON. Undefined: it cannot be read. */
export function contentOf(purpose: string, parts: readonly ResultPart[]): string | undefined {
  if (purpose === 'generate') return generationContent(parts, null)
  if (purpose !== 'decide') return namedCallReply(parts)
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
