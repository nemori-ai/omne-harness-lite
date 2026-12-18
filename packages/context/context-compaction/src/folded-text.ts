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

const ASCII_WORD = /[A-Za-z0-9_]/
const SPACE = /\s/

export function estimateTokens(text: string): number {
  if (text.length === 0) return 0
  let tokens = 0
  let run = 0
  let spaces = 0
  const flushRun = () => {
    if (run > 0) {
      tokens += Math.ceil(run / 4)
      run = 0
    }
  }
  const flushSpaces = () => {
    if (spaces > 0) {
      tokens += Math.ceil(spaces / 8)
      spaces = 0
    }
  }
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code < 0x80) {
      if (ASCII_WORD.test(char)) {
        flushSpaces()
        run += 1
      } else if (SPACE.test(char)) {
        flushRun()
        spaces += 1
      } else {
        flushRun()
        flushSpaces()
        tokens += 1
      }
    } else {
      flushRun()
      flushSpaces()
      tokens += 1
    }
  }
  flushRun()
  flushSpaces()
  return Math.max(1, tokens)
}

export function normalizeTerm(raw: string): string {
  let word = raw.replace(/^[.,:;()[\]{}<>"'`_*#/-]+/u, '').replace(/[.,:;()[\]{}<>"'`_*#/-]+$/u, '')
  if (word.includes('/') && word.length > 34) {
    const parts = word.split('/').filter(Boolean)
    word = parts.length >= 2 ? parts.slice(-2).join('/') : word.slice(-34)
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

export function isAnchorTerm(word: string): boolean {
  if (word.length < 3 || word.length > 38 || STOP_TERMS.has(word.toLowerCase())) return false
  if (/^[_./:-]+$/u.test(word)) return false
  if (word.startsWith('toolu_') || word.startsWith('call_')) return false
  if (isGeneratedId(word)) return false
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
