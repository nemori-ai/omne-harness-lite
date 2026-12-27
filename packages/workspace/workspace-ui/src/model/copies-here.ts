import { readTenantText } from '@omne-harness/public-contract'
import type { CopiesBook } from './copies-book.ts'

type At = Readonly<{ workspace: string; instance: string }>

/** Which of the instances a session works in are copies, and how many of their files are not in the source yet. */
export interface CopiesHere {
  /** Undefined when it is no copy, as far as that is known; null when it cannot be told how many. */
  unlanded(tenant: string, at: At): number | null | undefined
  subscribe(tenant: string, workspace: string, listener: () => void): () => void
}

export const copiesHere = (book: CopiesBook, isServed: () => boolean): CopiesHere => ({
  unlanded(scope, { workspace, instance }) {
    const tenant = readTenantText(scope)
    if (tenant === undefined) return undefined
    const at = { tenant, workspace }
    const read = book.copies(at)
    if (read.kind !== 'read') return undefined
    const copy = read.value.copies.find(each => each.copy === instance)
    if (copy === undefined) return undefined
    const look = book.look(at, copy)
    return look.kind === 'read' && look.value.left.kind === 'read' ? look.value.left.count : null
  },
  subscribe(scope, workspace, listener) {
    const tenant = readTenantText(scope)
    if (tenant === undefined || !isServed()) return () => undefined
    const stops = [book.told.subscribe(listener), book.watch({ tenant, workspace })]
    return () => stops.forEach(stop => stop())
  },
})
