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

const SHOWN = /^"(?:[^"\\]|\\.)*"/u

/** As the message holds what was chosen for the agent: a line that begins with what it is a part of, the lines each
 * behind a mark, and a line that ends it. */
function takenFrom(quotes: string[], shown: string) {
  const [about = '', ...lines] = (quotes[0] ?? '').split('\n')
  const named = SHOWN.exec(about)?.[0]
  if (named === undefined || JSON.parse(named) !== shown) return {}
  quotes.shift()
  const text = lines.slice(0, -1).map(line => line.replace(/^> /u, ''))
  return { quote: { text: text.join('\n'), drafted: about.slice(named.length).includes('没存') } }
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
