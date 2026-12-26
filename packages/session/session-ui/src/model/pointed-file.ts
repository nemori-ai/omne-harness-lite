import type { FileMention, SeenFile } from './preview-files.ts'
import type { Pointed } from './words.ts'

const MOST_LINES = 200
const MOST_CHARACTERS = 8000

export const linesShown = ({ from, to }: Readonly<{ from: number; to: number }>): string =>
  from === to ? `:${String(from)}` : `:${String(from)}-${String(to)}`

/** What was chosen, as it goes along; what is too long is told by where it is. */
export const quoteOf = (text: string, drafted: boolean): Pick<Pointed, 'quote' | 'isTooLong'> =>
  text.length <= MOST_CHARACTERS && text.split('\n').length <= MOST_LINES
    ? { quote: { text, drafted } }
    : { isTooLong: true }

/** A file on show, or what is chosen in it, as a thing to point at. */
export function pointedFile(
  { source, identity, shown, within = null }: FileMention,
  { version, chosen }: Pick<SeenFile, 'version' | 'chosen'>,
): Pointed {
  const file = { source, identity, version, kind: '文件', icon: 'file', name: shown, within }
  if (chosen === null) return { ...file, shown: `@${shown}` }
  const { text, lines, place, isDrafted } = chosen
  return {
    ...file,
    shown: `@${shown}${lines === undefined ? '' : linesShown(lines)}`,
    ...(lines === undefined ? {} : { lines }),
    ...(place === undefined ? {} : { place }),
    ...quoteOf(text, isDrafted),
  }
}
