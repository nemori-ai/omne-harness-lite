/** Where the words were found: the best first. */
export type NameMatched = 'name-start' | 'name' | 'path'

/** Two spellings of one letter, and its cases, are one. */
export const foldName = (text: string): string => text.normalize('NFC').toLowerCase()

export const nameTerms = (words: string): readonly string[] =>
  foldName(words)
    .split(/\s+/u)
    .filter(term => term !== '')

/** A term with a slash may stand over the end of the directory and the start of the name. */
function isAcross(term: string, directory: string, name: string): boolean {
  const cut = term.lastIndexOf('/')
  if (cut < 0 || !name.startsWith(term.slice(cut + 1))) return false
  const head = term.slice(0, cut)
  return directory.endsWith(head) || `/${directory}` === head
}

/** Tells of the names in one directory how they match, all of them folded. The directory is '' for the top. */
export function nameMatching(
  terms: readonly string[],
  directory: string,
): (name: string) => NameMatched | null {
  const [first = ''] = terms
  const open = terms.filter(term => !directory.includes(term))
  return name => {
    if (!open.every(term => name.includes(term) || isAcross(term, directory, name))) return null
    if (!terms.every(term => name.includes(term))) return 'path'
    return name.startsWith(first) ? 'name-start' : 'name'
  }
}
