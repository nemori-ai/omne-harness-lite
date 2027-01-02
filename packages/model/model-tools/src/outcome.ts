import type { ContentBlock } from '@omne-harness/content-block'
import {
  decisionAnswersOf,
  namedCallProducts,
  namedCallReply,
  type DispatchRecord,
  type ResultPart,
  type Settlement,
} from '@omne-harness/model-contract'
import { failureText } from './failing.ts'
import { isReading, keptReading, readingOf } from './reading.ts'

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
 * generate as JSON, the numbers of an embed or a rerank as JSON. Undefined: it cannot be read. */
export function contentOf(purpose: string, parts: readonly ResultPart[]): string | undefined {
  if (purpose === 'generate') return generationContent(parts, null)
  if (isReading(purpose)) return keptReading(purpose, parts)
  if (purpose !== 'decide') return namedCallReply(parts)
  const answers = decisionAnswersOf(parts)
  return answers === null ? undefined : JSON.stringify(answers)
}

/** The same for a reader: the numbers of an embed never enter a conversation. */
export function shownContentOf(purpose: string, parts: readonly ResultPart[]): string | undefined {
  const content = contentOf(purpose, parts)
  if (content === undefined || !isReading(purpose)) return content
  const read = readingOf(purpose, content)
  return read === undefined ? undefined : JSON.stringify(read.shown)
}

export type LateWords = Readonly<{ text: string; ended: string }>

const told = (ended: string, gave?: string): LateWords => ({
  text: gave === undefined ? ended : `${ended} What it gave:\n${gave}`,
  ended,
})

export const lateProductsWords = (parts: readonly ResultPart[]): LateWords =>
  told(
    'A Models generate had failed at its deadline, but the upstream finished it afterwards.',
    generationContent(parts, null),
  )

/** The words of a Models call that stopped waiting before its Model call ended. */
export function lateWords(
  purpose: string,
  settlement: Settlement,
  content: string | undefined,
): LateWords {
  const head = `A Models ${purpose} ended after its call stopped waiting for it`
  const { termination } = settlement
  if (termination.kind === 'failed') {
    const asked = { command: purpose, model: 'the model it asked' }
    return told(`${head}. ${failureText(asked, termination.fault, null)}`)
  }
  if (termination.kind === 'interrupted') return told(`${head}: it was stopped before it finished.`)
  return content === undefined
    ? told(`${head}: it finished, and what it gave cannot be read.`)
    : told(`${head}.`, content)
}
