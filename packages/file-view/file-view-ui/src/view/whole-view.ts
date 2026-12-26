import type { FileViewGiven } from '../view-point.ts'

/** What a view that takes the whole file is given. */
export type WholeViewProps = Omit<FileViewGiven, 'bytes'> & Readonly<{ bytes: Uint8Array }>
