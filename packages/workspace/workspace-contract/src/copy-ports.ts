import type { TenantId } from '@omne-harness/legal-identity'
import type { CheckpointId, LandingId, LineOfWork } from './copy-values.ts'
import type { InstanceAt } from './file-writes.ts'
import type { RelativePath } from './files.ts'
import type { LandingLimits } from './landing-queue.ts'
import type { InstanceId } from './values.ts'

/** From the settings of the tenant whose act it is, taken at that act. */
export type CopyTerms = LandingLimits &
  Readonly<{
    checkMs: number
    awayMs: number
    keepLandingMs: number
    keepDiscardedMs: number
    most: number
  }>

export type CopyTermsReader = (tenant: TenantId) => Promise<CopyTerms | null>

/** What is neither in a checkpoint nor in a repository goes from one directory to the other here. */
export interface CopyDirectories {
  freeBytes(directory: string): Promise<number>
  isThere(path: string): Promise<boolean>
  /** A directory is taken with what is below it, a link never, and nothing over what is there. `brought` names files alone. */
  bring(
    asked: Readonly<{ from: string; to: string; paths: readonly RelativePath[] }>,
  ): Promise<Readonly<{ brought: readonly RelativePath[]; left: readonly RelativePath[] }>>
}

export interface ProcessesBelow {
  anyBelow(directory: string): Promise<'none' | 'some' | 'unavailable'>
}

/** Answered by whoever knows the sessions: whether one works in this copy, or one of its line has not come to its end. */
export interface CopyUses {
  isInUse(
    of: Readonly<{ copy: InstanceId; tenant: string; line: LineOfWork }>,
  ): Promise<boolean | 'unavailable'>
}

/** The same gate that is asked when the line writes to the source itself. */
export interface LandingPermits {
  mayWrite(
    asked: Readonly<{
      tenant: TenantId
      line: LineOfWork
      source: InstanceAt
      paths: readonly RelativePath[]
    }>,
  ): Promise<
    | Readonly<{ kind: 'allowed' }>
    | Readonly<{ kind: 'denied'; paths: readonly RelativePath[] }>
    | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  >
}

export type CheckEnd =
  | Readonly<{ kind: 'passed' }>
  | Readonly<{ kind: 'failed'; said: string }>
  | Readonly<{ kind: 'unchecked'; reason: string }>

/** Run by the session of the line, as a command of its own. Asked again about the same checkpoint, it answers for the same run. */
export interface CopyChecks {
  check(
    asked: Readonly<{
      landing: LandingId
      copy: InstanceId
      tenant: string
      line: LineOfWork
      checkpoint: CheckpointId
      prepare: string | null
      command: string
      timeoutMs: number
    }>,
  ): Promise<CheckEnd | Readonly<{ kind: 'running' }>>
}
