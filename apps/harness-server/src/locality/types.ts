import type { TenantId } from '@omne-harness/legal-identity'
import type { DomainRef } from '@omne-harness/sql-contract'

export const ABSENT: unique symbol = Symbol.for('omne.locality.absent')
export type Absent = typeof ABSENT

export type Asked<T> =
  | Readonly<{ kind: 'answered'; answer: T }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'unknown'; diagnostic?: string }>

export type AskedArms<T, Out> = Readonly<{
  answered(answer: T): Out
  absent(): Out
  unavailable(diagnostic: string): Out
  unknown(diagnostic?: string): Out
}>

export function matchAsked<T, Out>(asked: Asked<T>, arms: AskedArms<T, Out>): Out {
  switch (asked.kind) {
    case 'answered':
      return arms.answered(asked.answer)
    case 'absent':
      return arms.absent()
    case 'unavailable':
      return arms.unavailable(asked.diagnostic)
    case 'unknown':
      return arms.unknown(asked.diagnostic)
  }
}

export type UnitRef =
  | Readonly<{ kind: 'session'; tenant: string; session: string }>
  | Readonly<{ kind: 'tenant'; tenant: string }>
  | Readonly<{ kind: 'slot'; slot: string; tenant?: string }>
  | Readonly<{ kind: 'system' }>

export type Here<A, R> = Readonly<{
  answer(asking: A): Promise<R | Absent>
  read(answer: unknown): R | undefined
  drop(unit: UnitRef): void
  packAsking?(asking: A): unknown
  unpackAsking?(raw: unknown): A | undefined
  packAnswer?(answer: R): unknown
}>

export type BodyHandle<A, R> = Readonly<{
  ask(asking: A): Promise<Asked<R>>
  withdraw(): void
}>

export type ViewSource = Readonly<{
  tenant(tenant: string): Promise<unknown>
  all(): Promise<unknown>
}>

export type TenantViewHandle = Readonly<{
  caughtUp(tenant: string): Promise<void>
  withdraw(): void
}>

export type JobReason = 'gained' | 'noticed' | 'woken' | 'resubscribed'

export type JobRun = (tenant: string, reason: JobReason) => unknown

export type HeldJob = Readonly<{
  owns(tenant: TenantId | string): Promise<boolean>
  holding(tenant: TenantId | string): boolean
  tenants(): readonly string[]
  wake(tenant: TenantId | string): Promise<void>
  withdraw(): void
}>

export type SystemJobRun = (reason: JobReason) => unknown

export type HeldSystemJob = Readonly<{
  owns(): Promise<boolean>
  wake(): Promise<void>
  withdraw(): void
}>

export type Heeded = Readonly<{ participants: readonly string[] }> | Readonly<{ domain: DomainRef }>

export type Signal = Readonly<{
  emit(tenant: string): void
  subscribe(listener: (tenant: string) => void): () => void
  withdraw(): void
}>

/** A bound counted by every process for what it holds itself: the bound is checked against what is held here and
 *  what the other processes say they hold. A bound of one process needs none. */
export type Limit = Readonly<{
  elsewhere(key: string): Promise<number>
  withdraw(): void
}>

export interface Locality {
  view(name: string, source: ViewSource): TenantViewHandle
  caughtUp(tenant: string): Promise<void>
  job(key: string, run: JobRun): HeldJob
  /** `lost`: whenever this process is seen not to have the system unit, so that what it holds by it is let go of. */
  systemJob(key: string, run: SystemJobRun, lost?: () => void): HeldSystemJob
  /** Told of each tenant another process committed for with one of these participants writing; with a system domain as its source, of every tenant at each commit there. */
  signal(name: string, heeds: Heeded): Signal
  body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>): BodyHandle<A, R>
  onUnitDrop(listener: (unit: UnitRef) => void): () => void
  dropUnit(unit: UnitRef): void
  limit(name: string, count: (key: string) => number): Limit
  /** The slots a read across slots asks; `workers` is how many the distribution configures, running or not. */
  slots(): readonly string[]
  workers(): number
  selfSlot(): string | undefined
  ownsTenant(tenant: string): Promise<boolean>
  /** Since when this process has held a tenant it owns without a break: what was done before may have been done elsewhere. */
  heldSince(tenant: string): number | undefined
  ownsSystem(): Promise<boolean>
}
