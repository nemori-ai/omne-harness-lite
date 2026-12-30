import type { Area, HiddenPlace } from './rules.ts'

export type CommandLine = Readonly<{ executable: string; args: readonly string[] }>

export type Confinement = Readonly<{
  slot: number
  areas: readonly Area[]
  /** The port of its one way out; null: it has none. */
  door: number | null
  /** Ports of this machine closed to it, though it may open its own; `all`: every port but the door. */
  closed: readonly number[] | 'all'
}>

export type Confined = CommandLine &
  Readonly<{
    /** Asked once the command is over: whether the rules were in force when it started. */
    held(): Promise<Readonly<{ kind: 'held' }> | Readonly<{ kind: 'not-held'; why: string }>>
  }>

export type Proof = Readonly<{ kind: 'holds' }> | Readonly<{ kind: 'does-not-hold'; found: string }>

export interface SandboxBackend {
  /** Its own places, which the rules of every sandbox count in: out of sight, and written beside the temporary directory. */
  readonly hidden: readonly HiddenPlace[]
  readonly own: readonly string[]
  temporaryOf(slot: number): string
  clear(slot: number): Promise<void>
  confine(confinement: Confinement, command: CommandLine): Promise<Confined>
  /** Starts one confined process and sees it refused what every sandbox refuses, and let do what every one lets. */
  prove(): Promise<Proof>
  close(): Promise<void>
}
