import { isInCode } from './code-in-words.ts'
import { isRecord, listOf, textOf, type Plain } from './plain.ts'
import { spanOf } from './kept-words.ts'

type Span = Readonly<{ from: number; to: number }>

/** One thing a person pointed at, as the message that holds it tells: where it stands in the words, and what it was. */
export type SaidMention = Readonly<{
  source: string
  identity: string
  version: string | null
  shown: string
  /** Null for one that came beside the words. */
  at: Span | null
  lines?: Span
  quote?: string
}>

export function saidMentions(value: Plain | undefined): readonly SaidMention[] {
  return listOf(value).flatMap(each => {
    if (!isRecord(each) || each['by'] !== 'person') return []
    const [source, identity, shown] = ['source', 'identity', 'shown'].map(name =>
      textOf(each[name]),
    )
    const at = spanOf(each['at']) ?? null
    if (!source || !identity || !shown) return []
    const lines = spanOf(each['lines'])
    const quote = isRecord(each['quote']) ? textOf(each['quote']['text']) : undefined
    return [
      {
        source,
        identity,
        version: textOf(each['version']) ?? null,
        shown,
        at,
        ...(lines === undefined ? {} : { lines }),
        ...(quote === undefined ? {} : { quote }),
      },
    ]
  })
}

/** The words with a mark in the place of each thing, and the things by the number of their mark. In code, and where the
 * words are not what a thing shows, the words stay. */
export function withMarks(
  text: string,
  mentions: readonly SaidMention[],
  markOf: (at: number) => string,
): Readonly<{ text: string; marked: readonly SaidMention[] }> {
  const marked: SaidMention[] = []
  let all = ''
  let after = 0
  for (const mention of mentions) {
    if (mention.at === null) continue
    const { from, to } = mention.at
    if (from < after || text.slice(from, to) !== mention.shown) continue
    if (isInCode(text.slice(0, from), text.slice(to))) continue
    all += text.slice(after, from) + markOf(marked.length)
    marked.push(mention)
    after = to
  }
  return { text: all + text.slice(after), marked }
}
