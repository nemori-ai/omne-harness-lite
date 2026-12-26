import type { HistoryEntry } from './content.ts'
import { isRecord, listOf, textOf } from './plain.ts'
import type { Words } from './words.ts'

type Named = Readonly<{ source: string; identity: string }>

/** What the person pointed at in this session, and is pointing at now: the latest first. */
export function pointedBefore(
  entries: readonly HistoryEntry[],
  { chips }: Words,
): readonly Named[] {
  const said = entries.flatMap(({ kind, payload }): readonly Named[] => {
    if (kind !== 'message.user' || !isRecord(payload)) return []
    return listOf(payload['mentions']).flatMap(each => {
      if (!isRecord(each) || each['by'] !== 'person') return []
      const [source, identity] = [textOf(each['source']), textOf(each['identity'])]
      return source === undefined || identity === undefined ? [] : [{ source, identity }]
    })
  })
  const now = chips.map(({ pointed: { source, identity } }) => ({ source, identity }))
  return [...said, ...now].toReversed()
}
