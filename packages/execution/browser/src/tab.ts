import { barredHold, type BrowserIdentity, type PageEvent } from '@omne-harness/browser-contract'
import type { Typed } from './attended.ts'
import type { DocumentId, DriverPage, NodeId } from './backend.ts'
import type { CapacityTab } from './capacity.ts'
import type { HeldTab } from './person-side.ts'

export type Shot = Readonly<{ width: number; height: number }>

export type Tab = HeldTab & {
  touched: number
  readonly secretly: Set<NodeId>
  /** The origin remembered values were typed into, while every page read since has had a sign-in form. */
  autofilled: string | undefined
  readonly identity: BrowserIdentity
  typed: Typed | undefined
  notes: PageEvent[]
  readonly page: DriverPage
  known: Readonly<{ url: string; title: string }>
  /** The hold the turn at work began under. */
  turnEpoch: number
  document: DocumentId | undefined
  serial: number
  shot: Shot | null
  waiting: number
  rests: (() => void) | null
  chain: Promise<unknown>
}

/** Whether the turn of the agent at work on the tab still has it: a turn that was cut off never goes on, not even once
 * the tab is back. */
export const inHand = (tab: Tab): boolean => !barredHold(tab.hold) && tab.turnEpoch === tab.epoch

export const capacityOf = (tab: Tab): CapacityTab => ({
  id: tab.id,
  scope: tab.scope,
  kept: barredHold(tab.hold) || tab.watch.watched,
  touched: tab.touched,
  waiting: tab.waiting,
})
