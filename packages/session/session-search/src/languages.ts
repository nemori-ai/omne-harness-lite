/** What a text is written in, as far as its characters tell. */
const WRITING = [
  ['Japanese', /[\p{sc=Hiragana}\p{sc=Katakana}]/u],
  ['Korean', /\p{sc=Hangul}/u],
  ['Chinese', /\p{sc=Han}/u],
  ['Cyrillic', /\p{sc=Cyrillic}/u],
  ['Arabic', /\p{sc=Arabic}/u],
  ['Hebrew', /\p{sc=Hebrew}/u],
  ['Greek', /\p{sc=Greek}/u],
  ['Thai', /\p{sc=Thai}/u],
  ['Devanagari', /\p{sc=Devanagari}/u],
  ['Latin', /\p{sc=Latin}/u],
] as const
export type Writing = (typeof WRITING)[number][0]

/** The first that fits a title is what it is in: a Japanese one holds Han characters, and any may hold a Latin name. */
const writingOf = (title: string): Writing | null =>
  WRITING.find(([, letter]) => letter.test(title))?.[0] ?? null

/** What titles are written in and a text asked for is not, the most used first. */
export function writingsLeftOut(
  titles: readonly (string | null)[],
  asked: string,
): readonly Writing[] {
  const used = new Map<Writing, number>()
  for (const title of titles) {
    const writing = title === null ? null : writingOf(title)
    if (writing !== null) used.set(writing, (used.get(writing) ?? 0) + 1)
  }
  for (const [writing, letter] of WRITING) if (letter.test(asked)) used.delete(writing)
  return [...used].sort(([, left], [, right]) => right - left).map(([writing]) => writing)
}
