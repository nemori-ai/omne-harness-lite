import type { ContentBlock } from '@omne-harness/content-block'
import {
  decisionAnswersOf,
  JOB_DEADLINE_DIAGNOSTIC,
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

const STILL_FOLLOWED =
  ' The upstream may still finish it: what it gives then comes into this session by itself. Asking for the same again is a second, separately billed job.'

const NOT_THERE =
  ' One of the media is not there under the reference as you wrote it. Copy a reference whole, its digest to the last character: take it from the receipt that made the medium, or open the file again with Files open.'
const NOT_TAKEN =
  ' One of the media cannot be sent to this model as it is: it is too large, of a type the model does not take, or damaged. The limit is for each medium, so sending fewer does not help. Inspect the model for what it takes.'
const CUT_OFF =
  ' The answer was cut off on its way back; nothing in the request was refused. The same one may be sent again: it is a new call, and what this one cost is not known.'

/** What to do about a failure, where its cause tells. */
function next({ cause, diagnostic }: Fault): string {
  if (diagnostic === JOB_DEADLINE_DIAGNOSTIC) return STILL_FOLLOWED
  if (diagnostic === 'material-unavailable') return NOT_THERE
  if (diagnostic === 'media-over-limit') return NOT_TAKEN
  return cause === 'stream-lost' ? CUT_OFF : ''
}

type Fault = Readonly<{ cause: string; diagnostic: string }>
export const failureText = (fault: Fault): string =>
  `${fault.cause}: ${fault.diagnostic}.${next(fault)}`

export function lateProductsText(toolCall: string, parts: readonly ResultPart[]): string {
  return `The Models generate of call ${toolCall} had failed at its deadline, but the upstream finished it afterwards. What it gave:\n${generationContent(parts, null)}`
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
  if (termination.kind === 'failed') return `${head}: it failed. ${failureText(termination.fault)}`
  if (termination.kind === 'interrupted') return `${head}: it was stopped before it finished.`
  return content === undefined
    ? `${head}: it finished, and what it gave cannot be read.`
    : `${head}. What it gave:\n${content}`
}
