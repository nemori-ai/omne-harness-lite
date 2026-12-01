import type { SearchHit } from './history-search.ts'

type Snippet = SearchHit['snippet']

const LINE_MARK = /(^|\n)[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gu
const LINK = /!?\[([^\]\n]*)\]\([^)\n]*\)/gu
const WRAP = /\*\*|__|~~|`+/gu

function readable(text: string, atLineStart: boolean): string {
  const lines = atLineStart ? text : `\u0000${text}`
  const bare = lines.replaceAll(LINE_MARK, '$1').replaceAll(LINK, '$1').replaceAll(WRAP, '')
  return atLineStart ? bare : bare.slice(1)
}

/** A hit as a person read it: the Markdown marks the agent wrote are taken out, the words stay. */
export function readableSnippet({ before, match, after }: Snippet): Snippet {
  const matched = readable(match, before === '' || before.endsWith('\n'))
  return {
    before: readable(before, true),
    match: matched.trim() === '' ? match : matched,
    after: readable(after, match.endsWith('\n')),
  }
}
