import type { BrowserTabId, ElementRef } from '@omne-harness/execution-environment-contract'
import type { NodeId } from './backend.ts'

export type TabName = Readonly<{ generation: number; serial: number }>
export type RefName = Readonly<{ tab: BrowserTabId; document: number; node: NodeId }>

const counted = (text: string | undefined) =>
  text !== undefined && /^(0|[1-9]\d{0,8})$/.test(text) ? Number(text) : undefined

export const tabIdOf = (generation: number, serial: number): BrowserTabId =>
  `${String(generation)}.${String(serial)}`

export function tabNameOf(tab: BrowserTabId): TabName | undefined {
  const [generation, serial, rest] = tab.split('.')
  const g = counted(generation)
  const s = counted(serial)
  return g === undefined || s === undefined || rest !== undefined
    ? undefined
    : { generation: g, serial: s }
}

/** A reference names the tab, the document of the tab it was read in, and the node. */
export const refOf = (tab: BrowserTabId, document: number, node: NodeId): ElementRef =>
  `${tab}~${String(document)}~${String(node)}`

export function refNameOf(ref: ElementRef): RefName | undefined {
  const [tab, document, node, rest] = ref.split('~')
  const d = counted(document)
  const n = counted(node)
  if (
    tab === undefined ||
    tabNameOf(tab) === undefined ||
    d === undefined ||
    n === undefined ||
    rest !== undefined
  )
    return undefined
  return { tab, document: d, node: n }
}
