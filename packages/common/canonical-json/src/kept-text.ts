import { isLasting } from './lasting.ts'

const texts = new WeakMap<object, string | null>()

/** Keeps the canonical text of a value that goes into many others, for as long as the value lives; only of a lasting one. */
export function keepText(value: object): void {
  if (!texts.has(value) && isLasting(value)) texts.set(value, null)
}

/** The text `write` gives, written once when it is kept. */
export function textOnce(value: object, write: () => string): string {
  const kept = texts.get(value)
  if (kept === undefined) return write()
  if (kept !== null) return kept
  const text = write()
  texts.set(value, text)
  return text
}
