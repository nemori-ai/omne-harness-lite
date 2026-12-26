import type { FileOperations } from './environment.ts'

export type ChangedNow = Readonly<{ afterLine: number; count: number; removed: number }>

export type SinceSeen =
  | Readonly<{ kind: 'same' }>
  | Readonly<{ kind: 'changed'; lines: readonly ChangedNow[] | null }>
  | Readonly<{ kind: 'not-known' }>

/** What the author looks at counts as read by whoever the call works for only once it is shown. */
export type SeenFiles = Readonly<{
  look: FileOperations['read']
  since(path: string): Promise<SinceSeen>
  shown(path: string): void
  attempts: number
}>
