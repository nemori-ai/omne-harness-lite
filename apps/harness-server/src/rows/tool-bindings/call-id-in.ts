import { writeJsonText } from '@omne-harness/json-text'
import type { HistoryPage } from '@omne-harness/session-contract'

const KIND = 'message.assistant'
const PAGE_BYTES = 512 * 1024

type Page = Readonly<{
  kinds: readonly string[]
  from: null
  direction: 'backward'
  pageBytes: number
}>
type Written = Readonly<{
  message?: Readonly<{
    id?: string
    blocks?: readonly Readonly<{ kind: string; callId?: string }>[]
  }>
}>

/** The name a tool call has in the message that made it, which is among the latest of its session. */
export async function callIdIn(
  begin: (page: Page) => Promise<Readonly<{ ok: HistoryPage }> | Readonly<{ failure: unknown }>>,
  asked: Readonly<{ message: string; ordinal: number }>,
): Promise<string | null> {
  const read = await begin({
    kinds: [KIND],
    from: null,
    direction: 'backward',
    pageBytes: PAGE_BYTES,
  })
  if (!('ok' in read)) return null
  for (const { payload } of read.ok.entries) {
    const { message } = JSON.parse(writeJsonText(payload)) as Written
    if (message?.id !== asked.message) continue
    const calls = (message.blocks ?? []).filter(
      ({ kind }) => kind === 'tool_call' || kind === 'tool_call_unparsed',
    )
    return calls[asked.ordinal]?.callId ?? null
  }
  return null
}
