import {
  DEFAULT_COMPACTION_CONFIGURATION,
  type StateFoldedWzConfiguration,
} from './default-configuration.ts'

export const WORD_RE = /\b[A-Za-z0-9_./:-]{3,56}\b/g
export const UNICODE_SCRIPT_RE = /[À-ɏЀ-ӿ؀-ۿ぀-ヿ가-힯]{3,32}/gu
export const CJK_SEG_RE = /[一-鿿]{2,10}/gu

const STOP_TERMS = new Set([
  'the',
  'this',
  'that',
  'these',
  'those',
  'there',
  'their',
  'they',
  'what',
  'when',
  'where',
  'which',
  'while',
  'with',
  'from',
  'have',
  'here',
  'how',
  'into',
  'just',
  'like',
  'make',
  'more',
  'most',
  'much',
  'must',
  'need',
  'next',
  'none',
  'null',
  'only',
  'other',
  'over',
  'same',
  'some',
  'such',
  'sure',
  'take',
  'than',
  'then',
  'time',
  'true',
  'false',
  'user',
  'very',
  'want',
  'well',
  'were',
  'will',
  'work',
  'would',
  'your',
  'also',
  'after',
  'before',
  'about',
  'because',
  'between',
  'could',
  'first',
  'good',
  'great',
  'know',
  'let',
  'look',
  'many',
  'might',
  'please',
  'right',
  'should',
  'since',
  'still',
  'thank',
  'thanks',
  'think',
  'through',
  'today',
  'under',
  'using',
  'used',
  'file',
  'json',
  'http',
  'https',
  'dear',
  'sincerely',
  'company',
  'not',
  'our',
  'various',
  'given',
  'can',
  'are',
  'was',
  'for',
  'and',
  'but',
  'you',
  'yes',
  'step',
  'note',
  'tips',
  'tip',
  'part',
  'list',
  'item',
  'option',
  'options',
  'however',
  'overall',
  'example',
  'examples',
  'summary',
  'conclusion',
  'important',
  'additional',
  'specifically',
  'finally',
  'second',
  'third',
  'fourth',
  'fifth',
  'help',
  'find',
  'give',
  'tell',
  'keep',
  'mind',
  'later',
  'write',
  'plan',
  'planning',
  'assistant',
  'tool',
  'command',
  'params',
  'output',
  'result',
  'return',
  'returns',
  'string',
  'number',
  'object',
])

const WORD_CHAR = 1
const SPACE_CHAR = 2
/** What each ASCII character is to the estimate: part of a word, a space, or a token of its own. */
const CLASSES = Uint8Array.from({ length: 0x80 }, (_, code) => {
  const char = String.fromCharCode(code)
  return /\w/.test(char) ? WORD_CHAR : /\s/.test(char) ? SPACE_CHAR : 0
})
export const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** A quick guess at the tokens of a text: enough to weigh one line against another, never to tell what fits. */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0
  let tokens = 0
  let before = 0
  let length = 0
  for (let at = 0; at <= text.length; at += 1) {
    const code = at < text.length ? text.charCodeAt(at) : 0
    const kind = at < text.length && code < 0x80 ? (CLASSES[code] ?? 0) : 0
    if (kind !== 0 && kind === before) {
      length += 1
      continue
    }
    if (before === WORD_CHAR) tokens += Math.ceil(length / 4)
    else if (before === SPACE_CHAR) tokens += Math.ceil(length / 8)
    before = kind
    length = 1
    // A character beyond the basic plane is one token, not one for each half of it.
    if (kind === 0 && at < text.length && !isPairEnd(text, at, code)) tokens += 1
  }
  return Math.max(1, tokens)
}

function isPairEnd(text: string, at: number, code: number): boolean {
  if (!isLowSurrogate(code) || at === 0) return false
  const lead = text.charCodeAt(at - 1)
  return lead >= 0xd800 && lead <= 0xdbff
}

export function normalizeTerm(
  raw: string,
  { mapPathChars }: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): string {
  let word = raw.replace(/^[.,:;()[\]{}<>"'`_*#/-]+/u, '').replace(/[.,:;()[\]{}<>"'`_*#/-]+$/u, '')
  if (word.includes('/') && word.length > mapPathChars) {
    const parts = word.split('/').filter(Boolean)
    word = parts.length >= 2 ? parts.slice(-2).join('/') : word.slice(-mapPathChars)
  }
  return word
}

const isUpper = (char: string): boolean =>
  char !== char.toLowerCase() && char === char.toUpperCase()
const isLower = (char: string): boolean =>
  char !== char.toUpperCase() && char === char.toLowerCase()
const isDigit = (char: string): boolean => /\d/.test(char)
const countWhere = (word: string, keep: (char: string) => boolean): number =>
  [...word].filter(keep).length

export const upperCount = (word: string): number => countWhere(word, isUpper)

/** A long word of mixed case and digits with no path or dot in it is a generated identifier, not a name. */
function isGeneratedId(word: string): boolean {
  if (word.length < 22 || /[/.]/u.test(word)) return false
  return upperCount(word) >= 3 && countWhere(word, isLower) >= 3 && countWhere(word, isDigit) >= 2
}

/** A number a machine makes up to tell its own things apart: a UUID with or without dashes, or long numbers put together. */
export const isMachineNumber = (word: string): boolean =>
  /^[0-9a-f]{8}(-?)(?:[0-9a-f]{4}\1){3}[0-9a-f]{12}$/iu.test(word) ||
  /^(?=.*\d{5})\d+(?::\d+)+$/u.test(word)

const isNoise = (word: string, by: StateFoldedWzConfiguration): boolean =>
  word.length < by.mapWordLeastChars ||
  word.length > by.mapWordMostChars ||
  STOP_TERMS.has(word.toLowerCase()) ||
  /^[_./:-]+$/u.test(word)

export function isAnchorTerm(
  word: string,
  by: StateFoldedWzConfiguration = DEFAULT_COMPACTION_CONFIGURATION,
): boolean {
  if (isNoise(word, by) || /^(?:toolu|call)_/u.test(word) || isGeneratedId(word)) return false
  const first = word[0] ?? ''
  if (first !== first.toLowerCase() && first === first.toUpperCase()) return true
  if (/[_/.\-:]/u.test(word)) return true
  return /\d/u.test(word)
}

export function flattenText(text: string): string {
  return text.split(/\s+/u).join(' ').trim()
}

export function clipMiddle(text: string, head: number, tail: number): string {
  return text.length <= head + tail ? text : `${text.slice(0, head)} ... ${text.slice(-tail)}`
}
