import { franc } from 'franc-min'

/** The languages a title is told to be in, by the codes of the guesser. */
const LANGUAGES = {
  eng: 'English',
  cmn: 'Chinese',
  spa: 'Spanish',
  fra: 'French',
  deu: 'German',
  por: 'Portuguese',
  ita: 'Italian',
  nld: 'Dutch',
  swe: 'Swedish',
  pol: 'Polish',
  tur: 'Turkish',
  vie: 'Vietnamese',
  ind: 'Indonesian',
  rus: 'Russian',
  ukr: 'Ukrainian',
  arb: 'Arabic',
  hin: 'Hindi',
  jpn: 'Japanese',
  kor: 'Korean',
  tha: 'Thai',
  heb: 'Hebrew',
  ell: 'Greek',
  ron: 'Romanian',
  hun: 'Hungarian',
  ces: 'Czech',
} as const
type Code = keyof typeof LANGUAGES
type ByScriptAlone = 'Persian' | 'Urdu' | 'Bengali' | 'Tamil' | 'Telugu' | 'Gujarati'
export type Language = (typeof LANGUAGES)[Code] | ByScriptAlone

/** What a language needs to count as one the history is in: a guess goes wrong now and then. */
export type LanguageLimits = Readonly<{ share: number; sessions: number }>

// A script or a letter that one language of these is written with tells it at once, however short the
// title. The first that fits: a Japanese title holds Han characters, an Urdu one Persian letters, and
// any may hold a Latin name. The guesser takes a language it is not given for the nearest it is.
const BY_SCRIPT: readonly (readonly [RegExp, Language])[] = [
  [/[\p{sc=Hiragana}\p{sc=Katakana}]/u, 'Japanese'],
  [/\p{sc=Hangul}/u, 'Korean'],
  [/\p{sc=Han}.*\p{sc=Han}/su, 'Chinese'],
  [/\p{sc=Thai}/u, 'Thai'],
  [/\p{sc=Hebrew}/u, 'Hebrew'],
  [/\p{sc=Greek}{3}/u, 'Greek'],
  [/\p{sc=Bengali}/u, 'Bengali'],
  [/\p{sc=Tamil}/u, 'Tamil'],
  [/\p{sc=Telugu}/u, 'Telugu'],
  [/\p{sc=Gujarati}/u, 'Gujarati'],
  [/[ٹڈڑںےہھ]/u, 'Urdu'],
  [/[پچژگکی]/u, 'Persian'],
  [/\p{sc=Arabic}{2}/u, 'Arabic'],
  [/\p{sc=Devanagari}{2}/u, 'Hindi'],
]
const TELLS_NOTHING = /https?:\S+|[\p{Nd}`{}<>]+/gu
const SHORTEST = 12
const CODES = Object.keys(LANGUAGES)
const MOST_KEPT = 20_000

const isCode = (code: string): code is Code => Object.hasOwn(LANGUAGES, code)

function guessed(title: string): Language | null {
  const script = BY_SCRIPT.find(([letters]) => letters.test(title))
  if (script !== undefined) return script[1]
  const text = title.replaceAll(TELLS_NOTHING, ' ')
  const code = franc(text, { minLength: SHORTEST, only: CODES })
  return isCode(code) ? LANGUAGES[code] : null
}

const known = new Map<string, Language | null>()

/** The language of a title; null: it does not tell. */
export function languageOf(title: string): Language | null {
  const held = known.get(title)
  if (held !== undefined) return held
  if (known.size >= MOST_KEPT) known.clear()
  const language = guessed(title)
  known.set(title, language)
  return language
}

/** The languages sessions with these titles are in, the most used first. */
export function languagesOf(
  titles: readonly (string | null)[],
  { share, sessions }: LanguageLimits,
): readonly Language[] {
  const used = new Map<Language, number>()
  for (const title of titles) {
    const language = title === null ? null : languageOf(title)
    if (language !== null) used.set(language, (used.get(language) ?? 0) + 1)
  }
  const all = [...used].sort(([, left], [, right]) => right - left)
  const enough = all.filter(([, count]) => count >= sessions && count >= share * titles.length)
  return (enough.length === 0 ? all : enough).map(([language]) => language)
}
