import { constants } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import type {
  ContentCheckedChanges,
  ProviderFacts,
} from '@omne-harness/execution-environment-contract'
import type { FileStats } from '../host-paths.ts'

export const readFlags = constants.O_RDONLY | constants.O_NONBLOCK
export const createFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL

/** One name in one open directory: the same place whichever path led to it. */
export type Place = Readonly<{ parent: HeldDirectory; name: string }>

/** Where a directory is now, as far as text can say it: `isExact` when the text leads there. */
export type Whereabouts = Readonly<{ path: string; isExact: boolean }>

export type SwapWay = Extract<ContentCheckedChanges, { kind: 'offered' }>['by'] | undefined

/** A directory held open: every name is reached in it, never by a path. No call follows a link at the name,
 *  and one that fails throws an error with the name of the system's reason as its `code`. */
export type HeldDirectory = Readonly<{
  stat(): Promise<FileStats>
  whereabouts(): Promise<Whereabouts | undefined>
  names(): Promise<readonly Buffer[]>
  look(name: string): Promise<FileStats>
  open(name: string, flags: number, mode?: number): Promise<FileHandle>
  enter(name: string): Promise<HeldDirectory>
  makeDirectory(name: string): Promise<void>
  removeDirectory(name: string): Promise<void>
  remove(name: string): Promise<void>
  addName(name: string, second: string): Promise<void>
  moveOver(name: string, to: Place): Promise<void>
  /** Fails with EEXIST when the name is taken. `linked`: the first name still stands, for the caller to remove. */
  moveToFree(name: string, to: Place): Promise<'moved' | 'linked'>
  swapWay(): Promise<SwapWay>
  close(): Promise<void>
}>

export type Turns = Readonly<{ release(): void }>

export type HeldSystem = Readonly<{
  prerequisite(directory?: string): Promise<ProviderFacts['prerequisites']>
  hold(path: string, options: Readonly<{ followLast: boolean }>): Promise<HeldDirectory>
  swapWayAt(file: FileHandle): Promise<SwapWay>
  /** Every key for this caller alone on the machine, or none when they are not all free in time. */
  takeTurns(keys: readonly string[], waitMs: number): Promise<Turns | undefined>
}>
