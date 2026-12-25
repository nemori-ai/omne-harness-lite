import type { Message } from '@omne-harness/message'

/** How many characters of the first words a person says become the default title. */
export const DEFAULT_TITLE_CHARACTERS = 32
/** The most characters a title given to a session may have. */
export const TITLE_CHARACTERS = 80

/** A title as it is kept: runs of whitespace folded to one space and the ends trimmed. Null: nothing is left. */
export function foldTitle(value: string): string | null {
  const folded = value.replace(/\s+/gu, ' ').trim()
  return folded === '' ? null : folded
}

/** The default title a text gives: the first characters of its folded form, counted as a person reads them. */
export function defaultTitle(value: string): string | null {
  const folded = foldTitle(value)
  return folded === null
    ? null
    : Array.from(folded).slice(0, DEFAULT_TITLE_CHARACTERS).join('').trimEnd()
}

/** Whether a text can stand as a title as it is: folded, not empty, within the limit. */
export function isTitle(value: string): boolean {
  return foldTitle(value) === value && Array.from(value).length <= TITLE_CHARACTERS
}

/** The default title a message a person sees gives: its first text that holds words. */
export function spokenTitle(message: Pick<Message, 'blocks'>): string | null {
  for (const block of message.blocks) {
    const title =
      block.kind === 'text' && block.visibility.toHuman ? defaultTitle(block.text) : null
    if (title !== null) return title
  }
  return null
}
