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
export function readableSnippet({ before, match, after, rest = [] }: Snippet): Snippet {
  const piece = (matched: string, follows: string, atLineStart: boolean) => {
    const shown = readable(matched, atLineStart)
    return {
      match: shown.trim() === '' ? matched : shown,
      after: readable(follows, matched.endsWith('\n')),
    }
  }
  const texts = [after, ...rest.map(one => one.after)]
  return {
    before: readable(before, true),
    ...piece(match, after, before === '' || before.endsWith('\n')),
    ...(rest.length === 0
      ? {}
      : { rest: rest.map((one, at) => piece(one.match, one.after, texts[at]!.endsWith('\n'))) }),
  }
}
