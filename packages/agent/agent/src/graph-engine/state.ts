import type { LoopData } from '@omne-harness/agent-contract'

/** Where a call is asked from: the maps and shares on the way down, then the node. */
export type LoopPlace = Readonly<{
  shares: readonly Readonly<{ map: string; share: number }>[]
  node: string
}>

export type LoopShareEnd =
  | Readonly<{ how: 'returned'; value: LoopData }>
  | Readonly<{ how: 'raised'; reason: LoopData }>
  | Readonly<{ how: 'withdrawn' }>

export type LoopShare = Readonly<{ region: LoopRegionState; withdrawn: boolean }>

/** What a region waits for: one call, the shares of the map it stands on, or nothing once it was withdrawn. */
export type LoopWaiting =
  | Readonly<{ for: 'call'; call: number }>
  | Readonly<{
      for: 'shares'
      items: readonly LoopData[]
      next: number
      open: Readonly<Record<string, LoopShare>>
      ends: readonly (LoopShareEnd | null)[]
      won: number | null
    }>
  | Readonly<{ for: 'nothing' }>

export type LoopRegionState = Readonly<{
  node: string
  vars: Readonly<Record<string, LoopData>>
  walked: Readonly<Record<string, number>>
  waiting: LoopWaiting
}>

export type LoopFault = Readonly<{
  place: LoopPlace
  exit: string | null
  source: string | null
  reason: string
}>

/** The fold of what an execution was fed: plain data, so a cache of it is the state itself. */
export type LoopEngineState = Readonly<{
  issued: number
  withdrawals: readonly number[]
  root: LoopRegionState
  fault: LoopFault | null
}>

export type LoopAsk =
  | Readonly<{ kind: 'node'; entry: string; request: Readonly<Record<string, LoopData>> }>
  | Readonly<{ kind: 'withdraw'; of: number }>

export type LoopEngineCall = Readonly<{ call: number; place: LoopPlace; ask: LoopAsk }>

export type LoopFed = Readonly<{ call: number; outcome: string; data: LoopData }>
export type LoopBudget = Readonly<{ transitions: number }>
export type LoopAdvance = Readonly<{
  state: LoopEngineState
  calls: readonly LoopEngineCall[]
  transitions: number
}>
export type LoopFeedRefusal = Readonly<{
  code: 'failed' | 'not-waiting' | 'no-such-outcome'
  reason: string
}>

export const walkedKey = (node: string, exit: string, route: number) =>
  `${node}/${exit}/${String(route)}`
