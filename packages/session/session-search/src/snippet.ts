import type { Span } from './regex.ts'

export type Snippet = Readonly<{
  before: string
  match: string
  after: string
  /** Of several words that stand apart: the later ones, each with the text up to the next. */
  rest?: readonly Readonly<{ match: string; after: string }>[]
}>

/** All a snippet shows, as one text. */
export const snippetText = ({ before, match, after, rest = [] }: Snippet): string =>
  before + match + after + rest.map(piece => piece.match + piece.after).join('')

export const SNIPPET_CONTEXT = 48
export const SNIPPET_MATCH = 160
/** A snippet long enough that the answer is mostly in it. */
export const SNIPPET_WIDE = 320

// Cuts by code points: a cut never splits a surrogate pair.
function head(text: string, points: number): string {
  let end = 0
  for (let taken = 0; taken < points && end < text.length; taken += 1)
    end += text.codePointAt(end)! > 0xffff ? 2 : 1
  return text.slice(0, end)
}

function tail(text: string, points: number): string {
  let start = text.length
  for (let taken = 0; taken < points && start > 0; taken += 1) {
    const low = text.charCodeAt(start - 1)
    start -= low >= 0xdc00 && low <= 0xdfff && start > 1 ? 2 : 1
  }
  return text.slice(start)
}

export function snippetOf(match: Readonly<{ block: string; span: Span }>): Snippet {
  const { block, span } = match
  return {
    before: tail(block.slice(0, span.start), SNIPPET_CONTEXT),
    match: head(block.slice(span.start, span.end), SNIPPET_MATCH),
    after: head(block.slice(span.end), SNIPPET_CONTEXT),
  }
}

/** The text around some places of it, in order and apart: about `width` units when they fit in it. */
export function snippetAt(text: string, spans: readonly Span[], width: number): Snippet {
  const [first, ...others] = spans
  const last = spans.at(-1)!
  const context = Math.max(SNIPPET_CONTEXT, Math.floor((width - (last.end - first!.start)) / 2))
  const matchOf = ({ start, end }: Span) => head(text.slice(start, end), SNIPPET_MATCH)
  const afterOf = (at: number) => {
    const next = spans[at + 1]
    const { end } = spans[at]!
    return next === undefined ? head(text.slice(end), context) : text.slice(end, next.start)
  }
  const rest = others.map((span, at) => ({ match: matchOf(span), after: afterOf(at + 1) }))
  return {
    before: tail(text.slice(0, first!.start), context),
    match: matchOf(first!),
    after: afterOf(0),
    ...(rest.length === 0 ? {} : { rest }),
  }
}
