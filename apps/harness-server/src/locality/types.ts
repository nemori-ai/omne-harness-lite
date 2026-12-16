import type { TenantId } from '@omne-harness/legal-identity'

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

export type Signal = Readonly<{
  emit(tenant: string): void
  subscribe(listener: (tenant: string) => void): () => void
  withdraw(): void
}>

export type LimitScope = 'process' | 'tenant' | 'login' | 'instance'

export type LimitLease = Readonly<{
  release(): Promise<void>
}>

export type LimitAcquireResult =
  | Readonly<{ kind: 'acquired'; lease: LimitLease }>
  | Readonly<{ kind: 'full' }>

export type Limit = Readonly<{
  acquire(key: string): Promise<Asked<LimitAcquireResult>>
  active(key?: string): Promise<Asked<number>>
  withdraw(): void
}>

export interface Locality {
  view(name: string, source: ViewSource): TenantViewHandle
  caughtUp(tenant: string): Promise<void>
  job(key: string, run: JobRun): HeldJob
  systemJob(key: string, run: SystemJobRun): HeldSystemJob
  signal(name: string): Signal
  body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>): BodyHandle<A, R>
  dropUnit(unit: UnitRef): void
  limit(name: string, scope: LimitScope, max: number): Limit
  slots(): readonly string[]
  selfSlot(): string | undefined
  ownsTenant(tenant: string): Promise<boolean>
  ownsSystem(): Promise<boolean>
}
