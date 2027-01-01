const UNESCAPED: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' }
const MARK = /<([^<>]*)>/gu
export const MENTIONED = /<@([A-Z0-9_]+)(?:\|[^<>]*)?>/gu

export const mentionedIn = (text: string): readonly string[] =>
  [...text.matchAll(MENTIONED)].map(([, id]) => id ?? '')

/** The words of a message as a person reads them: Slack writes people, places and links as marks. */
export function plainText(text: string, nameOf: (id: string) => string | undefined): string {
  const read = text.replaceAll(MARK, (_all, mark: string) => {
    const [target = '', label] = mark.split('|', 2)
    if (target.startsWith('@')) return `@${nameOf(target.slice(1)) ?? label ?? target.slice(1)}`
    if (target.startsWith('#')) return `#${label ?? target.slice(1)}`
    if (target.startsWith('!')) return label ?? `@${target.slice(1).split('^')[0] ?? ''}`
    return label === undefined || label === target ? target : `${label} (${target})`
  })
  return read.replaceAll(/&(?:amp|lt|gt);/gu, mark => UNESCAPED[mark] ?? mark)
}

/** Words as they are: nothing in them names a person or calls a whole room by accident. */
export const escapedText = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
