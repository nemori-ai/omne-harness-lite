import { readTenantText } from '@omne-harness/public-contract'
import type { CopiesBook } from './copies-book.ts'

type At = Readonly<{ workspace: string; instance: string }>

/** How many files of a copy are not in its source yet. `isOld`: as it was read last, for it cannot be read now. */
export type Unlanded =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{ kind: 'read'; count: number; isOld: boolean }>

/** Which of the instances a session works in are copies, and how many of their files are not in the source yet. */
export interface CopiesHere {
  /** Undefined when it is no copy, as far as that is known. */
  unlanded(tenant: string, at: At): Unlanded | undefined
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
    if (look.kind !== 'read') return { kind: look.kind }
    const { left } = look.value
    return left.kind === 'read'
      ? { kind: 'read', count: left.count, isOld: look.behind !== null }
      : { kind: 'unreadable' }
  },
  subscribe(scope, workspace, listener) {
    const tenant = readTenantText(scope)
    if (tenant === undefined || !isServed()) return () => undefined
    const stops = [book.told.subscribe(listener), book.watch({ tenant, workspace })]
    return () => stops.forEach(stop => stop())
  },
})
