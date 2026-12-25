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

export type Whereabouts = Readonly<{ path: string; isExact: boolean }>

export type SwapWay = Extract<ContentCheckedChanges, { kind: 'offered' }>['by'] | undefined

export type HeldDirectory = Readonly<{
  /** Leads to this directory while it is held, whatever its path is by then. */
  here: string
  movesAtOnce: boolean
  fold(name: string): string
  stat(): Promise<FileStats>
  whereabouts(): Promise<Whereabouts | undefined>
  names(): Promise<readonly Buffer[]>
  look(name: string): Promise<FileStats>
  open(name: string, flags: number, mode?: number): Promise<FileHandle>
  enter(name: string): Promise<HeldDirectory>
  makeDirectory(name: string): Promise<void>
  removeDirectory(name: string): Promise<void>
  remove(name: string): Promise<void>
  mayTake(name: string): Promise<void>
  loosen(name: string): Promise<void>
  copyTraits(name: string, to: string): Promise<void>
  addName(name: string, second: string): Promise<void>
  exchange(name: string, other: string): Promise<void>
  moveOver(name: string, to: Place): Promise<void>
  /** Fails with EEXIST when the name is taken. `linked`: the first name still stands, for the caller to remove. */
  moveToFree(name: string, to: Place): Promise<'moved' | 'linked'>
  sync(): Promise<void>
  swapWay(): Promise<SwapWay>
  close(): Promise<void>
}>

/** `over`: they were had for as long as they may be. Nothing is changed in them any more. */
export type Turns = Readonly<{ release(): void; over?: Promise<void> }>

export type Turn = Readonly<{ parent: HeldDirectory; tag: string }>

export type HeldSystem = Readonly<{
  prerequisite(directory?: string): Promise<ProviderFacts['prerequisites']>
  hold(path: string, options: Readonly<{ followLast: boolean }>): Promise<HeldDirectory>
  fold(name: string): string
  swapWayAt(file: FileHandle): Promise<SwapWay>
  /** All for this caller alone on the machine, or none when they are not free in time. Names are changed only
   *  in these directories, and only until the release. */
  takeTurns(turns: readonly Turn[], waitMs: number): Promise<Turns | undefined>
}>
