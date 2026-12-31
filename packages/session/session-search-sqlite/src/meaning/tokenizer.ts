import { createVocabulary, piecesIn } from './vocabulary.ts'

type TokenizerFile = Readonly<{
  added_tokens: readonly Readonly<{ id: number; content: string; special: boolean }>[]
  model: Readonly<{ type: string; unk_token: string }>
}>

const CONTINUED = '##'
const LONGEST_WORD = 100
// Control and format characters say nothing, but for those that part words.
const DROPPED = /[\0\ufffd]|(?![\t\n\r])[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}]/gu
const HAN =
  /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{2a6df}\u{2a700}-\u{2b73f}\u{2b740}-\u{2b81f}\u{2b920}-\u{2ceaf}\u{2f800}-\u{2fa1f}]/gu
const WORDS = /[!-/:-@[-`{-~\p{P}]|[^\s!-/:-@[-`{-~\p{P}]+/gu

/** Whole words that are looked for in the text as it stands, the longest first, before anything else is. */
function createWhole(words: ReadonlyMap<string, number>) {
  const longest = new Map<string, number>()
  for (const word of words.keys())
    longest.set(word[0]!, Math.max(longest.get(word[0]!) ?? 0, word.length))
  return (text: string, at: number): string | null => {
    for (let length = longest.get(text[at]!) ?? 0; length > 0; length -= 1) {
      const word = text.slice(at, at + length)
      if (words.has(word)) return word
    }
    return null
  }
}

/** Reads a tokenizer file, given in parts. The tokens of a text, by number, `most` of them: words by the longest pieces the vocabulary holds, as BERT parts them. */
export function createTokenizer(parts: Iterable<string>) {
  let around = ''
  const { longest, find } = createVocabulary(piecesIn(parts, rest => (around = rest)))
  const { added_tokens: added, model } = JSON.parse(around) as TokenizerFile
  if (model.type !== 'WordPiece') throw new Error(`the tokenizer is a ${model.type}`)
  const unknown = find('', model.unk_token, 0, model.unk_token.length)
  const whole = new Map(added.map(({ content, id }) => [content, id]))
  const wholeAt = createWhole(whole)

  function wordTokens(word: string): readonly number[] {
    const tokens: number[] = []
    for (let start = 0; start < word.length;) {
      let end = Math.min(word.length, start + longest)
      let token = -1
      for (; end > start; end -= 1) {
        token = find(start === 0 ? '' : CONTINUED, word, start, end)
        if (token >= 0) break
      }
      if (token < 0) return [unknown]
      tokens.push(token)
      start = end
    }
    return tokens
  }

  function plainTokens(text: string, tokens: number[]): void {
    const cleaned = text.replaceAll(DROPPED, '').replaceAll(HAN, ' $& ').toLowerCase()
    for (const [word] of cleaned.matchAll(WORDS)) {
      const points = Array.from(word)
      for (let at = 0; at < points.length; at += LONGEST_WORD)
        tokens.push(...wordTokens(points.slice(at, at + LONGEST_WORD).join('')))
    }
  }

  return (text: string, most: number): readonly number[] => {
    const tokens: number[] = []
    let plain = 0
    for (let at = 0; at < text.length && tokens.length < most;) {
      const word = wholeAt(text, at)
      if (word === null) {
        at += 1
        continue
      }
      if (at > plain) plainTokens(text.slice(plain, at), tokens)
      tokens.push(whole.get(word)!)
      at += word.length
      plain = at
    }
    if (plain < text.length) plainTokens(text.slice(plain), tokens)
    return tokens.slice(0, most)
  }
}
