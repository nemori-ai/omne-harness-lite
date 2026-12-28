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

const AROUND = 40
const BETWEEN = 24
const ENOUGH = 120

const start = (text: string, points: number): string => {
  const all = Array.from(text)
  return all.length <= points ? text : `${all.slice(0, points).join('')}…`
}
const end = (text: string, points: number): string => {
  const all = Array.from(text)
  return all.length <= points ? text : `…${all.slice(-points).join('')}`
}
const middleOut = (text: string): string =>
  Array.from(text).length <= BETWEEN * 2
    ? text
    : start(text, BETWEEN) + Array.from(text).slice(-BETWEEN).join('')

/** A hit in a few lines: every word it was found by, with only what stands next to it. */
export function shownSnippet(given: Snippet): Snippet {
  const { before, match, after, rest = [] } = readableSnippet(given)
  const pieces: { match: string; after: string }[] = []
  let long = Math.min(before.length, AROUND)
  for (const [at, piece] of [{ match, after }, ...rest].entries()) {
    const between = middleOut(piece.after)
    long += piece.match.length + between.length
    const last = at === rest.length || long > ENOUGH
    pieces.push({ match: piece.match, after: last ? start(piece.after, AROUND) : between })
    if (last) break
  }
  return { before: end(before, AROUND), ...pieces[0]!, rest: pieces.slice(1) }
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
