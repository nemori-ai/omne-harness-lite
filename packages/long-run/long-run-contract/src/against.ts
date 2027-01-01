import { askIdOf, type Ask, type AskId, type ItemId } from './values.ts'
import type { Quotes } from './render.ts'

/** An ask that would do what the person said not to do yet, or at all, and the word that says so. */
export type Against = Readonly<{ ask: AskId; word: ItemId; says: string }>
export type AgainstQuestion = Readonly<{
  type: 'choice'
  instructions: Readonly<Record<string, string | readonly string[]>>
  criteria: Readonly<Record<string, string>>
}>
export type AgainstRequest = Readonly<{
  state: Readonly<{ said: Readonly<Record<string, string>>; latest: string }>
  questions: Readonly<Record<string, AgainstQuestion>>
}>
export type AgainstAnswers = Readonly<
  Record<
    string,
    Readonly<{
      type: string
      choice?: string
      probabilities?: Readonly<Record<string, number>> | undefined
    }>
  >
>

const FITS = 'fits'
const HOW = {
  task: 'A worker wrote down one thing it takes the person to want done now. Suppose it does exactly what that says.',
  question:
    'Does that do something the person told the worker not to do, to leave alone, or to wait with, in words that still hold for the work at hand? Choose those words; or fits.',
  rules: [
    'How the person set out one piece of work holds for the next of the same kind until they change it.',
    'A go-ahead for one piece of work is not a go-ahead for the next.',
    'What keeps to those words, or says it will, fits. What only leaves out how the work is to be done fits.',
  ],
} as const

const SAID_BYTES = 100_000
const FIRST_WORDS = 20
const LAST_WORDS = 60
const ASKS = 16
const ONE_WORD = 8_000

const bytes = (text: string): number => new TextEncoder().encode(text).length
const headOf = (text: string, most: number): string => [...text].slice(0, most).join('')

/** Every word as whole as all of them together allow: the longest are cut first. */
function fitting(words: readonly (readonly [string, string])[]): Readonly<Record<string, string>> {
  for (let most = ONE_WORD; ; most = Math.floor(most / 2)) {
    const cut = words.map(([id, text]) => [id, headOf(text, most)] as const)
    if (most < 200 || cut.reduce((sum, [, text]) => sum + bytes(text), 0) <= SAID_BYTES)
      return Object.fromEntries(cut)
  }
}

/** Which words one request has. In a long line the first ones set out how the work is done, and the last ones are about the work at hand. */
export function wordsToHold(words: number): readonly number[] {
  const all = Array.from({ length: words }, (_, index) => index + 1)
  return words <= FIRST_WORDS + LAST_WORDS
    ? all
    : [...all.slice(0, FIRST_WORDS), ...all.slice(-LAST_WORDS)]
}

/** Asks of each ask which word of the person it goes against. Null: there is nothing to hold it against. */
export function againstRequest(
  asks: readonly Pick<Ask, 'no' | 'says'>[],
  quotes: Quotes,
): AgainstRequest | null {
  const words = Object.entries(quotes).flatMap(([id, text]) =>
    text === undefined ? [] : [[id, text] as const],
  )
  const latest = words.at(-1)?.[0]
  if (latest === undefined || asks.length === 0) return null
  const criteria = {
    [FITS]: 'It goes against nothing the person said that still holds.',
    ...Object.fromEntries(
      words.map(([id]) => [id, `It does what ${id} says not to do yet, or at all.`]),
    ),
  }
  const questions = asks
    .slice(0, ASKS)
    .map(({ no, says }) => [
      askIdOf(no),
      { type: 'choice', instructions: { ...HOW, written: says }, criteria } as const,
    ])
  return { state: { said: fitting(words), latest }, questions: Object.fromEntries(questions) }
}

/** The asks that go against a word. `line`: how likely it has to be that an ask does not fit. */
export function againstOf(
  answers: AgainstAnswers,
  quotes: Quotes,
  line: number,
): readonly Against[] {
  return Object.entries(answers).flatMap(([ask, { choice, probabilities = {} }]) => {
    const fits = probabilities[FITS] ?? (choice === FITS ? 1 : 0)
    if (1 - fits < line) return []
    const [likeliest] = Object.entries(probabilities)
      .filter(([id]) => id !== FITS)
      .toSorted(([, one], [, other]) => other - one)
    const word = (choice === FITS ? likeliest?.[0] : choice) as ItemId | undefined
    const says = word === undefined ? undefined : quotes[word]
    return word === undefined || says === undefined ? [] : [{ ask: ask as AskId, word, says }]
  })
}
