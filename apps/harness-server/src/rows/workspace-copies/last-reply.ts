import type { HistoryEntry, HistoryPage } from '@omne-harness/session-contract'

const KIND = 'message.assistant'
const PAGE_BYTES = 65_536

type Json = HistoryEntry['payload']
const member = (tree: Json | undefined, key: string): Json | undefined =>
  tree?.kind === 'object' ? tree.entries.find(entry => entry.key === key)?.value : undefined
const textOf = (tree: Json | undefined): string => (tree?.kind === 'string' ? tree.value : '')

type Asked = Readonly<{
  kinds: readonly string[]
  from: null
  direction: 'backward'
  pageBytes: number
}>

/** The text of the last message an agent wrote; nothing where it cannot be read now. */
export async function lastReply(
  begin: (asked: Asked) => Promise<Readonly<{ ok: HistoryPage }> | Readonly<{ failure: unknown }>>,
): Promise<string> {
  const page = await begin({
    kinds: [KIND],
    from: null,
    direction: 'backward',
    pageBytes: PAGE_BYTES,
  }).catch(() => null)
  if (page === null || !('ok' in page)) return ''
  const last = page.ok.entries.find(({ kind }) => kind === KIND)
  const blocks = member(member(last?.payload, 'message'), 'blocks')
  return (blocks?.kind === 'array' ? blocks.items : [])
    .filter(block => textOf(member(block, 'kind')) === 'text')
    .map(block => textOf(member(block, 'text')))
    .join('\n')
}
