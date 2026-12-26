import type { KeptSide } from './sides.ts'

/** What must outlive this process, on a disk: whose each window is, and the locks, each with the scopes still to be told of it.
 * A write by one who no longer keeps it is refused. */
export type Kept = Readonly<{
  windows: Readonly<Record<string, string>>
  sides: Readonly<Record<string, KeptSide>>
  locks: Readonly<Record<string, readonly string[]>>
  /** The ways of acting that touched what the person has. */
  ways: readonly string[]
}>
export interface DesktopAccount {
  read(): Promise<Kept | undefined>
  window(window: string, owner: string | null): Promise<boolean>
  /** Null: it is simply the agent's again. */
  side(window: string, side: KeptSide | null): Promise<boolean>
  /** Null: the lock is off. */
  lock(lock: string, owed: readonly string[] | null): Promise<boolean>
  /** Null: it may be used again. */
  way(way: string, touched: string | null): Promise<boolean>
}
