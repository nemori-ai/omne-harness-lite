import type { FileHandle } from 'node:fs/promises'

/** Writes the whole content of one draft; the port publishes it in a single rename afterwards. */
export type DraftWriter = (draft: FileHandle) => Promise<void>

/** Content files that publish whole and directories whose entries are flushed where the platform can. */
export type DurableFiles = Readonly<{
  write(path: string, write: DraftWriter): Promise<void>
  directory(path: string): Promise<void>
}>

/** What one directory's file system answered at startup; a code names why a step was not done. */
export type DurableProbe = Readonly<{
  datasyncMs: number
  fsyncMs: number
  renameOverExisting: boolean
  directorySync: 'ok' | string
}>
