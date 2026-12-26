import { type BrowserIdentity, type PageEvent, type ReadNode } from '@omne-harness/browser-contract'
import { barred, inHand } from '@omne-harness/handover'
import type { Typed } from './attended.ts'
import type { DocumentId, DriverPage, NodeId, TreeNode } from './backend.ts'
import { renderStructure, structureNodesOf, type RefFor } from './outline.ts'
import type { CapacityTab } from './capacity.ts'
import type { HeldTab } from './person-side.ts'

export type Shot = Readonly<{ width: number; height: number }>

/** What one reading found; its cursors go on in it, however the page changes meanwhile. */
export type Reading = Readonly<{ of: string; whole: string; nodes: readonly ReadNode[] | null }>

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
  reading: Reading | null
  waiting: number
  rests: (() => void) | null
  chain: Promise<unknown>
}

/** Whether the turn at work has the tab still: one that was cut off never goes on. */
export const hasTurn = ({ side, turnEpoch }: Pick<Tab, 'side' | 'turnEpoch'>): boolean =>
  inHand(side, turnEpoch)

export const capacityOf = (tab: Tab): CapacityTab => ({
  id: tab.id,
  scope: tab.scope,
  kept: barred(tab.side) || tab.watch.watched,
  touched: tab.touched,
  waiting: tab.waiting,
})

export async function readingOf(
  tab: Tab,
  { of, what, node }: Readonly<{ of: string; what: 'text' | 'structure'; node: NodeId | null }>,
  ref: RefFor,
  tree: () => Promise<readonly TreeNode[]>,
): Promise<Reading> {
  if (what === 'text') return { of, whole: await tab.page.text(node), nodes: null }
  const nodes = structureNodesOf(await tree(), node, ref)
  return { of, whole: renderStructure(nodes), nodes }
}
