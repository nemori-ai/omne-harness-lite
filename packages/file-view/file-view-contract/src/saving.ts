import type { FileContent } from './content.ts'

export type SaveRequest = Readonly<{
  /** Begins with a name that `newSave` gave. */
  id: string
  content: FileContent
  /** The version it was made from: written over that one, and over no other. */
  expected: string
}>

/** What someone wrote at the very moment of a save. Its source keeps it apart from the file. */
export type SetAside = Readonly<{ id: string }>

export type SettledSave =
  | Readonly<{ kind: 'saved'; version: string; aside?: SetAside }>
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
