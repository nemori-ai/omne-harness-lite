import { readWords, spanOf } from './kept-words.ts'
import { isRecord, listOf, textOf, type Plain } from './plain.ts'
import { linesShown, type Words } from './words.ts'

/** What it is called, as far as what it shows tells. */
function namesIn(shown: string, lines: Plain | undefined) {
  const at = spanOf(lines)
  const after = at === undefined ? '' : linesShown(at)
  const whole = shown.slice(1, after !== '' && shown.endsWith(after) ? -after.length : undefined)
  const parts = whole.split('/')
  const name = parts.pop() ?? ''
  return name === '' || parts.length === 0
    ? { name: whole, within: null }
    : { name, within: parts.join('/') }
}

/** Behind one line that says of what it is a part, as the message holds what was chosen. */
function takenFrom(quotes: string[], shown: string) {
  const [quote = ''] = quotes
  const at = quote.indexOf('\n')
  if (at === -1 || !quote.startsWith(JSON.stringify(shown))) return {}
  quotes.shift()
  return { quote: { text: quote.slice(at + 1), drafted: quote.slice(0, at).includes('没存') } }
}

/** Words that were said, to be written on: what a person pointed at in them is pointed at still. */
export function saidAgain(
  text: string,
  mentions: Plain | undefined,
  quotes: readonly string[],
): Words {
  const left = [...quotes]
  const chips = listOf(mentions).flatMap((each): readonly Plain[] => {
    if (!isRecord(each) || each['by'] !== 'person' || !isRecord(each['at'])) return []
    const shown = textOf(each['shown']) ?? ''
    const names = namesIn(shown, each['lines'])
    const pointed = { ...each, ...names, kind: '', icon: '', ...takenFrom(left, shown) }
    return [{ ...each['at'], pointed }]
  })
  return readWords(text, chips)
}
