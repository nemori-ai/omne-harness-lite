import type { FileContent } from './content.ts'

export type SaveRequest = Readonly<{
  id: string
  content: FileContent
  /** The version it was made from: written over that one, and over no other. */
  expected: string
}>

export type SetAside = Readonly<{ id: string }>

export type SettledSave =
  /** `aside` was written at the very moment of it, `leftover` left by an earlier change that was stopped midway. */
  | Readonly<{ kind: 'saved'; version: string; aside?: SetAside; leftover?: SetAside }>
  /** Nothing was written: `version` stands there now. The facts and the news of it may come earlier or later. */
  | Readonly<{ kind: 'conflict'; version: string }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export type SaveAnswer =
  | SettledSave
  | Readonly<{ kind: 'unknown' }>
  /** Nothing was written, and never is under the name it had: it goes again, under one that begins with `press`. */
  | Readonly<{ kind: 'renamed'; press: string }>

export type SaveOutcome =
  | SettledSave
  /** It did not come, and is not taken in should it come later. */
  | Readonly<{ kind: 'never-arrived' }>
  /** Whether it came is not known any more. It is not taken in should it come later. */
  | Readonly<{ kind: 'forgotten' }>
  | Readonly<{ kind: 'no-word' }>
