import { attachments, lendings } from './attached.ts'

type Into = 'shared' | 'local'
export type SetAsked = Readonly<{
  directory: string
  convention: string
  into?: Into | undefined
}>
export type ClearAsked = Readonly<{ directory: string; into?: Into | undefined }>

/** A plugin the deployment came with that interprets it. `other`: another one of that name is held in its place. */
export type StockedPlugin = Readonly<{
  plugin: string
  version: string
  standing: 'absent' | 'held' | 'disabled' | 'other'
}>
export type ConventionStands =
  | Readonly<{ kind: 'in-effect'; says: string; skill?: string | undefined }>
  | Readonly<{ kind: 'not-installed'; stocked: StockedPlugin | null }>
  | Readonly<{ kind: 'conflict'; by: readonly string[] }>
  | Readonly<{ kind: 'untold'; reason: string }>

/** Nothing was written, but for `unknown`. `besides`: written for this machine alone it may go. */
export type ConventionStop =
  | Readonly<{ kind: 'outside'; roots: readonly string[] }>
  | Readonly<{ kind: 'not-a-name' | 'not-a-directory' }>
  | Readonly<{ kind: 'busy' | 'unknown'; file: string }>
  | Readonly<{ kind: 'unreadable'; file: string; reason: string }>
  | Readonly<{ kind: 'closed'; why: string; besides: boolean }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** `path` is told from the root of the workspace, and `stands` is null when nothing is to be said of it, or cannot be. */
export type SetAnswer =
  | Readonly<{
      kind: 'declared'
      path: string
      file: string
      changed: boolean
      stands: ConventionStands | null
    }>
  | ConventionStop

/** `not-here`: the shared file still says it, and it does not count on this machine. */
export type ClearAnswer =
  | Readonly<{
      kind: 'cleared' | 'not-here'
      path: string
      convention: string
      file: string
      still: Readonly<{ convention: string; file: string }> | null
    }>
  | Readonly<{ kind: 'nothing'; path: string; files: readonly string[] }>
  | ConventionStop

/** What this tool needs of whoever runs it. The session and its tenant are the binder's to know. */
export type BoundConventions = Readonly<{
  set(asked: SetAsked): Promise<SetAnswer>
  clear(asked: ClearAsked): Promise<ClearAnswer>
}>

/** Where a declaring would land: `workspace` is the directory of the workspace, `path` is below it, and `file` is null when nothing would be written. */
export type ConventionTarget = Readonly<{ workspace: string; path: string }> &
  (Readonly<{ file: string; into: Into }> | Readonly<{ file: null }>)
export type DescribedConventions = Readonly<{
  target(asked: ClearAsked, act: 'set' | 'clear'): Promise<ConventionTarget | null>
}>

const lent = lendings<DescribedConventions>()
export const describedConventionsOf = lent.of
export const lendConventions = lent.lend

const bindings = attachments<BoundConventions>()
export const conventionsOf = bindings.of
export const attachConventions = bindings.attach
