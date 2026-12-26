import type {
  AttachedRoot,
  CallContext,
  LaidRoot,
  LandingNow,
  LineRef,
  SessionRef,
  TenantId,
} from '@omne-harness/dispatch-contract'
import type { PortRead } from './ports.ts'

type Untold = Readonly<{ kind: 'unavailable' | 'unknown' }>

export type LayAnswer =
  | Readonly<{ kind: 'laid'; roots: readonly LaidRoot[] }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Untold

/** The copies of a workspace, for one line of work. What an operation laid is laid once: asked again, it answers the same. */
export interface IsolatedCopies {
  /** A copy for each root to write, one for those that lie in another; a root only to read is told of only where it lies in one of them. Refused: what was laid already may be there still. */
  lay(
    tenant: TenantId,
    asked: Readonly<{
      operation: string
      line: LineRef
      name: string
      roots: readonly AttachedRoot[]
    }>,
  ): Promise<LayAnswer>
  /** Discards all an operation laid, and keeps it from laying any more. Nothing laid is discarded as well. */
  discard(tenant: TenantId, operation: string): Promise<'discarded' | 'unknown'>
  /** Over all the copies of the line, whatever its session selects now. */
  landing(tenant: TenantId, line: LineRef): Promise<PortRead<LandingNow>>
}

/** `lacks`: why it cannot be used now. */
export type AttachedNow =
  | (AttachedRoot & Readonly<{ main: boolean; lacks: null }>)
  | (Pick<AttachedRoot, 'at' | 'name' | 'writable'> & Readonly<{ main: boolean; lacks: string }>)

export type PlaceForNew =
  | Readonly<{ kind: 'placed'; place: string }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Untold

/** The workspaces attached at a place of a session, and the same place for a new one. */
export interface AttachedWorkspaces {
  at(
    tenant: TenantId,
    session: SessionRef,
    place: string,
  ): Promise<PortRead<readonly AttachedNow[]>>
  /** The place with the roots named in `laid` where they are in the copies, and those in `without` left out. The operation makes it once; one no session comes to work in is nobody’s. */
  forNew(
    tenant: TenantId,
    asked: Readonly<{
      operation: string
      line: LineRef
      dispatcher: SessionRef
      place: string
      laid: readonly LaidRoot[]
      without: readonly string[]
    }>,
  ): Promise<PlaceForNew>
}

/** A gate the work in copies comes to. `partly`: paths of the source have rules of their own. */
export type ForeseenGate = Readonly<{
  use: 'change-copy' | 'write-source' | 'run-check' | 'run-prepare'
  about: string
  stands: 'allowed' | 'asks' | 'denied' | 'partly'
}>

export interface CopyPermissions {
  /** How the dispatching session stands now to every gate work in copies of these roots comes to. */
  foresee(
    ctx: CallContext,
    roots: readonly AttachedRoot[],
  ): Promise<PortRead<readonly ForeseenGate[]>>
}

export type IsolationPorts = Readonly<{
  copies: IsolatedCopies
  workspaces: AttachedWorkspaces
  permissions: CopyPermissions
}>
