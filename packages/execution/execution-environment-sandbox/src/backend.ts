import type { ConfinementReport } from '@omne-harness/execution-environment-contract'
import type { Area, HiddenPlace } from './rules.ts'

export type Confinement = Readonly<{
  slot: number
  areas: readonly Area[]
  door: number | null
  /** Ports of this machine closed to it, though it may open its own; `all`: every port but the door. */
  closed: readonly number[] | 'all'
  open: readonly number[]
  terminal?: readonly number[]
}>

export type Confined = Readonly<{
  prefix: readonly [string, ...string[]]
  /** Asked once the command is over: whether the rules were in force when it started. */
  held(): Promise<Readonly<{ kind: 'held' }> | Readonly<{ kind: 'not-held'; why: string }>>
  denied(failed: boolean): Promise<ConfinementReport['denied']>
  /** Nothing more is asked of it. */
  forget(): void
}>

export type Proof = Readonly<{ kind: 'holds' }> | Readonly<{ kind: 'does-not-hold'; found: string }>

export interface SandboxBackend {
  /** Its own places, which the rules of every sandbox count in: out of sight, and written beside the temporary directory. */
  readonly hidden: readonly HiddenPlace[]
  readonly own: readonly string[]
  /** A file of the certificates to trust, readable in every sandbox. */
  readonly roots: string
  temporaryOf(slot: number): string
  clear(slot: number): Promise<void>
  /** The confined ones among these processes, each with the slot of these it runs in; null: in none of them. */
  placed(
    pids: readonly number[],
    slots: readonly number[],
  ): Promise<ReadonlyMap<number, number | null>>
  readonly closable: number
  confine(confinement: Confinement): Promise<Confined>
  /** Starts one confined process and sees it refused what every sandbox refuses, and let do what every one lets. */
  prove(): Promise<Proof>
  close(): Promise<void>
}
