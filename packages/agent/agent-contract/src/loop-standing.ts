import type { ExecutionRevision } from './identity.ts'
import type { LoopExitCount } from './loop-record-shape.ts'

export type LoopWalked = Readonly<{
  node: string
  exit: string
  route: number
  times: number
  max: number | null
}>

/** Where a region stands: its node, the call it waits for, how often each bounded route was walked, and its shares. */
export type LoopRegionStanding = Readonly<{
  node: string
  call: number | null
  walked: readonly LoopWalked[]
  shares: readonly LoopShareStanding[] | null
}>

export type LoopShareStanding =
  | 'unopened'
  | 'returned'
  | 'raised'
  | 'withdrawn'
  | (LoopRegionStanding & Readonly<{ withdrawn: boolean }>)

export type LoopDetachedStanding = Readonly<{ node: string; call: number; reference: string }>

/** Where an execution stands as its record folds at one committed revision, with the calls its nodes do not wait for. */
export type LoopStood = Readonly<{
  revision: ExecutionRevision
  root: LoopRegionStanding
  detached: readonly LoopDetachedStanding[]
  exits: readonly LoopExitCount[]
}>

/** What an instance shows of the standing of one execution: absent while it does not drive it or has not folded its record. */
export type LoopStandingObservation =
  | Readonly<{ kind: 'standing'; value: LoopStood }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'ended'; reason: 'closed' | 'denied' | 'retired' | 'unavailable' }>
