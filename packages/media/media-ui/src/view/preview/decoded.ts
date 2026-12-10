/** The text of the bytes when they are UTF-8 with no NUL in it; null when they are something else. */
export function decodedText(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\u0000') ? null : text
  } catch {
    return null
  }
}

const BY_NAME: Readonly<Record<string, string>> = {
  dockerfile: 'docker',
  makefile: 'make',
  gemfile: 'ruby',
  rakefile: 'ruby',
}
const BY_EXTENSION: Readonly<Record<string, string>> = { mmd: 'mermaid' }
const PROSE = new Set(['', 'txt', 'text', 'log'])

/** The language a file is coloured in, from its name: its extension, or the name itself for the few that have none.
 * Empty for a file that is words, not code. */
export function languageOf(name: string): string {
  const base = (name.split(/[\\/]/).at(-1) ?? '').toLowerCase()
  const extension = extensionOf(base)
  const language = BY_NAME[base] ?? BY_EXTENSION[extension] ?? extension
  return PROSE.has(language) ? '' : language
}

export const extensionOf = (name: string): string => {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}
