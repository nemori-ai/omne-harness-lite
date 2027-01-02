import type { Accounts, Changes, Notices, Providers, Services, Talks } from './ports.ts'
import type { Person } from './person.ts'
import type { ImStore } from './store.ts'

export type ImLimits = Readonly<{
  /** How long it stays quiet before what was said goes in as one. */
  gatherMs: number
  gather: number
  quietMs: number
  /** How old something fetched later may be and still be answered. */
  lateMs: number
  hourly: number
  /** How often a message nobody knows of is looked for, and how long before the first time; twice as long each time. */
  looks: number
  lookMs: number
  waitMs: number
  /** When a message that is being given has nobody left who waits for its answer. */
  givenUpMs: number
  keptMs: number
  /** How often a conversation that makes something is looked at, until something came of it, and how soon one that answers is. */
  jobMs: number
  beginsWithinMs: number
}>
export type Deps = Readonly<{
  store: ImStore
  talks: Talks
  accounts: Accounts
  providers: Providers
  services: Services
  person: Person
  notices: Notices
  changes: Changes
  /** Resolves when what was written may be relied on outside; rejects when nothing may leave. */
  mayLeave(): Promise<void>
  clock: Readonly<{ now(): string; wait(ms: number): Promise<void> }>
  mark(): string
  wake(tenant: string): void
  limits: ImLimits
}>
