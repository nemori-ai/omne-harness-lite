/** Why something is not there or did not come off: one of these words, and after a colon what it is about. `said` has the words of whoever said it, as they were. */
export const COPY_REASONS = [
  'git-missing',
  'git-too-old',
  'no-commit-yet',
  'other-repositories',
  'same-name-on-disk',
  'left-out-not-known',
  'name-not-text',
  'not-a-place',
  'root-not-in-copy',
  'checkpoint-gone',
  'copy-gone',
  'kept-nothing',
  'kept-no-more',
  'not-on-record',
  'another-not-built',
  'stopped',
  'store-away',
  'not-json',
  'wrong-value',
  'not-readable',
  'not-allowed',
  'timed-out',
  'end-not-known',
  'not-run-to-its-end',
  'prepare-exit',
  'prepare-not-allowed',
  'prepare-timed-out',
  'prepare-end-not-known',
  'prepare-not-run-to-its-end',
  'said',
] as const
export type CopyReason = (typeof COPY_REASONS)[number]

const isWord = (text: string): text is CopyReason => COPY_REASONS.some(word => word === text)

export const because = (word: CopyReason, about = ''): string =>
  about === '' ? word : `${word}: ${about}`

export function reasonOf(text: string): Readonly<{ word: CopyReason; about: string }> {
  const at = text.indexOf(':')
  const word = at === -1 ? text : text.slice(0, at)
  return isWord(word)
    ? { word, about: at === -1 ? '' : text.slice(at + 1).trimStart() }
    : { word: 'said', about: text }
}

/** Whatever it was said as, it begins with one of the words. */
export function inWords(text: string): string {
  const { word, about } = reasonOf(text)
  return because(word, about)
}
