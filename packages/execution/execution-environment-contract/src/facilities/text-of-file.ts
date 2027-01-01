import type { Access } from '../identity.ts'

export type TextOfFileAnswer =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'unknown' }
  /** The file itself has none to give: it is encrypted, damaged, empty of text or too large. */
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'notNow' }
  /** It took longer than it was given. */
  | { readonly kind: 'late' }

/** What a search by content reads a file with that is no text. The assembly supplies it; no format is known here. */
export type TextOfFile<P> = {
  /** The most bytes it reads of a file of this name; undefined, it knows no such files and is not asked. */
  readonly takes: (name: string) => number | undefined
  readonly read: (input: {
    readonly access: Access<P>
    readonly name: string
    readonly bytes: Uint8Array
    /** It answers by then, done or not: a search has no more time for this file. */
    readonly withinMs: number
  }) => Promise<TextOfFileAnswer>
}
