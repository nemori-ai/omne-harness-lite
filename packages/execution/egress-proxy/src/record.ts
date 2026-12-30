import type { DestinationKey } from '@omne-harness/execution-environment-contract'

type Of<K extends string, More = unknown> = Readonly<{ kind: K; at: number; call: string | null }> &
  More
type To = Readonly<{ to: DestinationKey }>
type One = To & Readonly<{ connection: string }>

/** One line of what a sandbox did outside. `opening` is written before anything is sent, or nothing is sent. */
export type ConnectionRecord =
  | Of<'opening', One & Readonly<{ because: string }>>
  | Of<'unreached', One & Readonly<{ why: string }>>
  | Of<'closed', One & Readonly<{ sentBytes: number; receivedBytes: number }>>
  | Of<'refused', To & Readonly<{ why: string }>>
  | Of<'refused-again', To & Readonly<{ times: number }>>
  /** The proxy went down: what it had not written by then is not known. */
  | Of<'lost'>

type Met = Readonly<{ to: DestinationKey; times: number }>
/** What happened at one door since it was last asked. */
export type DoorReport = Readonly<{
  reached: readonly (Met & Readonly<{ sentBytes: number; receivedBytes: number }>)[]
  unreached: readonly (Met & Readonly<{ why: string }>)[]
  refused: readonly (Met & Readonly<{ why: string; next?: string }>)[]
  /** The proxy went down meanwhile, so this is not all. */
  lost?: true
}>
