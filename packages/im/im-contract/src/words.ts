import type { Exchange } from './exchange.ts'
import type { ImAbout } from './provider.ts'

/** Whose assistant it is. The sentence is added here and not left to a model; the card shows the whole of it. */
export const introduction = (person: string): string =>
  `（我是${person}的助理，${person}的电脑开着时我才在线。）`
export const onBehalf = (person: string): string => `（由${person}的助理代发。）`

/** What goes out for what was written: with who speaks the first time, and every time where the account is the person's own. */
export function wholeText(
  text: string,
  {
    person,
    about,
    introduced,
  }: Readonly<{
    person: string
    about: Pick<ImAbout, 'speaksAs'>
    introduced: Exchange['introduced']
  }>,
): string {
  const lines = [text.trim()]
  if (!introduced) lines.push(introduction(person))
  if (about.speaksAs === 'person') lines.push(onBehalf(person))
  return lines.join('\n')
}
